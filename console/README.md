# MXStudio 控制台

MXStudio 的网页工作台接收课程输入、显示候选和审片结果，并导出视频与发布材料。加载 Skill 的当前 Agent 通过同一个本机端口获取创作任务、提交阶段结果。视频制作使用 `mx-studio` Skill，控制台内嵌 Motion Showreel 预览框，供用户审看各画幅的镜头与整片。[Skill 安装说明](../.agents/skills/mxstudio/INSTALL.md)

## 启动

准备 Node.js 22 或更高版本、npm、带 libx264 的 FFmpeg 和 ffprobe。在仓库根目录运行以下命令，适用于 macOS、Linux 和 Windows PowerShell。

```sh
node .agents/skills/mxstudio/scripts/start.mjs --setup --check
node .agents/skills/mxstudio/scripts/start.mjs --open --port 0
```

启动器准备锁定版本的依赖并验证 Chromium 能否实际渲染。准备完成后也可在 `console/` 目录用 `npm start` 启动开发服务。前端无需构建，浏览器使用终端给出的完整本机链接连接。停止服务用 Ctrl+C。

同一任务目录多次启动会复用已有服务。工作台重启后复用本地令牌。未指定端口或指定 `0` 时优先使用上次的端口，遇到占用时选择空闲端口。可用 `XIXI_PORT` 指定固定端口。

## Agent 与网页交互

保持服务与助手会话运行。Agent 用 Skill 中的 `scripts/host.mjs list` 找到网页任务，用 `wait <task_id>` 取得本轮提示词、工作目录与结果格式，然后通过 `submit <task_id> <run_id> <result.json>` 提交。工作台校验结果并通知网页。用户确认后任务继续，填写反馈可要求当前阶段返修。第 6、7 步可通过 `render-draft-frames.mjs` 试渲染并检查画面。[接入指南](../docs/agent-integration.md) · [本机 HTTP 接口](../docs/agent-workbench-api.md)

启动器通过同一本机端口注册本次宿主会话的当前模型和可用选项。`--current-model <id>` 提供确认的当前模型，`--available-model <id>` 可重复提供能实际调用的选项。网页可选择继承或显式模型，当前轮次的选择在首次领取阶段时固定。宿主按 `stage.model` 执行实际模型调用并等待返回，再通过 `submit ... --model <实际模型 ID>` 提交。调用失败时提交 `blocked` 说明原因。

课程输入、选题、研究计划、口播稿和材料包共用审核布局。课程资料只在「课程输入」页顶部显示。当前结果在内容区内滚动，课程大纲和逐字稿可各自滚动。修改意见和确认操作固定在工作台底部。填写意见并发送后，Agent 会修改当前查看的结果。

### 小红书发布交接

确认整片预览后，工作台准备成片、封面和文案。点击同一张文案卡片的「标题」或「正文」行，分别复制到剪贴板。点击「封面」或「视频」可打开文件所在的文件夹。用户在小红书创作中心手动粘贴文案、上传素材并发布。

## 真实任务与材料包

任务进入待确认状态，或执行停下来需要扫码、补资料、重试时，工作台会在本机播放一声短提示音。浏览器在后台也可以听到。

本机 `/index.html` 进入创作流程。课程可以粘贴原文或导入 TXT、Markdown、SRT、VTT。输入完整 B 站视频链接后，工作台按对应分 P 直接请求 B 站字幕。备用获取方式也只请求字幕。公开字幕取不到且需要登录时，工作台会在执行进度区显示二维码。用哔哩哔哩 App 扫码确认后自动重试，也可以选择「使用已有课程资料」。如果视频没有可用字幕，可以补充课程原文。

B 站登录凭据加密保存在本机。升级后首次启动会自动转换旧凭据，点击「断开 B 站」可清除本机凭据和密钥。

B 站扫码登录、视频信息和字幕请求优先直连。遇到连接错误或超时，工作台再尝试 macOS 或 Windows 的手动系统 HTTP(S) 代理，也支持 `HTTPS_PROXY`、`HTTP_PROXY` 和 `NO_PROXY` 环境变量。

