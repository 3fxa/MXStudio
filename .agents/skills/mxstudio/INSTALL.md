# 安装和启动 MXStudio

MXStudio 默认使用本机 Hermes 的 Python 环境和模型配置。也可以设置 `MXSTUDIO_RUNNER=acp`、`MXSTUDIO_ACP_COMMAND` 与 `MXSTUDIO_ACP_ARGS`（JSON 数组），使用已安装的 ACP Agent。例如 Codex 使用 `codex-acp` 与 `[]`，Windows npm 用户可指定包内 .exe 的绝对路径。ACP 模式只需所选 Agent 和公共渲染依赖。准备 Node.js 22 或更高版本、npm、可编码 H.264 的 FFmpeg 和 ffprobe。工作台优先使用 PATH 里的编码工具，也会查找 Hermes 包管理器已安装的 FFmpeg。使用默认执行器时，按 [Hermes 安装说明](https://hermes-agent.nousresearch.com/docs/getting-started/installation) 安装源码版，在该环境中用 `hermes model` 选择可调用工具的模型。

## 从源码启动

在 MXStudio 仓库根目录运行以下命令。第一条准备 npm 依赖、Playwright Chromium 并检查环境，第二条在检查通过后打开工作台。

```sh
node .agents/skills/mxstudio/scripts/start.mjs --setup --check
node .agents/skills/mxstudio/scripts/start.mjs --open --port 0
```

以后可直接运行第二条。在已打开仓库且能操作本机终端的 AI 会话中，也可以说「打开工作台」。首次启动时保持终端中的服务运行，浏览器未自动打开时可使用终端显示的完整本机链接。

## 安装独立发行包

解压后，在包含 `SKILL.md` 的 `mxstudio` 目录运行 `node scripts/install.mjs`。从完整源码也可以在仓库根目录运行 `node .agents/skills/mxstudio/scripts/install.mjs` 安装同一份 Skill。两种方式默认安装到 Hermes 的 skills 目录，可用 `--skills-dir <skills 父目录>` 指定目标的父目录。检查通过后，安装器打印对应安装目录的启动命令。

包内提供 `mx-studio` 的制作说明、示例、角色素材和控制台预览组件，Hermes 与 Codex 共用这份运行时。已加载 `mxstudio` Skill 的 AI 会话可用「打开工作台」启动。源码版和安装版按执行器共用用户目录下的任务。同一任务目录已有服务时，启动器会返回正在运行的链接。

发行包附带 Hermes 原生插件 `hermes-plugin/mxstudio`，包含阶段工具、文件版本保护与流式进度模块。插件安装、命令和 Hermes Runs 全阶段接入见仓库 `docs/agent-integration.md` 的「Hermes 原生插件」，包内对应文件是 `runtime/docs/agent-integration.md`。

## 执行器配置

启动器会查找 Hermes 源码安装的 Python 环境。自定义安装可通过 `MXSTUDIO_HERMES_PYTHON` 指定能够导入 `run_agent.AIAgent` 的解释器。默认使用 Hermes 的模型设置，也可通过 `MXSTUDIO_HERMES_PROVIDER` 和 `MXSTUDIO_HERMES_MODEL` 指定已有的供应商与模型。密钥保存在 Hermes 配置中。对本机 OpenAI 兼容服务，可用 MXSTUDIO_HERMES_LOCAL_URL 指定回环地址并用 MXSTUDIO_HERMES_MODEL 选择模型。Windows 和 WSL 各自在同一个系统环境中运行 Node、Hermes 和渲染工具。

默认模式 `workspace` 给 Hermes 文件工具，并把可写目录设为当前任务。Hermes SDK 在视频阶段可直接调用配音与音轨绑定工具。需要自行运行其他本机脚本时，可用 `--permissions full-access` 开启终端工具。工作台负责渲染、视频导出和版本确认。运行 `node scripts/start.mjs --check` 可以查看 Hermes、浏览器与编码工具检查结果；模型连通性在真实任务中验证。

在网页粘贴课程原文或 B 站链接，选择平台和画幅，点「开始创作」。逐步确认课程、选题、计划、口播、动态短段、镜头与预览，再领取发布材料。B 站字幕要求登录时，页面会给出二维码。关闭服务后可以从「我的任务」接续。

## 首次试用

将[《网页缓存入门》课程样例](references/example-course.md)粘贴到任务输入。选择选题，确认动态短段及预览后查看小红书发布材料。样例要求制作一条 8 秒、带字幕的 3:4 无声动画。

## 手动发布

在小红书发布材料页点击「标题」或「正文」所在行，将文案分别复制到创作中心。点击「封面」或「视频」可打开文件所在的文件夹。用户在小红书创作中心登录、粘贴文案、上传素材并发布。

## 依赖与接续

- 如果已在 WSL2 使用 Hermes，可继续在同一个 Ubuntu 环境中安装并启动工作台。
- 安装器按包内锁文件准备依赖。缺少工具时，根据检查结果补齐后重试。已手工复制整个 Skill 时，可以在安装目录依次运行 `node scripts/start.mjs --setup`、`node scripts/start.mjs --check`。
- 升级时先停止旧工作台，将旧 `mxstudio` Skill 文件夹移到 `skills` 目录之外作备份，再运行安装器。
- Linux 或 WSL2 制作中文字卡时，需要系统安装可用的中文字体，例如 Noto Sans CJK。若 Chromium 提示缺少共享库，请先按 Playwright 提示补齐 Linux 系统依赖。
- 获取 B 站字幕时可用 yt-dlp 补充查找公开字幕。也可以直接粘贴原文或导入 TXT、MD、SRT、VTT。B 站扫码只在链接取字幕需要登录时出现，登录状态保存在本机工作台数据目录，需要时可点「断开 B 站」。配音任务还需要可用的声音来源。
- macOS 的 `~/.mxstudio/workbench` 和 Windows 的 `%USERPROFILE%\.mxstudio\workbench` 是默认根目录。Hermes 任务保存在 `tasks`，Codex ACP 任务保存在 `executors/codex/tasks`。通过 `XIXI_DATA_DIR` 可以选择独立数据目录。
- 旧源码版的 `console/.runtime/agent/tasks` 可迁移。停止相关工作台后，把每个完整任务目录复制到对应执行器的 `tasks`，保留原目录，避免覆盖同名任务。
