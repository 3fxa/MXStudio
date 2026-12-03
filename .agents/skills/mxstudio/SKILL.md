---
name: mxstudio
description: 安装、打开或排查 MXStudio 本机科普视频工作台。用户说「打开工作台」或「打开 MXStudio 工作台」，或要开始、接续 MXStudio 制作任务时使用。用已配置的 Hermes 或 Codex ACP 从课程原文或字幕完成选题、口播、动态短段、逐镜制作和审片，交付成片、封面和平台文案。
---

# MXStudio 创作工作台

从此 SKILL.md 所在目录解析下文的脚本。安装后的 Skill 包含工作台运行时、视频制作 Skill `mx-studio` 和 Motion Showreel 的预览组件。

## 从仓库安装 Skill

用户提供 MXStudio 仓库地址并要求安装时，获取完整仓库并读取本文件。先识别当前助手的 Skill 安装目录，以及本机已有的 MXStudio 安装。安装器会打包工作台运行时，不能只复制本文件或源码中的 `mxstudio` 目录。

1. 检查 Node.js 22 或更高版本、npm、带 libx264 的 FFmpeg 和 ffprobe。缺少时按当前系统的方式安装。确定工作台执行器，优先复用已配置的 Hermes 或 ACP Agent。默认执行器是 Hermes，Codex 需要另外具备 `codex-acp` 入口及其登录配置。详细配置见 [安装说明](INSTALL.md)。
2. 从仓库根目录运行安装器。Hermes 的默认安装目录由安装器决定：

   ```sh
   node .agents/skills/mxstudio/scripts/install.mjs
   ```

   安装到其他助手时，用 `--skills-dir` 指定该助手的 Skill 父目录。例如 Codex 的默认父目录为 `~/.codex/skills`，设置了 `CODEX_HOME` 时使用该目录下的 `skills`。将实际路径作为一个参数传入：

   ```sh
   node .agents/skills/mxstudio/scripts/install.mjs --skills-dir "<Skill 父目录的实际路径>"
   ```

   安装器准备 npm 依赖和 Chromium，并检查执行器与编码工具。使用 ACP 时，安装前在执行安装命令的环境中设置 `MXSTUDIO_RUNNER=acp`、`MXSTUDIO_ACP_COMMAND` 和 `MXSTUDIO_ACP_ARGS`。例如 Codex 的命令为 `codex-acp`，参数为 `[]`。后续启动需再次提供这些设置。也可在 `~/.mxstudio/workbench/executors.json` 的 `acp` 字段保存 `name`、`command` 和 `args`，以便在工作台选择。保留已有配置，详细说明见运行时的 `console/README.md`。安装目标已存在时，检查现有安装并参考安装说明升级，不覆盖原目录。安装失败时处理输出中的缺失项后重试。
3. 确认安装器报告成功和实际安装路径。按当前助手的 Skill 加载方式刷新或开启新会话。当前会话也可直接读取安装后的 `SKILL.md`。告知用户模型登录或授权等需要其参与的步骤。

环境检查验证 Hermes 可用性或 ACP 握手，模型调用需通过真实任务验证。检查成功后按下方步骤打开工作台。

## 打开工作台

1. 沿用用户已配置的执行器，默认使用 Hermes。使用 ACP Agent 时，可设置 `MXSTUDIO_RUNNER=acp`、`MXSTUDIO_ACP_COMMAND` 和 JSON 参数数组 `MXSTUDIO_ACP_ARGS`。例如 Codex 的命令是 `codex-acp`，参数是 `[]`。环境要求见 [安装说明](INSTALL.md)。
2. 用户要求安装时，按上面的步骤安装到当前助手的 Skill 目录。已安装时使用安装目录，环境变动后运行 `node scripts/start.mjs --check`。仅从源码启动时，在本 Skill 目录运行 `node scripts/start.mjs --setup --check`。拿到独立发行包时，也可在解压后的 Skill 目录运行 `node scripts/install.mjs`。
3. 在可持续运行的终端会话中执行 `node scripts/start.mjs --open --port 0`。启动器优先打开同一任务目录已有的工作台，否则选择空闲端口并启动服务。首次启动时保持命令在前台运行。将启动器显示的完整本机链接发给用户，以便浏览器未自动打开时使用。
4. 在网页粘贴课程原文、导入字幕，或输入 B 站视频链接。选择平台和画幅后点「开始创作」。当课程字幕需要登录时，工作台会提示用户用哔哩哔哩 App 扫码，确认后自动重试。接续制作时从「我的任务」选择已有任务。

## 制作与交付

工作台的主流程为课程输入 → 选题 → 研究与计划 → 口播稿 → 视频制作 → 材料包。确认口播后，所选执行器按 `mx-studio` Skill 将确认稿制作成动态短段，再沿用确认的短段工程制作完整视频。Motion Showreel 的预览框显示当前制作阶段、镜头和可播放版本。

工作台按当前版本记录每次确认。确认动态短段后沿用其工程制作完整视频。用户可按镜头或秒数返修。第 8 步确认预览后，第 9 步从对应版本导出所选画幅的 MP4 和封面，所选执行器根据已确认口播准备平台文案。

小红书文案在同一张卡片内逐行点击复制，点击封面或视频会打开文件所在的文件夹。用户在小红书创作中心手动粘贴文案、上传素材和发布。其他平台可下载对应材料包。

安装及依赖问题见[安装说明](INSTALL.md)，任务恢复、数据位置与执行器接口见[接入说明](references/integration.md)。