「课程输入」提交链接后显示当前进度，解析出课程名称后在顶部展示名称。结果区左侧是大纲，右侧是逐字稿，窄窗依次展示。可在下方提交修改意见，点输入框右侧的「Next」确认并开始选题。后续各阶段也使用「Next」确认。取得字幕或导入已有转写后，结果区同时展示课程大纲和分段整理、去掉时间戳的逐字稿，可阅读并提出修改。确认后，选题参考已确认逐字稿与原字幕。每题只显示标题和一段会讲的知识点。默认 10 题，在任务中写「生成 20 个选题」或在选题页提出「改成 20 个」可调整数量。课程、选题、研究计划、口播稿依次确认。确认口播后，第 6 步审核可播放的动态短段，第 7 步按确认稿生成可播放的 Motion 镜头，第 8 步审看整片，第 9 步准备交接素材。修改视频时，可在意见中注明镜头或时间点。每个选定画幅有独立预览和 MP4，每个平台有对应标题与正文。下载版 ZIP 包含所选画幅的 MP4、封面和所选平台的标题与正文。

## 演示与团队交付

演示与真实任务共用界面，使用内置课程、动态短段和视频预览。可以切换或确认阶段、试填反馈、复制示例文案，以及下载示例材料包。演示中的操作仅在当前页面生效。

正式稿件放 `narration/<视频ID>.md`，视频与最新验收版从 `episodes/README.md` 进入，复用材料放 `resources/`。选题、计划、确认、交接和发布结果仍以对应GitLink Issue为准。工作安排见 [RFC #1](https://www.gitlink.org.cn/p75298136/MXStudio/issues/1)。

## 预览与导出

源码与发行包共用固定版本的 Motion Showreel 预览组件。场景制作读取项目内的 `mx-studio` Skill，确认后由工作台渲染并导出。

实际任务确认动态短段后，使用 `mx-studio` v2 场景模块、新版曦曦大头库和统一字幕层制作连续动画；新任务默认3:4，仍支持9:16、16:9和1:1。旧 SVG 分层制作入口已移除，已发布的历史工程快照保留回放与导出。格式见 [场景接口](scripts/motion-format.md)。确认整片预览后导出 MP4 和材料包。导出需要可用的 Playwright 浏览器和 ffmpeg/ffprobe。

源码版和安装版按任务目录连接本机服务。默认目录为 `~/.mxstudio/workbench/executors/host`，Windows 对应 `%USERPROFILE%\.mxstudio\workbench\executors\host`。要接续其他目录的既有任务，可在启动工作台和调用宿主脚本时都设置 `XIXI_DATA_DIR`，指向包含 `tasks` 的原数据目录。切换前先停止管理该目录的服务。

较早源码版的任务可能保存在 `console/.runtime/agent/tasks`。如需迁移，先停止相关工作台，再复制完整任务目录。若目标目录已有相同编号，保留两份源数据并核对版本。任务数据保存在当前机器上。团队交付时将验收成片放入 `episodes/`，并提供可访问的可编辑工程和 Issue 记录。

## 验证

```bash
npm run check
npm test
```

`check` 检查控制台 JavaScript 语法，并按 `vendor/sources.lock.json` 核对每个上游文件的字节数和 Git blob SHA。

测试覆盖场景渲染、多画幅、预览与导出、任务确认与返修、接口令牌及文件读取范围。发行验收使用宿主夹具领取阶段，将课程输入推进到 MP4、封面与发布材料包下载。验收脚本从独立安装目录操作工作台，运行方法见 [发行包验证](../docs/agent-workbench-api.md)。实际课程内容仍需用户审看与确认。

## 目录

| 位置 | 内容 |
| --- | --- |
| `public/` | 网页、Motion编辑器适配与无声场景 |
| `scripts/serve-workbench.mjs` | 本机服务与原生Motion代理 |
| `scripts/repository-files.mjs` | 仓库文档只读入口 |
| `scripts/check.mjs`、`tests/` | 语法、上游完整性与行为测试 |
| `package.json`、`package-lock.json` | 独立、可复现的依赖 |

第三方来源与许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。接续接口与未实现项见 [控制台接口说明](../docs/console-interface.md)。
