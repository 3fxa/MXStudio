# MXStudio 场景渲染

在当前任务目录调用 `node "$SKILL/scripts/render-motion.mjs"`。进程在隔离的 Chromium 页面按指定时间渲染场景，逐帧交给 FFmpeg。场景和素材留在任务目录。渲染使用浏览器内部虚拟地址读取素材。

## 依赖

环境需提供 Node.js、FFmpeg、Chromium 无头浏览器和系统中文字体，然后用 `node "$SKILL/scripts/render-motion.mjs" check` 检查。完整命令、系统库、自定义工具路径和第一段 MP4 的验收方法见[安装与验证](../../references/installation.md)。

## 来源

文件以 MXStudio PR 37 的 `adccd521420f367105cd1dcb342a6ed3bbb0db00` 为基线。[PR 37](https://gitlink.org.cn/p75298136/MXStudio/pulls/37)

| 文件 | 来源和适配 |
| --- | --- |
| `scene-renderer.mjs` | 原 `console/scripts/scene-renderer.mjs`。沿用场景隔离、确定性检查和视频编码。新增指定时间段、FFmpeg 路径和旧工程的 OTF MIME 类型。 |
| `motion-project.mjs` | 原 `console/scripts/motion-project.mjs` 的工程验证、资源装配与兼容逻辑。资源改从本 Skill 读取。 |
| `files.mjs` | 原 `console/scripts/agent-store.mjs` 的安全文件读取与倍速规则，及 `console/scripts/runtime-paths.mjs` 的路径检查。 |
| `motion-scene/` | 原 `console/scripts/motion-scene/` 的播放器和场景运行时。 |
| `character/` | 原 `skills/animate-character/` 的角色库和动作。表情文件复用本 Skill 的 `xixi/`。 |
| `package-lock.json` | 原 `console/package-lock.json` 锁定的 Playwright。 |
