# MXStudio 场景渲染

在当前任务目录调用 `node "$SKILL/scripts/render-motion.mjs"`。进程在隔离的 Chromium 页面按指定时间渲染场景，逐帧交给 FFmpeg。场景和素材留在任务目录。渲染使用浏览器内部虚拟地址读取素材。

## 依赖

在提供 Node.js 22+、FFmpeg（libx264、AAC）和 ffprobe 的环境中，按锁文件安装 Playwright 和思源黑体。以下命令假定 `$SKILL` 是可写的 Skill 副本。如宿主共享的 Skill 目录只读，可先把整个 Skill 复制到当前 run 的私有目录，再将 `$SKILL` 指向该副本。

```sh
npm ci --ignore-scripts --prefix "$SKILL/runtime/motion"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.mxstudio-browsers"
node "$SKILL/runtime/motion/node_modules/playwright/cli.js" install --only-shell chromium
node "$SKILL/scripts/render-motion.mjs" check
```

已有 Chromium 可执行文件时，可用 `CHROME_PATH` 指定，并沿用宿主提供的系统库。自定义工具路径可用 `MXSTUDIO_FFMPEG`、`MXSTUDIO_FFPROBE`。检查命令会在容器内短暂启动无头 Chromium，同时验证字体和编码器。首个样片验证场景端到端可渲染。

## 来源

文件以 MXStudio PR 37 的 `adccd521420f367105cd1dcb342a6ed3bbb0db00` 为基线。[PR 37](https://gitlink.org.cn/p75298136/MXStudio/pulls/37)

| 文件 | 来源和适配 |
| --- | --- |
| `scene-renderer.mjs` | 原 `console/scripts/scene-renderer.mjs`。沿用场景隔离、确定性检查和视频编码。新增指定时间段、FFmpeg 路径和旧工程的 OTF MIME 类型。 |
| `motion-project.mjs` | 原 `console/scripts/motion-project.mjs` 的工程验证、资源装配与兼容逻辑。资源改从本 Skill 读取。 |
| `files.mjs` | 原 `console/scripts/agent-store.mjs` 的安全文件读取与倍速规则，及 `console/scripts/runtime-paths.mjs` 的路径检查。 |
| `motion-scene/` | 原 `console/scripts/motion-scene/` 的播放器、场景运行时和字体许可。 |
| `character/` | 原 `skills/animate-character/` 的角色库和动作。表情文件复用本 Skill 的 `xixi/`。 |
| `package-lock.json` | 原 `console/package-lock.json` 锁定的 Playwright 和思源黑体。 |
