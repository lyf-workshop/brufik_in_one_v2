"""家庭自用的离线普通话合成进程。仅 --prepare 时允许下载依赖和小雅模型。"""

import argparse
import base64
import io
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tarfile
import tempfile
import urllib.request
import wave


sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "speech"))
from worker import CACHE, RATE, emit, matches, prepare_packages


# 小雅的训练集 BZNSYP 标注为仅供非商业用途。保留随模型发布的 MODEL_CARD。
MODEL = "vits-piper-zh_CN-xiao_ya-medium-int8"
URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/{MODEL}.tar.bz2"
SHA256 = "eab027e194e70289233cf12308373611fa4e2e96ef2d97354ef433ab663d831f"
FILES = {
    "zh_CN-xiao_ya-medium.onnx": "d4145488f47914614116e4f77338532d827cfccf5f5d7a58c15c5e54cc5434ba",
    "lexicon.txt": "003e76f89fec389ec109b557f47cc315a1ac31a99091f0cc9d15949f9024416b",
    "tokens.txt": "e9e6d2838a2676749adbf0376c4cf3c3cd28eb27ed953dcc2adcab8db3c33ba7",
    "phone.fst": "1ac2b6fa56b1442320c4de7db08353bab8963a2b57f365eebcdd3a2d3562f8d7",
    "date.fst": "eb8aa079ae3cb81d8f4404992f39d61a0cb990947512b5b8d1e54d1f6980e718",
    "number.fst": "743f402181fcfebf76cc2f0546b71fa26476e626fbe4e460fb7b4c3a7a8bd5bd",
    "MODEL_CARD": "5720e170d3872dcea10803c77a4a6b4424a9af366431fdc5668adafd95e33f42",
}
MAX_LINE = 8192


def verified(folder):
    return all(matches(folder / name, digest) for name, digest in FILES.items())


def model_folder(offline):
    folder = CACHE / MODEL
    if verified(folder):
        return folder
    if offline:
        raise RuntimeError("小雅模型缺失或校验失败，请先运行 --prepare。")
    print("正在下载并校验小雅 INT8 模型（14 MB）…", file=sys.stderr, flush=True)
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        staging = Path(tmp)
        archive = staging / "model.tar.bz2"
        with urllib.request.urlopen(URL, timeout=60) as source, archive.open("wb") as out:
            shutil.copyfileobj(source, out)
        if not matches(archive, SHA256):
            raise ValueError("小雅模型压缩包校验失败。")
        with tarfile.open(archive, "r|bz2") as bundle:
            for member in bundle:
                name = Path(member.name).name
                if name in FILES and member.isfile() and member.name == f"{MODEL}/{name}":
                    with bundle.extractfile(member) as source, (staging / name).open("wb") as out:
                        shutil.copyfileobj(source, out)
        if not verified(staging):
            raise ValueError("小雅模型、词典或规则校验失败。")
        folder.mkdir(exist_ok=True)
        for name in FILES:
            (staging / name).replace(folder / name)
    return folder


def chunks(text):
    # 按标点切短句，限制 VITS 单次推理的临时内存，避免一串数字展开后过长。
    while text:
        limit = 14 if sum(c.isdigit() for c in text[:24]) > 10 else 24
        end = limit
        if len(text) > limit:
            for pos in range(limit, 5, -1):
                if text[pos - 1] in "，。？！、；：,.?!; ":
                    end = pos
                    break
        part, text = text[:end], text[end:]
        if any(c.isalnum() for c in part):
            yield part


def load_synth(offline):
    if sys.version_info < (3, 11):
        raise RuntimeError("小雅合成需要 Python 3.11 或更新版本。")
    if not offline:
        CACHE.mkdir(parents=True, exist_ok=True)
    prepare_packages(offline=offline)
    folder = model_folder(offline)
    for key in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[key] = "1"
    import numpy as np
    import sherpa_onnx as so

    vits = so.OfflineTtsVitsModelConfig(
        model=str(folder / "zh_CN-xiao_ya-medium.onnx"),
        lexicon=str(folder / "lexicon.txt"),
        tokens=str(folder / "tokens.txt"),
    )
    config = so.OfflineTtsConfig(
        model=so.OfflineTtsModelConfig(vits=vits, num_threads=1, provider="cpu"),
        rule_fsts=",".join(str(folder / rule) for rule in ("phone.fst", "date.fst", "number.fst")),
        max_num_sentences=1,
    )
    if not config.validate():
        raise RuntimeError("小雅合成配置无效。")
    tts = so.OfflineTts(config)
    # 小雅输出 22.05 kHz。降采样前用低通滤波，输出与 Windows 相同的单声道 PCM16 WAV。
    rate = tts.sample_rate
    lowpass = np.sinc(np.arange(-32, 33) * 0.93 * RATE / rate) * np.hanning(65)
    lowpass = (lowpass / lowpass.sum()).astype(np.float32)

    def synthesize(text):
        data = io.BytesIO()
        with wave.open(data, "wb") as wav:
            wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
            for part in chunks(text):
                native = tts.generate(text=part, sid=0, speed=1.0)
                if not len(native.samples):
                    continue
                samples = np.convolve(native.samples, lowpass, mode="same")
                pcm = np.interp(np.arange(0, samples.size, rate / RATE), np.arange(samples.size), samples)
                wav.writeframesraw((np.clip(pcm, -1, 1) * 32767).astype("<i2").tobytes())
            if not wav.getnframes():
                raise ValueError("无可朗读的文字。")
        return base64.b64encode(data.getbuffer()).decode("ascii")

    return synthesize


def serve(synthesize):
    # sherpa 的 C++ 代码会向 stderr 输出未识别的原词，避免它们进入系统日志。
    with open(os.devnull, "wb") as sink:
        os.dup2(sink.fileno(), 2)
    source = sys.stdin.buffer
    while line := source.readline(MAX_LINE + 1):
        request_id = None
        try:
            if len(line) > MAX_LINE:
                while line and not line.endswith(b"\n"):
                    line = source.readline(MAX_LINE)
                raise ValueError()
            request = json.loads(line)
            key = request.get("id") if isinstance(request, dict) else None
            if type(key) not in (str, int) or key == "":
                raise ValueError()
            if isinstance(key, str):
                key.encode("utf-8")
            request_id = key
            text = request.get("text")
            if not isinstance(text, str) or not text.strip() or len(text) > 400:
                raise ValueError()
            text.encode("utf-8")
            emit({"id": request_id, "audio": synthesize(re.sub(r"\s+", " ", text.strip()))})
        except (ValueError, RecursionError):
            emit({"id": request_id, "error": "需要请求 id 和 1 到 400 字的可朗读文本。"})
        except Exception:
            emit({"id": request_id, "error": "语音合成失败，请重试。"})


if __name__ == "__main__":
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--prepare", action="store_true", help="下载并验证依赖和模型后退出")
    mode.add_argument("--offline", action="store_true", help="仅读取已有缓存，禁止下载（默认）")
    args = parser.parse_args()
    try:
        speak = load_synth(offline=not args.prepare)
    except Exception as exc:
        sys.exit(f"离线语音合成初始化失败：{exc}")
    emit({"type": "ready"})
    if not args.prepare:
        serve(speak)
