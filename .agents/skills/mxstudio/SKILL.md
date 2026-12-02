---
name: mxstudio
description: 启动 MXStudio 本机科普视频工作台，用用户已配置模型的 Hermes 从课程原文或字幕完成选题、口播、风格选择、关键帧、逐镜制作和审片，交付各画幅 MP4 与平台文案 ZIP。适用于开始或接续 MXStudio 制作任务、安装及排查工作台。
---

# MXStudio 创作工作台

从此 SKILL.md 所在目录解析下文的脚本。安装包内已附工作台、风格参考和 Motion Showreel。

## 打开工作台

1. 新安装或环境变动时运行 `node scripts/start.mjs --check`。需要准备 JavaScript 依赖或 Chromium 时运行 `node scripts/start.mjs --setup`。默认使用 Hermes。要使用其他已配置的 ACP Agent，先设置 `MXSTUDIO_RUNNER=acp`、`MXSTUDIO_ACP_COMMAND` 和 JSON 参数数组 `MXSTUDIO_ACP_ARGS`，例如 OpenCode 使用 `opencode` 和 `["acp"]`。
2. 在可持续运行的终端会话中执行 `node scripts/start.mjs --open --port 0`，保持启动命令在该会话前台运行。启动器会选择空闲端口并打开浏览器，显示完整本机链接后即可回复用户。把这个链接交给当前用户，以便浏览器未自动打开时使用。首次打开时链接片段用于连接会话。已有本工作台会话时，优先回到原窗口。
3. 在网页粘贴课程原文、导入字幕，或输入 B 站视频链接。选择平台和画幅后点「开始创作」。当课程字幕需要登录时，工作台会提示用户用哔哩哔哩 App 扫码，确认后自动重试。接续制作时从「我的任务」选择已有任务。

## 制作与交付

工作台的主流程为课程输入 → 选题 → 研究与计划 → 口播稿 → 视频制作 → 材料包。视频制作共用 Motion Showreel 工作区，依次进行风格、关键帧、制作和预览四个环节。

工作台按当前版本记录每次确认。先选风格，再确认本片关键帧，随后才开始制作镜头。用户可按镜头或秒数返修。第 8 步确认预览后，第 9 步从对应版本导出所选画幅的 MP4，将视频、封面、口播稿和各平台文案打包供下载。

安装及依赖问题见[安装说明](INSTALL.md)，任务恢复、数据位置与执行器接口见[接入说明](references/integration.md)。
