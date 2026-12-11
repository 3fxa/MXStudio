# 视频运行环境

工作台从已确认的口播稿和画幅开始制作。当前 Agent 调用项目内的 `animate-explainer-scenes` 生成动态短段与完整场景，工作台使用 Playwright 和 FFmpeg 渲染并导出。Motion Showreel 的预览组件负责在控制台播放对应版本、展示镜头时间线和制作进度。[视频制作 Skill](../skills/animate-explainer-scenes/SKILL.md) · [工作台接口](agent-workbench-api.md)

## 工作台

运行需要 Node.js 22 或更高版本、可用的 Chromium 浏览器、支持 libx264 的 FFmpeg 和 ffprobe。从仓库根目录运行以下命令准备 npm 依赖并检查本机执行器和渲染环境。

```sh
node scripts/start.mjs --setup
node scripts/start.mjs --check
```

浏览器优先使用显式配置的 `CHROME_PATH`。自动探测支持 Playwright Chromium、系统 Chrome 和 Edge。使用配音时按选定的声音引擎准备依赖，已有配音的镜头按对应时间段播放。[安装说明](../INSTALL.md) · [配音对接](../skills/sync-narration-audio/references/workbench.md)

## 独立的 SGLang 讲解任务

单独制作 SGLang 技术文章或 PR 讲解视频时，可以从项目参考的固定版本取得 SGLang Explainer Video 的运行环境与安装说明。[上游 Skill](https://github.com/BBuf/AI-Infra-Auto-Driven-SKILLS/tree/ecfadca7e60a26105c72dfa384b4617c7d26ba44/skills/sglang-explainer-video)
