"""准备好模型后运行 python -B simulator/speech/test_worker.py。测试不下载资源。"""

import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

import worker


class SpeechTest(unittest.TestCase):
    def test_bad_cache_and_bad_download_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(worker, "CACHE", Path(tmp)):
            folder = Path(tmp) / worker.MODEL
            folder.mkdir()
            model = folder / "model.int8.onnx"
            model.write_bytes(b"truncated")
            with patch.object(worker.urllib.request, "urlopen", return_value=model.open("rb")):
                with self.assertRaisesRegex(ValueError, "校验失败"):
                    worker.prepare_model()
            self.assertEqual(model.read_bytes(), b"truncated")

    def test_offline_mandarin_and_invalid_requests(self):
        if not worker.PACKAGES.is_dir() or not (worker.CACHE / worker.MODEL).is_dir():
            self.skipTest("请先运行 python simulator/speech/worker.py --prepare")
        fixture = Path(__file__).resolve().parents[2] / "service/tests/fixtures/vad-speech-tingting.wav"
        with wave.open(str(fixture)) as wav:
            self.assertEqual((wav.getframerate(), wav.getnchannels(), wav.getsampwidth()), (16000, 1, 2))
            sample = base64.b64encode(wav.readframes(wav.getnframes())).decode("ascii")
        audio = [sample, "???", "AA==", "", "A" * (worker.MAX_PCM // 3 * 4 + 4), sample]
        requests = [json.dumps({"id": str(i), "audio": value}) for i, value in enumerate(audio)]
        # 禁用 Python 进程内的网络和依赖安装，确保缓存命中时完全离线。
        bootstrap = (
            "import runpy,sys\n"
            "def guard(event,args):\n"
            " if event in ('socket.connect','subprocess.Popen'): raise RuntimeError(event)\n"
            "sys.addaudithook(guard)\n"
            "runpy.run_path(sys.argv.pop(),run_name='__main__')\n"
        )
        result = subprocess.run(
            [sys.executable, "-c", bootstrap, worker.__file__],
            input="\n".join(requests) + "\n", capture_output=True, encoding="utf-8", timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        ready, *replies = map(json.loads, result.stdout.splitlines())
        self.assertEqual(ready, {"type": "ready"})
        self.assertEqual([r["id"] for r in replies], [str(i) for i in range(len(audio))])
        self.assertIn("今天过得怎么样", replies[0]["text"])
        for index in [1, 2, 4]:
            self.assertIn("error", replies[index])
        self.assertEqual(replies[3]["text"], "")
        self.assertEqual(replies[0]["text"], replies[-1]["text"])


if __name__ == "__main__":
    unittest.main()
