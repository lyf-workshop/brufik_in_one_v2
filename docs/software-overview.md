# 小歪现有软件与代码导读

对应提交 `bbfa017` 和 ROM `0.0.11`。本文按一台桌面机器人连接云端后台的使用方式，区分当前运行的代码、外部依赖和本次实测范围。

**项目已实现浏览器控制台、设备接入、实时会话管理和硬件播放。** 可以独立运行管理页面、保存设置、维护人物和提醒、检查表情包。让机器人开口还需要可用的实时语音服务。浏览器关闭后，机器人仍可通过自己的连接与后台交流。

## 1. 先从控制台认识功能

正式控制台在 [public/admin](../service/src/deskbot_server/public/admin/)，官网在 [public/site](../service/src/deskbot_server/public/site/)。根目录的 `web控制台-2C-原型.html` 和 `项目概览.html` 可作设计参考。修改在线页面要从下列模板入手。

| 使用场景 | 现有页面能做什么 | 代码入口与限制 |
| --- | --- | --- |
| [家](../service/src/deskbot_server/public/admin/views/app2c/home.html) · `/home` | 选择机器人、看表情预览、按需看摄像头、发送预置动作或表情 | [网页控制接口](../service/src/deskbot_server/controller/web_controller.py#L220)把预设转为设备播放指令。首页左侧是浏览器绘制的预览，右侧才是实时画面。离线时仍能看到预览。 |
| [我的设备](../service/src/deskbot_server/public/admin/views/app2c/devices.html) · `/my/devices` | 绑定、切换、清除资料、解绑转赠 | [发码与绑定](../service/src/deskbot_server/web/blueprints/app_bp.py#L115)要求在线设备显示六位数字。设备认证决定能否连入，账号绑定决定谁能管理。 |
| [机器人设置](../service/src/deskbot_server/public/admin/views/app2c/robot_settings.html) · `/robot-settings` | 选服务、音色、人设、工具、问候语、自动回复、跟随模式 | [设置接口](../service/src/deskbot_server/web/blueprints/robot_settings_bp.py#L67)区分保存密钥、切换模型和修改行为。关闭自动回复会一起关闭跟随。调节音量需要在线设备。 |
| [表情设计](../service/src/deskbot_server/public/admin/views/app2c/expr.html) · `/expr` | 下载制作指引、导入 ZIP、检查关键帧、预览、指派给设备 | [表情包接口](../service/src/deskbot_server/web/blueprints/face_library_bp.py#L45)负责检查和安装。网页检查通过、后台已指派、设备确认安装是三个不同阶段。 |
| [认识的人](../service/src/deskbot_server/public/admin/views/app2c/people.html)与[记忆](../service/src/deskbot_server/public/admin/views/app2c/memories.html) | 管理人物、关联人脸和声纹、维护公共或个人记忆 | [人物服务](../service/src/deskbot_server/service/people_service.py)与[记忆服务](../service/src/deskbot_server/service/memory_service.py#L353)分开。保存了人物资料仍需在当前轮确认说话人，才能使用其私人记忆。 |
| [提醒](../service/src/deskbot_server/public/admin/views/app2c/reminders.html) · `/my/reminders` | 创建、编辑、暂停、试播一次性或周期提醒，页面按北京时间显示 | [调度器](../service/src/deskbot_server/service/application/external_reminder_scheduler.py#L150)等设备确认播完再标记成功。设备离线、正在交互或正在播放媒体时可延后重试。 |
| [媒体库](../service/src/deskbot_server/public/admin/views/app2c/media.html)与[米家](../service/src/deskbot_server/public/admin/views/app2c/miot.html) | 管理设备的音乐和图片，绑定米家账号、同步设备 | [媒体接口](../service/src/deskbot_server/web/blueprints/media_bp.py#L38)可管理文件，播放与展示依赖 ROM。[米家接口](../service/src/deskbot_server/web/blueprints/app_bp.py#L568)另需依赖包与账号授权。 |
| [固件烧录](../service/src/deskbot_server/public/admin/views/app2c/flash_rom.html)与[设备维护](../service/src/deskbot_server/public/admin/views/app2c/device_maintenance.html) | 选择版本、下载应用镜像、浏览器 USB 安装。开发者另有设备登记和认证策略管理 | [烧录组件](../service/src/deskbot_server/public/shared/rom-install.js#L68)使用 Web Serial，页面提示用桌面 Chrome 或 Edge 通过 HTTPS 或 localhost 打开。即使后台在云端，数据线也接到打开网页的电脑。 |

开发者还可管理[感知服务](../service/src/deskbot_server/web/blueprints/perception_bp.py#L22)和[用户权限](../service/src/deskbot_server/web/blueprints/debug_bp.py#L116)。示例账号能看到这些菜单，普通账号的界面会少一些。

### 以“保存模型配置”为例读前端

1. [页面路由](../service/src/deskbot_server/web/pages.py#L36)让浏览器先取静态入口，再加载 `/api/pages/robot-settings` 的页面数据。[page-loader.js](../service/src/deskbot_server/public/shared/page-loader.js#L9)按模板名请求视图，[page-renderer.js](../service/src/deskbot_server/public/shared/page-renderer.js)用 Nunjucks 渲染，Vue 管理表单交互。
2. [设置页](../service/src/deskbot_server/public/admin/views/app2c/robot_settings.html#L311)中“应用”通过 `PUT /api/robot-settings/provider-key` 保存密钥。“保存模型配置”通过 `POST /api/robot-settings/conversation` 提交模型和对话选项。这两步的效果不同。
3. [save_conversation](../service/src/deskbot_server/service/conversation_service.py#L239)将配置写到当前设备。仅存密钥时保留原服务选择，保存模型后刷新上游连接。选择 Flecket 云端模型会写入云端模型地址，可能覆盖此前使用的自建服务地址。
4. [DeviceLink](../service/src/deskbot_server/service/moss_live_service.py#L1014)保留机器人与后台之间的主连接，在后台重建上游会话。网页保存成功表示配置写入成功，上游还需完成握手。

页面源码经 [build_public.py](../service/tools/build_public.py)打包为 `public/shared/views.json`，它是构建产物。若只改打包结果，下次构建会覆盖修改。

## 2. 一轮对话实际经过哪些代码

```mermaid
sequenceDiagram
    participant D as ESP32-S3
    participant S as 云端 deskbot-server
    participant A as Flecket 或 MOSS Live
    participant B as 浏览器
    D->>S: GET /api/device/bootstrap
    S-->>D: 表情包版本、主连接和相机地址
    D->>S: /asr_chat 建连并完成设备签名
    S->>A: 加载该设备的模型、音色和人设
    A-->>S: 上游会话就绪
    S-->>D: state 允许麦克风上行
    D->>S: 每包 40 ms 的 Opus 音频
    S->>A: 解码后的音频与本轮上下文
    A-->>S: 流式语音及支持的工具事件
    S-->>D: 播放开始、音频分块、动作和结束
    D->>S: 播放进度、完成或取消回执
    opt 已开启摄像且存在画面需求
        D->>S: 独立 /camera_uplink 发送 JPEG
        S-->>B: 已订阅的 /camera_view 预览
    end
```

**开机。** [deskbot_rom.ino](../hardware/firmware/deskbot_rom.ino#L43)编排设备身份、屏幕、音频、配网及任务启动。[启动服务](../service/src/deskbot_server/service/device_bootstrap_service.py#L57)返回媒体地址与表情包信息。设备按版本加载资源，固件与表情包可以分别更新。

**连接。** [设备路由](../service/src/deskbot_server/controller/device_controller.py#L19)把主连接交给 [DeviceWsService.handle_asr_chat](../service/src/deskbot_server/service/device_ws_service.py#L1117)。[DeviceLink.run](../service/src/deskbot_server/service/moss_live_service.py#L1151)按设备选服务、维护状态、处理重连。文件名含 `moss`，实际同时管理两个上游。

**说话。** [mic.cpp](../hardware/firmware/mic.cpp#L148)采集 16 kHz 单声道声音，经过回声处理后以两个 20 ms 帧为一包上行。[offer_audio](../service/src/deskbot_server/service/moss_live_service.py#L173)检查格式、解码、分帧入队。上游阻塞导致队列满时会丢弃旧帧，避免延迟持续累积。实时对话的分轮和生成由上游完成。

**回答。** [共享播放逻辑](../service/src/deskbot_server/service/moss_live_service.py#L455)把返回音频重采样到 16 kHz，再编码为 Opus，下发设备播放协议 PB。[pb_runtime.cpp](../hardware/firmware/pb_runtime.cpp#L298)调度扬声器、屏幕与云台。[speaker.cpp](../hardware/firmware/speaker.cpp#L248)按实际音量计算口型，结合音频播放进度更新，普通说话也能开闭嘴。打断时需取消旧一轮的播放，避免新回答接上旧动作。

**摄像。** [独立相机通道](../service/src/deskbot_server/service/device_ws_service.py#L1129)把同一帧分发给网页预览、感知和对话。关闭网页电视只停止该预览，关闭“将摄像头画面发送给所选服务”只控制模型侧。跟随或识别仍可能请求图像。[相机请求条件](../service/src/deskbot_server/service/moss_live_service.py#L1075)和[启动配置](../service/config.yaml#L31)共同决定设备是否上传。后台部署到云端时，上传给后台的画面会离开本地网络。

## 3. AI 能力的实际边界

入口是 [main.build_runtime](../service/src/deskbot_server/main.py#L25)。仓库还保留了 `chat_flow.py`、`asr_service.py`、`llm_service.py` 和 `tts_service.py`，当前设备语音主路径不会自动切回这套本地组合。[路由测试](../service/tests/test_external_conversation_only.py#L20)明确覆盖了历史值 `local` 和未知值的处理。要理解机器人如何回复，先读两个实时客户端。

| 能力 | Flecket | MOSS Live |
| --- | --- | --- |
| 实时语音、可选图像输入 | [FlecketLiveClient](../service/src/deskbot_server/client/flecket_live.py#L146) | [MossLiveClient](../service/src/deskbot_server/client/moss_live.py#L34) |
| 对话记忆 | [按轮准备上下文](../service/src/deskbot_server/service/moss_live_service.py#L702) | [按轮刷新上下文](../service/src/deskbot_server/service/moss_live_service.py#L322) |
| 已创建提醒的播报 | 可复用现有会话 | 使用[独立播报会话](../service/src/deskbot_server/service/application/external_reminder_scheduler.py#L23) |
| 语音创建提醒、编排动作和表情、调用设备工具 | [FlecketBridge](../service/src/deskbot_server/service/moss_live_service.py#L640)注册动作处理器及 [AgentTools](../service/src/deskbot_server/service/agent_tools.py) | 当前桥接没有注册同一套工具。网页手动操作和 ROM 本地口型仍是独立能力。 |

两条路径使用不同的实时 WebSocket 协议。普通文本聊天 API 即使能返回文字，也无法直接提供这里要求的音频流、轮次事件和中断回执。

### “它记得我”和“它看见我”是两条不同的路径

假设在「认识的人」添加了小林，并在「记忆」中写下“小林喜欢轻音乐”。

1. **后台保存。** [记忆写入接口](../service/src/deskbot_server/web/blueprints/app_bp.py#L459)按设备和人物写入，提交时带档案版本。两个网页同时修改同一份旧资料，后提交的一方会收到 409，需要重新读取。
2. **日常对话。** [MemorySession](../service/src/deskbot_server/service/application/memory_session.py#L86)按轮次关联转写和识别结果。[person_context](../service/src/deskbot_server/service/memory_service.py#L394)选取有效且允许使用的条目，拼入最多 300 字的上下文。没有确认当前说话人时只选公共记忆。仅在网页添加姓名，不会让机器人在对话中自动认出小林。
3. **见面问候。** [问候逻辑](../service/src/deskbot_server/service/moss_live_service.py#L248)单独检查人脸结果是否足够新、会话是否空闲、距上次交流是否超过 30 分钟。符合条件时可以问候，单人且识别可信时可使用名字。这个判断和语音回复读取个人档案的条件不同。

### 三个独立状态

| 看到的现象 | 已经确认的范围 | 还缺哪一步 |
| --- | --- | --- |
| `/health` 返回 200 | [HTTP 服务可响应](../service/src/deskbot_server/controller/health_controller.py) | 设备是否连入、模型是否可用仍未知 |
| 控制台显示在线 | 机器人和后台的主连接存在 | 上游可能还在连接、重试，或自动回复已关 |
| `conversation=ready` 且 `mic` 非零 | [后台允许本轮音频上传](../service/src/deskbot_server/service/moss_live_service.py#L1097) | 连续读两次串口 `link_status` 看 `sent` 是否增长，再通过实际出声和播放完成回执确认整轮 |

请求配对码会暂时关麦、暂停视频与对话。绑定结束、超时或连续输错五次会退出本次配对。[配对服务](../service/src/deskbot_server/service/device_pairing.py)设定有效期为 60 秒，验证码只显示在设备上。

## 4. 云服务器会承担什么

| 组件 | 当前代码的行为 | 对云端运行的影响 |
| --- | --- | --- |
| 主服务 | [配置](../service/config.yaml#L22)默认监听 9000，同一进程提供 Web、HTTP 与 WebSocket | 建议先用单进程。[设备连接](../service/src/deskbot_server/service/device_ws_service.py#L159)、验证码和部分记忆快照在进程内，多个进程直接分流可能出现页面请求找不到已连接机器人的情况。 |
| 实时对话 | [新设备默认使用 Flecket](../service/src/deskbot_server/dao/device_mapper.py#L67)，默认地址指向 `127.0.0.1:9110` | 在云服务器上，该地址指向云主机自身。主服务只管理两项感知引擎，不会启动 Flecket。需另有可访问的上游、有效模型及密钥。只设置 `MOSS_API_KEY` 也不会自动切换新设备。 |
| 人脸和声纹 | [感知服务管理器](../service/src/deskbot_server/service/perception_services.py)管理 [InsightFace](../service/externals/insightface-engine/service.yaml) 和 [WeSpeaker](../service/externals/vpr-engine/service.yaml)，默认端口 9103 和 9104 | 两项服务的清单都默认自启动，会另行安装依赖和模型。基础语音与这两项推理分开，关闭推理和关闭进程自启动是两处配置。 |
| 数据 | [SQLite](../service/src/deskbot_server/db/engine.py#L32)默认在 `service/data/opendesk.db`。[设备记录](../service/src/deskbot_server/db/models.py#L47)关联账号、模型和偏好，人物、记忆、提醒按设备归属 | 迁移时应保留整个 `service/data/` 和部署配置。网页固件列表还依赖 [hardware/releases](../service/src/deskbot_server/utils/paths.py#L18)，只复制 Python 源码会缺发布包。 |
| 设备登记 | [认证逻辑](../service/src/deskbot_server/auth/device_key.py#L97)优先读后台已保存的策略，再读配置。仓库默认 `auto` | [项目协议](../service/docs/esp32_pb_protocol.md#L102)建议公网部署时使用 HTTPS/WSS、开启严格认证并预登记设备公钥。云端还需要同时转发主连接、相机上传和网页预览。 |

第一处值得确认的配置是 [Flecket 目标地址](../service/config.yaml#L42)及[设备已保存的选择](../service/src/deskbot_server/service/conversation_service.py#L153)。这两处决定机器人最终会向哪里发送语音。后台地址、上游语音地址和网页访问地址承担不同职责。

## 5. 本次实际验证到哪里

在 Windows 临时副本中使用前次验证的文件锁和路径兼容处理，页面沿用仓库原模板。用 [浏览器验收应用](../service/tests/sop_browser_app.py)及[示例账号和设备](../service/tests/ux_browser_seed.py)启动隔离服务，设备离线，模型列表由测试代码提供。

- 登录、切换设备、查看机器人设置、人物、记忆、提醒、媒体、固件和维护页面。固件列表识别到 `0.0.11`。
- 给示例设备 A 保存两条人物记忆，读取 A 得到两条，读取 B 得到零条。切换人物后列表也随之变化。
- 创建两条周期提醒，页面显示下次执行时间。修改跟随模式、读取保存结果，再恢复原值。
- 导入[项目自带示例包](../service/src/deskbot_server/public/shared/deskbot-face-design/example.zip)，页面校验得到 15 个表情、44 个口型和 2 段待机动作，设备包约 62 KiB。已查看 `happy` 关键帧。
- 测试应用没有启动感知管理器，感知页显示服务不可用。未连接硬件、未烧录、未调用真实语音服务、未在云服务器部署。摄像头跟随、声纹识别、实际提醒播报和语音打断仍需联调。
