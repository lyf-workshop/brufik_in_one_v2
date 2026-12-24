# 模拟器离线语音识别

在仓库根目录运行以下命令。已用 Windows x64 和 CPython 3.13 验证，安装依赖需要 Python 3.11–3.14 和 pip。

```powershell
python simulator/speech/worker.py --prepare
python -B simulator/speech/test_worker.py -v
python simulator/speech/worker.py
```

首次启动自动准备依赖，`--prepare` 可以预先下载并验证后退出。约 197 MB 的下载包括 PyPI 上的 sherpa-onnx、NumPy 和 GitHub 上的 [SenseVoice INT8 模型](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models)。缓存保存在 `%LOCALAPPDATA%\Xiaowai\speech`。进程启动时校验模型和词表的 SHA-256，缺失或损坏时重新下载。正常缓存可断网启动。此进程不保存或上传音频。

工作进程在标准输入和输出上逐行交换 UTF-8 JSON，诊断信息写入标准错误。启动成功输出 `{"type":"ready"}`，之后每行接收一个完整句子。调用方将 16 kHz、单声道、PCM16LE 的原始音频编码成 Base64，去掉 WAV 文件头。单条最长 30 秒。以下示例发送静音。

```json
{"id":"1","audio":"AAA="}
{"id":"1","text":""}
```

有效语音返回转写文本，格式错误时返回含相同 `id` 的 `error`，之后可继续发送下一条。无法解析请求或整行超长时 `id` 为 `null`。关闭标准输入即可结束进程。
