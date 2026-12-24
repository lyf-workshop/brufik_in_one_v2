"""本地 SenseVoice 识别进程。仅在首次准备缺失资源时联网，音频不离开进程。"""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request


CACHE = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".cache")) / "Xiaowai" / "speech"
SHERPA = "2.0.4"
NUMPY = "2.3.5"
PACKAGES = CACHE / f"{sys.implementation.cache_tag}-sherpa{SHERPA}-numpy{NUMPY}"
MODEL = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17"
MODEL_URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{MODEL}.tar.bz2"
ARCHIVE_SHA256 = "7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e"
FILES = {
    "model.int8.onnx": "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51",
    "tokens.txt": "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc",
    "LICENSE": "221c6df10b0931a5629adad671ea48fb7747e034c414b6d2bfa275bc3dd4ea17",
}
RATE = 16000
MAX_PCM = 30 * RATE * 2
MAX_LINE = 4 * (MAX_PCM // 3) + 4096


def prepare_packages(offline=False):
    if not PACKAGES.is_dir():
        if offline:
            raise RuntimeError("本地依赖未安装，请先使用 --prepare。")
        print("正在安装离线语音识别依赖…", file=sys.stderr, flush=True)
        with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
            packages = Path(tmp) / "packages"
            subprocess.run([
                sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                "--only-binary=:all:", "--target", str(packages),
                f"sherpa-onnx=={SHERPA}", f"numpy=={NUMPY}",
            ], check=True, stdout=sys.stderr, stdin=subprocess.DEVNULL)
            if not PACKAGES.exists():
                packages.rename(PACKAGES)
    sys.path.insert(0, str(PACKAGES))


def matches(path, expected):
    if not path.is_file():
        return False
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest() == expected


def prepare_model(offline=False):
    folder = CACHE / MODEL
    if all(matches(folder / name, digest) for name, digest in FILES.items()):
        return folder
    if offline:
        raise RuntimeError("模型缺失或校验失败，请先使用 --prepare。")
    print("正在下载并校验 SenseVoice 模型（163 MB）…", file=sys.stderr, flush=True)
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        archive = Path(tmp) / "model.tar.bz2"
        with urllib.request.urlopen(MODEL_URL, timeout=60) as response, archive.open("wb") as out:
            shutil.copyfileobj(response, out, 1024 * 1024)
        if not matches(archive, ARCHIVE_SHA256):
            raise ValueError("语音模型压缩包校验失败，请检查网络连接。")
        # 只解包固定路径的普通文件，不展开链接、目录或附带的脚本。
        with tarfile.open(archive, "r|bz2") as bundle:
            for member in bundle:
                name = Path(member.name).name
                if name in FILES and member.isfile() and member.name == f"{MODEL}/{name}":
                    with bundle.extractfile(member) as source, (Path(tmp) / name).open("wb") as out:
                        shutil.copyfileobj(source, out)
        if not all(matches(Path(tmp) / name, digest) for name, digest in FILES.items()):
            raise ValueError("语音模型或词表校验失败。")
        folder.mkdir(exist_ok=True)
        for name in FILES:
            (Path(tmp) / name).replace(folder / name)
    return folder


def load_recognizer(offline=False):
    if sys.version_info < (3, 11):
        raise RuntimeError("本地语音识别需要 Python 3.11 或更新版本。")
    CACHE.mkdir(parents=True, exist_ok=True)
    prepare_packages(offline)
    folder = prepare_model(offline)
    import numpy as np
    import sherpa_onnx
    recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=str(folder / "model.int8.onnx"), tokens=str(folder / "tokens.txt"),
        num_threads=2, language="auto", use_itn=True, provider="cpu",
    )

    def decode(pcm):
        samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
        if samples.size < RATE // 10 or not samples.any():
            return ""
        stream = recognizer.create_stream()
        stream.accept_waveform(RATE, samples)
        recognizer.decode_stream(stream)
        return stream.result.text.strip()

    return decode


def parse_audio(audio):
    if not isinstance(audio, str):
        raise ValueError("audio 必须是 Base64 字符串。")
    try:
        pcm = base64.b64decode(audio, validate=True)
    except ValueError:
        raise ValueError("音频 Base64 格式错误。") from None
    if len(pcm) > MAX_PCM or len(pcm) % 2:
        raise ValueError("需要不超过 30 秒的 16 kHz 单声道 PCM16LE 音频。")
    return pcm


def emit(message):
    data = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
    sys.stdout.buffer.write(data.encode("utf-8") + b"\n")
    sys.stdout.buffer.flush()


def serve(decode):
    source = sys.stdin.buffer
    while line := source.readline(MAX_LINE + 1):
        request_id = None
        try:
            if len(line) > MAX_LINE:
                while line and not line.endswith(b"\n"):
                    line = source.readline(MAX_LINE)
                raise ValueError("音频请求过长。")
            request = json.loads(line)
            key = request.get("id") if isinstance(request, dict) else None
            if type(key) not in (str, int) or key == "":
                raise ValueError("缺少请求 id。")
            if isinstance(key, str):
                key.encode("utf-8")
            request_id = key
            emit({"id": request_id, "text": decode(parse_audio(request.get("audio")))})
        except (ValueError, RecursionError) as exc:
            emit({"id": request_id, "error": str(exc)})
        except Exception:
            emit({"id": request_id, "error": "语音识别失败，请重试。"})


if __name__ == "__main__":
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare", action="store_true", help="准备并验证离线环境后退出")
    parser.add_argument("--offline", action="store_true", help="只使用已准备好的模型和依赖")
    args = parser.parse_args()
    try:
        recognize = load_recognizer(args.offline)
    except Exception as error:
        sys.exit(f"离线语音识别初始化失败：{error}")
    emit({"type": "ready"})
    if not args.prepare:
        serve(recognize)
