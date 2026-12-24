# 小歪模拟器

在电脑上预览小歪 V2，调整表情、舵机和跟随动作。所有版本都只控制浏览器中的虚拟模型。语音版连接腾讯云 OpenClaw，摄像头演示使用独立的云端版。单文件版和开发版在本地运行。

打开「全部表情」可选 30 款动态表情。切到「新表情」，把鼠标停在缩略图上或用 Tab 键聚焦即可预览，点击后应用到模型。可以试试「猫猫」搭配「歪头」，或「哼歌」搭配「蹦迪」。系统开启减少动态效果时，缩略图保持静止。

## 语音对话

1. 这台 Windows 电脑已配置后台启动，直接用 Chrome 或 Edge 打开[语音小歪](http://127.0.0.1:5180/)。未配置后台启动的电脑可双击 `语音小歪.cmd`，或在 `simulator` 目录运行 `npm run voice`，保留命令行窗口。
2. 点「开始对话」，允许使用麦克风，等显示「正在听」后说「你好小歪，请问一加一等于几？」。停顿约半秒后自动识别，字幕先显示听到的话，再显示回复并朗读。等它回答后可以追问「把刚才的结果乘三呢？」。每次发言限 30 秒，超过时整段丢弃。建议先戴耳机，避免扬声器回声被误判成插话。
3. 小歪思考或朗读时可以插话，也可以点「打断」。打断会停止本机等待或播放，已提交给网关的推理可能仍会完成。文字框也能发问，无需开麦。
4. 点「结束对话」、切换到「动作控制」或把页面切到后台都会停止收音和播放。结束后本页仍保留字幕，点「清空」可停止收音并清除本页记录。手动启动的服务可在命令行窗口按 Ctrl+C 结束。

### Windows 后台启动

本机任务计划程序中的 `Xiaowai-Voice` 在系统启动时运行，当前账户登录时补启动。任务以非交互模式运行 `node scripts/cloud.mjs --voice --warm-speech`，不弹窗，不打开浏览器或麦克风。启动时预加载识别和朗读组件，闲置 5 分钟后释放这两个进程，下次请求再加载。关闭网页不影响后台连接。

在任务计划程序中选择该任务，点「结束」可停止本次运行，点「禁用」可取消后续自启。移动项目或更换 Node 安装目录后，需更新该任务的程序路径、参数和工作目录。

### Windows 优先，腾讯云备用

| 语音环节 | 首选 Windows | 腾讯云备用 |
| --- | --- | --- |
| 识别 | 本机 SenseVoice INT8 | 云主机 SenseVoice INT8 |
| 朗读 | Windows 普通话桌面语音 | 云主机小雅 VITS INT8 |

Windows 的语音进程启动后会主动通过 SSH 连接腾讯云，不需要开放家用电脑的端口，后台也不会自行开启麦克风。启动器保持运行即可参与语音处理，浏览器可以关闭。云端每 3 秒检查心跳，断开时立即转备用，静默失联约 9 秒后标记离线。单次 Windows 处理失败或超过约 4 秒时，当前环节交给腾讯云，下一次调用仍优先 Windows。连接中断后每 10 秒尝试重新连接。识别和朗读分别切换，页面下方显示最近一次实际使用的节点。用户打断和识别出静音都不会触发备用上传。

**费用和数据流**　两个节点都在各自 CPU 上运行识别与朗读，不使用付费语音 API。按现有服务器和 Sol 包月内不另扣费计算，新增语音服务费为 **0 元/月**。电脑用电、网络流量和原有订阅费用另计。备用小雅模型随附的 MODEL_CARD 标注训练数据仅限非商业使用，此处供家用。

- 从 Windows 本机入口使用时，正常识别的录音留在本机。只有识别不可用时，才把当次录音通过 SSH 发往腾讯云。朗读失败仅转发回复文字。
- 从云端入口使用时，音频经过腾讯云，Windows 在线时会被转发给它处理。两端的运行程序都不会主动保存录音。
- 每次提问会将本次文字和最近四轮问答交给腾讯云 OpenClaw 及 `uuapi/gpt-6-sol`。清空本页不删除服务端可能保留的日志。使用 [OpenClaw 的模型推理模式](https://docs.openclaw.ai/cli/infer)，不复用个人助手主会话，不开放工具、服务器命令或硬件控制。模型凭据留在服务器。

### Windows 关机时从另一台电脑使用

云端模拟器已部署在 `tencent-cloud`，不需要保持 Windows 开机。需要另一台带麦克风且已有该服务器 SSH 访问权限的可信设备。保持下面的 SSH 命令运行，并在该设备打开 [127.0.0.1:5180](http://127.0.0.1:5180/)。终端按 Ctrl+C 结束转发。同一设备的本地版和转发入口不能同时占用 5180 端口。

```sh
ssh -NT -o ExitOnForwardFailure=yes -L 127.0.0.1:5180:/root/.local/share/xiaowai-voice/run/web.sock tencent-cloud
```

云端入口仅监听私有 Unix socket，没有新增公网端口。模拟器还没有连接实体机器人的麦克风和扬声器。

### 云端维护

在 Windows 项目 `simulator` 目录运行 `npm run deploy:voice` 可重新构建并更新云端入口。安装在 `~/.local/share/xiaowai-voice`，软件包和已校验模型缓存在该目录的 `cache/Xiaowai/speech`。首次安装需获取 Python 依赖及两种模型；也可先上传已校验的模型目录。运行时云端模型只使用缓存，空闲 30 秒释放语音进程。更新不会修改 OpenClaw 配置。

在腾讯云用 `systemctl --user status xiaowai-voice.service` 查看状态，`systemctl --user restart xiaowai-voice.service` 重启，`systemctl --user disable --now xiaowai-voice.service` 停用云端模拟器。需要同时关闭 Windows 的语音进程才能停止它发起 SSH 连接。

### 从源码启动和验证

本机需要 Node.js 22.12 或更高版本、Windows PowerShell、已安装的中文普通话桌面语音、64 位 Python 3.11–3.14 和 pip，以及配置好主机密钥和免交互登录的 SSH 别名 `tencent-cloud`。若 Windows 的 `python` 指向商店，可用环境变量 `XIAOWAI_PYTHON` 指定 python.exe 完整路径。程序优先使用这个变量，其次使用与 Node 同目录的 Python。首次使用[离线识别](speech/README.md)会下载约 197 MB 到用户缓存。

```powershell
npm ci
npm run build
python -B speech/worker.py --prepare
npm run voice
```

前端改动后重新执行 `npm run build`，再重启入口。当前桥接针对腾讯云已安装的 OpenClaw 2026.11.5。它从用户服务 `openclaw-gateway.service` 找到 Node，在 `~/.local/share/pnpm/global/5/node_modules/openclaw` 使用 Gateway SDK。默认模型变化、增加备用模型或为 main 指定独立模型时会停止调用。若网关升级或迁移，核对 `scripts/voice.mjs`、`scripts/openclaw-voice.mjs` 和服务器上的 `~/.openclaw/openclaw.json`。

另开一个终端运行 `npm test`、`node --test tts/worker.test.mjs` 和 `python -B speech/test_worker.py -v`。已安装 Playwright 和 Chrome 的开发机可用 `node scripts/check-voice.mjs` 做端到端测试。它用合成普通话代替物理麦克风，实际请求腾讯云，静音播放并在 `output/` 中生成测试问题、回复 WAV 和截图。指定自有 WAV 路径时，测试会把识别文字送到模型，截图也会包含字幕。

## 云端体验

1. 在已配置 SSH 的电脑上双击 `云端小歪.cmd`，保留启动窗口。也可在 `simulator` 目录执行 `npm run cloud`。打开 [云端版](http://127.0.0.1:5179/)，等顶部显示「云端已连接」。小窗口中点左上「云端互动」展开控制面板。
2. 点「样图跟随演示」。浏览器把测试图放在不同位置，插入空白画面，发送到 VPS。观察画面中的人脸框、对视状态和右侧两个舵机读数。再点一次停止。此操作不需要摄像头或麦克风。
3. 试试「打招呼」「好奇」「害羞」「蹦迪」。VPS 返回预设表情、动作和台词。勾选「本机朗读台词」可用系统本地中文语音朗读。系统没有对应语音时只显示字幕。这四个按钮不调用对话大模型。
4. 可选的「开启云端相机」会请求浏览器授权，随后用 SSH 向 `us-vps-01` 发送 320×240 JPEG，每秒最多 4 帧。每次等上一帧返回再采集，页面显示单次往返耗时和云端处理耗时。摄像头默认关闭，不采集音频。浏览器切到后台、切换模式或关闭预览时停止云端取帧。底部的「人脸跟随」仍然只用本机识别。

如果连接失败，检查 SSH 连接，点互动面板的刷新图标重试。若本机页面拒绝连接，重新双击 `云端小歪.cmd`。单文件 HTML 不能直接调用 SSH。启动窗口按 Ctrl+C 可停止云端版。连续 5 分钟没有云端请求时，桥接程序释放 SSH 和工作进程，下次请求会重新初始化模型。

### 从源码准备云端版

本机需有 Node.js、tar、SSH 客户端、已验证主机密钥的 `us-vps-01` 配置及 Docker 访问权限。服务器需有 Docker。仅首次部署或修改视觉代码时需要重新构建镜像。

```sh
npm ci
npm run build
npm run deploy:cloud
npm run cloud
```

样图来自本机 Matplotlib 的 `mpl-data/sample_data/grace_hopper.jpg`，放在 `simulator/output/cloud-sample.jpg`。生成目录不纳入 Git，重新检出时需将样图复制到这里，仅样图演示需要它。修改前端后重新构建并重启入口。

部署脚本仅打包指定的项目源码、模型及舵机配置，使用主机网络下载构建依赖，在 VPS 创建 `brufik-sim-vision:v1` 镜像。运行时 `scripts/cloud.mjs` 只监听本机回环地址，校验请求来源，通过 SSH 标准输入输出与临时容器传递 JSON。容器使用只读文件系统、无网络、非 root 用户、1 核 CPU 和 512 MiB 内存上限。相机画面只在内存中处理，不写入日志或建立身份档案。关闭连接后容器自动移除，镜像保留。

工作进程复用项目的 `CameraFaceDetector` 和 `analyze_face_detections`。人脸框由 9 个关键点估算，舵机角度按模拟器镜像预览换算。此版没有启动完整设备后台，没有连接 Flecket 或 MOSS Live。

## 开始使用

- **推荐用单文件版**　直接用 Chrome 或 Edge 打开 `小歪模拟器.html`，可以把这个文件单独复制到桌面。模型、表情、动作和人脸检测资源都在文件里，无需启动服务或安装 Node.js。文件由构建脚本生成，若从源码开始，请在 `simulator` 目录执行 `npm ci` 和 `npm run standalone`。
- **Windows 离线包**　解压完整 ZIP 后，双击 `start.cmd`。需要 Node.js 22 或更高版本。启动器只监听本机地址，关闭命令行窗口即可停止。包内已经包含表情、模型和人脸检测资源，无需安装 npm 依赖。
- **项目工作区**　双击 `simulator/启动小歪.cmd`，或在 `simulator` 目录执行下面的命令。建议使用 Node.js 22.12 或更新的版本。首次启动需要安装依赖和转换 STEP。请保留启动窗口，在 Chrome 或 Edge 里使用。

```sh
npm ci
npm run dev
```

仅在项目开发服务运行时才能访问 [本机模拟器](http://127.0.0.1:5178/)。如果看到“拒绝连接”，可以直接打开 `小歪模拟器.html`，或重新双击 `启动小歪.cmd` 启动服务。源码和 `dist` 里的 `index.html` 都需要服务才能加载资源。浏览器需要支持 WebGL 2。若浏览器禁止本地文件使用相机，可通过启动脚本打开本机页面再授权。

从源码生成资源时，初始化脚本将 [MediaPipe Face Landmarker](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) 下载至 `public/vision/face_landmarker.task` 并校验 SHA-256。下载失败时，开发服务的手动控制和鼠标跟随仍可用。生成完整单文件版需要这个模型，可手动放入相同模型后重新运行 `npm run standalone`。

## 玩法

- **手动控制**　按住模型拖动，滚轮缩放，双击恢复立体视角。点击表情让它循环播放，动作播放一次。可同时开启「模拟说话」演示口型，不产生声音。方向键微调舵机，页面空白处按空格回中。
- **鼠标跟随**　把指针移到模型左右或上下。触摸屏可在模型区域滑动。
- **人脸跟随**　点击后才会请求相机权限，所有推理都在本地完成。相机预览左右镜像。首次入镜打招呼，持续注视约 2.6 秒触发害羞，离开后会好奇寻找，再出现时会惊讶。切换模式、选择动作、手动调节或关闭预览会释放相机。识别单张脸，无身份识别或人脸建档。
- **保存截图**　导出当前三维模型的 PNG，排除相机预览和控制面板。

## 资源和模拟范围

| 资源 | 用途 |
| --- | --- |
| `hardware/mechanical/小歪机器人v2.0打印件stp.stp` | Open CASCADE 转换 19 个打印件到带运动层级的 `public/deskbot.glb`。机身镜头与头部显示面按开孔另行绘制。 |
| `service/src/deskbot_server/pb/data/face_package.json` | 复用 15 个表情的 ID、关键帧时序和音素开合幅度。模拟器在 284×240 画布上重绘眼睛、嘴型和配饰，嘴角等高，嘴部始终沿双眼中线对称。 |
| `src/extra-faces.js` | 模拟器新增的 15 款表情。每款独立定义配饰和关键帧，与经典表情共用嘴型和说话动画。没有修改实体设备的表情包。 |
| `service/data/servo.json` | 22 套预设以及 X 轴 10°–170°、Y 轴 70°–110° 的逻辑范围。 |
| `hardware/firmware/head.cpp` | 使用相同的绝对、相对、保持三种模式和线性插值。模拟器按浏览器帧率刷新。 |

表情画风由 `src/face.js` 控制，单文件版、云端版和表情预览共用同一套绘制逻辑。调整画风无需重新部署 VPS。实机固件和官方表情包仍保留原始图元。

舵机面板显示控制角度。X 增大时向观察者左侧转，Y 减小时抬头。水平轴按 STEP 齿轮 15∶18 建模，俯仰轴随头部旋转。摄像头固定在机身上。浏览器使用近似视场角和跟随滤波，实际舵机零位与速度、机械干涉、镜头畸变和网络延迟仍需实机验证。

## 构建和测试

在源码目录下运行 `npm run build` 生成可静态托管的 `dist/`，再运行 `npm test` 验证模型、表情、舵机与动作。开发模式和构建模式都会自动生成资源。Windows 可运行 `powershell -File scripts/pack.ps1` 将离线包写入 `output/`。

机械设计沿用仓库的 CERN-OHL-S-2.0 许可。表情和动作沿用项目的 GPL-3.0 许可。浏览器端使用 Three.js（MIT）、Lucide（ISC）和 MediaPipe Tasks Vision（Apache-2.0）。STEP 转换使用 occt-import-js 和 glTF Transform。
