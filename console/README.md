# MXStudio 控制台

团队成员可按 [Skill 安装说明](../.agents/skills/mxstudio/INSTALL.md) 安装并使用自己的 Agent 模型配置。下面的 npm 启动步骤适用于源码开发。

启动器默认使用受限文件工具。可通过 `--permissions workspace` 或 `--permissions full-access` 选择执行权限，亦可设置 `MXSTUDIO_HERMES_PERMISSIONS`。工作台会显示当前权限模式，每次运行的模式记录在任务的 `execution.json`。

第 6、7 步视频制作使用执行器可用的完整工具集，可在提交前用 `render-draft-frames.mjs` 试渲染，并调用视觉工具检查画面。接入方式见 [Agent 接入指南](../docs/agent-integration.md#视频制作工具与抽帧)。

从课程输入、选题到视频制作与材料包的网页工作台。Hermes 与 Codex 使用同一个 `mx-studio` 视频制作 Skill。控制台内嵌 Motion Showreel 的预览框，可查看当前制作阶段和逐镜成果。

## 启动

需要 Node.js ≥22、npm。在仓库根目录执行：

```bash
cd console
npm ci
npm start
```

打开终端显示的完整本机链接，按 Ctrl+C 停止。同一执行器已有工作台时，启动命令会显示已有链接。同一数据目录在重启后复用令牌。未指定端口或指定 `0` 时优先使用上次的端口，遇到占用会选空闲端口。可用 `XIXI_PORT` 指定固定端口（例如 `XIXI_PORT=4175 npm start`）。服务仅监听本机。

Windows 源码开发可直接使用 PowerShell。准备 Node.js 22 或更高版本、npm、已配置模型的 Hermes 或 ACP Agent 和带 libx264、ffprobe 的 FFmpeg。在仓库根目录运行以下命令。第一条准备依赖并检查浏览器、编码器和执行器可用性，检查通过后执行第二条，在空闲端口打开工作台。

```powershell
node .\.agents\skills\mxstudio\scripts\start.mjs --setup --check
node .\.agents\skills\mxstudio\scripts\start.mjs --open --port 0
```

前端无需构建。`public/` 也能单独用于静态预览，但仓库文件读取与本机导出需要这里的 Node 服务。

## Agent 接入（本地分支）

工作台默认使用 Hermes。配置 ACP 后，点右上角的执行器 Logo 切换执行器，点旁边的模型名称选择该执行器的模型。切换时显示对应的任务列表。结果通过事件流回传，网页确认后继续；反馈可停止并返修，任务状态持久化。安装包与API详见 [Agent工作台接口](../docs/agent-workbench-api.md)。点击「查看演示」可在同一界面浏览示例。

课程输入、选题、研究计划、口播稿和材料包共用审核布局。课程链接、原文或字幕填入「课程资料」，时长、画幅和选题数量等写在「制作要求」。当前结果在内容区内滚动，课程大纲和逐字稿可各自滚动。修改意见和确认操作固定在工作台底部。填写意见并发送后，Agent 会修改当前查看的结果。

启动时请使用终端显示的完整链接（含临时令牌）。仅本机可访问，不直接提供公网任务执行。可通过仓库 `.agents/skills/mxstudio/scripts/start.mjs --open` 启动，打包脚本生成包含运行时的可分发Skill。

### 小红书发布交接

确认整片预览后，工作台准备成片、封面和文案。点击同一张文案卡片的「标题」或「正文」行，分别复制到剪贴板。点击「封面」或「视频」可打开文件所在的文件夹。用户在小红书创作中心手动粘贴文案、上传素材并发布。

## 真实任务与材料包

任务进入待确认状态，或执行停下来需要扫码、补资料、重试时，工作台会在本机播放一声短提示音。浏览器在后台也可以听到。

本机 `/index.html` 进入创作流程。课程可以粘贴原文或导入 TXT、Markdown、SRT、VTT。输入完整 B 站视频链接后，工作台按对应分 P 直接请求 B 站字幕。备用获取方式也只请求字幕。公开字幕取不到且需要登录时，工作台会在执行进度区显示二维码。用哔哩哔哩 App 扫码确认后自动重试，也可以选择「使用已有课程资料」。如果视频没有可用字幕，可以补充课程原文。

B 站登录凭据加密保存在本机。升级后首次启动会自动转换旧凭据，点击「断开 B 站」可清除本机凭据和密钥。

B 站扫码登录、视频信息和字幕请求优先直连。遇到连接错误或超时，工作台再尝试 macOS 或 Windows 的手动系统 HTTP(S) 代理，也支持 `HTTPS_PROXY`、`HTTP_PROXY` 和 `NO_PROXY` 环境变量。

「课程输入」提交链接后显示当前进度，解析出课程名称后在顶部展示名称。结果区左侧是大纲，右侧是逐字稿，窄窗依次展示。可在下方提交修改意见，点输入框右侧的「Next」确认并开始选题。后续各阶段也使用「Next」确认。取得字幕或导入已有转写后，结果区同时展示课程大纲和分段整理、去掉时间戳的逐字稿，可阅读并提出修改。确认后，选题参考已确认逐字稿与原字幕。每题只显示标题和一段会讲的知识点。默认 10 题，在任务中写「生成 20 个选题」或在选题页提出「改成 20 个」可调整数量。课程、选题、研究计划、口播稿依次确认。确认口播后，第 6 步审核可播放的动态短段，第 7 步按确认稿生成可播放的 Motion 镜头，第 8 步审看整片，第 9 步准备交接素材。修改视频时，可在意见中注明镜头或时间点。每个选定画幅有独立预览和 MP4，每个平台有对应标题与正文。下载版 ZIP 包含所选画幅的 MP4、封面和所选平台的标题与正文。真实执行需要已配置模型的 Agent、Playwright Chromium、ffmpeg 和 ffprobe。

## 演示与团队交付

演示与真实任务共用界面，使用内置课程、动态短段和视频预览。可以切换或确认阶段、试填反馈、复制示例文案，以及下载示例材料包。演示中的操作仅在当前页面生效。

正式稿件放 `narration/<视频ID>.md`，视频与最新验收版从 `episodes/README.md` 进入，复用材料放 `resources/`。选题、计划、确认、交接和发布结果仍以对应GitLink Issue为准。工作安排见 [RFC #1](https://www.gitlink.org.cn/p75298136/MXStudio/issues/1)。

## 预览与导出

源码与发行包共用固定版本的 Motion Showreel 预览组件。场景制作读取项目内的 `mx-studio` Skill，确认后由工作台渲染并导出。

实际任务确认动态短段后，使用 `mx-studio` v2 场景模块、新版曦曦大头库和统一字幕层制作连续动画；新任务默认3:4，仍支持9:16、16:9和1:1。旧 SVG 分层制作入口已移除，已发布的历史工程快照保留回放与导出。格式见 [场景接口](scripts/motion-format.md)。确认整片预览后导出 MP4 和材料包。导出需要可用的 Playwright 浏览器和 ffmpeg/ffprobe。

源码版和安装版按执行器共用本机任务。默认根目录为 macOS 的 `~/.mxstudio/workbench` 或 Windows 的 `%USERPROFILE%\.mxstudio\workbench`。Hermes 使用根目录下的 `tasks`，Codex ACP 使用 `executors/codex/tasks`，其他 ACP 执行器使用各自的子目录。设置 `MXSTUDIO_ACP_COMMAND` 和 `MXSTUDIO_ACP_ARGS` 可在同一个工作台启用 Hermes 与 ACP，也可在默认根目录的 `executors.json` 保存本机配置，例如 `{"acp":{"name":"Codex","command":"codex-acp","args":[]}}`。可执行路径和 Windows 用法见 [ACP 配置](../docs/agent-integration.md#用-acp-接入其他-agent)。显式设置 `XIXI_DATA_DIR` 会启动一个独立目录和执行器。同一目录由一个服务管理，多次启动会复用该服务。

旧源码版的任务可能还在 `console/.runtime/agent/tasks`。迁移时先停止相关工作台，按执行器复制完整任务目录到新的 `tasks`。遇到同一任务编号时保留两份源数据并核对版本后再处理。任务数据只在当前机器共享。团队交付仍将验收成片放 `episodes/`，并提供可访问的可编辑工程和 Issue 记录。

## 验证

```bash
npm run check
npm test
```

`check` 检查控制台 JavaScript 语法，并按 `vendor/sources.lock.json` 核对每个上游文件的字节数和 Git blob SHA。

测试覆盖确定性场景与四种画幅、原生编辑器接口、非审核阶段禁用导出、session保存与CSRF、任务/输入版本隔离，以及仓库原稿的哈希与路径读取范围。集成测试会导出短片并校验ZIP、批准快照与音轨；模型使用测试替身，不证明真实模型或平台服务可用。原生插件需另做真实 Runs 验收。

Python 回归使用 `python -m unittest discover -s tests -p "test_hermes*.py"`。真实 Windows SDK 回归单独用 Hermes Python 执行 `tests/test_hermes_installed.py` 并设置 `HERMES_SDK_SOURCE` 为安装源码路径；该入口允许 SDK 在导入测试前切换其受管解释器。

浏览器交互与截图需另做实际检查。没有真实口播稿时，载入列表应明确显示为空，不用示例冒充正式稿。

## 目录

| 位置 | 内容 |
| --- | --- |
| `public/` | 网页、Motion编辑器适配与无声场景 |
| `scripts/serve-workbench.mjs` | 本机服务与原生Motion代理 |
| `scripts/repository-files.mjs` | 仓库文档只读入口 |
| `scripts/check.mjs`、`tests/` | 语法、上游完整性与行为测试 |
| `package.json`、`package-lock.json` | 独立、可复现的依赖 |

第三方来源与许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。接续接口与未实现项见 [控制台接口说明](../docs/console-interface.md)。
