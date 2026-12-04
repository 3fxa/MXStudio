# 视频运行环境

工作台从已确认的口播稿和画幅开始制作。Hermes 或 Codex 调用项目内的 `mx-studio` 生成动态短段与完整场景，工作台使用 Playwright 和 FFmpeg 渲染并导出。Motion Showreel 的预览组件负责在控制台播放对应版本、展示镜头时间线和制作进度。[视频制作 Skill](../.agents/skills/mx-studio/SKILL.md) · [工作台接口](agent-workbench-api.md)

## 工作台

运行需要 Node.js 22 或更高版本、可用的 Chromium 浏览器、支持 libx264 的 FFmpeg 和 ffprobe。从仓库根目录运行以下命令准备 npm 依赖并检查本机执行器和渲染环境。

```sh
node .agents/skills/mxstudio/scripts/start.mjs --setup
node .agents/skills/mxstudio/scripts/start.mjs --check
```

浏览器优先使用显式配置的 `CHROME_PATH`。自动探测支持 Playwright Chromium、系统 Chrome 和 Edge。使用配音时按选定的声音引擎准备依赖，已有配音的镜头按对应时间段播放。[安装说明](../.agents/skills/mxstudio/INSTALL.md) · [配音对接](../production/voice-sync/references/workbench.md)

## 独立的 SGLang 讲解任务

SGLang Explainer Video 使用 Node.js 22 或更高版本、Bash、Python venv、Chrome 或 Chromium、FFmpeg 和 ffprobe。其安装脚本会获取 `heygen-com/hyperframes@d0b551d0330d4d2cd932348a911b5457ed1ed3c8`，使用其中的 `skills/pr-to-video`、`skills/media-use`，并固定 CLI 为 `hyperframes@0.8.149`。Python 依赖包括 edge-tts、fonttools、brotli、pillow、jieba、pypinyin，使用 Noto 中文字体。[上游 Skill](../vendor/skills/sglang-explainer-video/SKILL.md) · [来源清单](../vendor/sources.lock.json)

脚本使用 Bash 与 POSIX 路径，Windows 可使用 WSL/Linux 环境。Apple Silicon 上的 mlx-whisper、可选 MFA 或 Praat 按实际任务配置。
