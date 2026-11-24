# 曦曦大头动效库

12 个透明大头表情，6 类可复用场景。版本 0.2.0，均为待审核候选。沿用用户选定表情图，不重新生成角色。原全身动作参考中的表演意图改编为大头贴纸动作，本包不包含教鞭、手势、走路、声音或口型。

## 审核

在本目录执行 `python3 -m http.server 8080 --bind 127.0.0.1`，打开 http://127.0.0.1:8080/ 。浏览器直接用 file:// 打开会受 ES 模块与 fetch 限制。

审核页可选择六个场景、慢放、逐帧、切换目标位置、改变角色尺寸、查看透明叠层并保存透明单帧。开场与告别有独立切换。六个缩略预览自动复位重播；这不代表动作首尾无缝循环。正式嵌入前仍需人工审核。

| 调用 ID | 场景 | 表演 |
| --- | --- | --- |
| `explain` | 讲解 | 弧线入场，停稳讲解、轻点头 |
| `memory` | 帮助记忆 | 靠近要点，提醒、两次轻点头，鼓励确认 |
| `inspiration` | 发现灵感 | 疑惑、歪头思考，亮灯泡时轻跃，开心收势 |
| `emphasis` | 强调重点 | 靠近，短促前倾，重点表情停留 |
| `warning` | 警告提醒 | 谨慎停住，识别错误时略后撤，维持担心表情 |
| `greeting` | 开场与告别 | `opening` 俏皮探入；`farewell` 开心回应后离场 |

表情在语义节点直接换图，位置连续；不是连续面部骨骼、眨眼或嘴形动画。12 个表情均有使用，没有通过叠化造成双脸。小符号已经在原 PNG 中，随表情出现。

## 文件分工

- `assets/`：12 张透明 PNG；宽高、核心头部锚点和包含提示符号的范围见 `manifest.json`。
- `library.js`：核心 Canvas 组件，浏览器运行时无第三方依赖。
- `motions.js`：六套动作定义与表情序列。
- `index.html`、`gallery.js`、`gallery.css`：独立审核页。
- `scene-renderer.js`：审核页的课程卡片和字幕示例；不属于角色组件。
- `render.html`、`scripts/export.cjs`：无背景、无卡片的离线透明帧导出入口。
- `package.json`：仅离线导出需要 Playwright，网页调用不需要安装 npm 包。
- 仓库额外保留 `prepare-assets.cjs` 和 `checks/`，前者从上级 `head-expressions/xixi-chibi-twelve-extra.png` 重建素材，后者记录本机检查；下载包无需这些文件。

## 嵌入其他视频

从仓库复制整个 `production/xixi-motion/head-motion-library/` 目录到自己的视频工程，通过 HTTP 加载。不要只复制 library.js；它还需要 motions.js、manifest.json 和 assets。课程内容、背景、字幕、声音由调用方制作，组件只画角色与可选指引线。

```js
import {createHeadLibrary} from './library.js';
const library = await createHeadLibrary();
const actor = library.createMotion('memory', {
  targetRect: {x:305,y:420,width:330,height:145},
  viewport: {width:720,height:960},
  size:180,
  startTime:12,
  duration:6.8,
  placement:'auto',
  avoidRects:[{x:30,y:865,width:660,height:75}]
});

// 每帧先清画布、绘制课程，再叠角色。使用主视频时间，而不是另起独立计时器。
// 1080×1440 画布对应这里的 720×960 逻辑坐标。
ctx.save();
ctx.scale(1.5,1.5);
actor.render(ctx, videoTimeInSeconds, {showConnector:true});
ctx.restore();
```

只渲染角色叠层时在透明 Canvas 清空后调用 `render`，不要填充背景。Remotion 或其他逐帧渲染器中，用 `frame / fps` 作为 videoTimeInSeconds；`await createHeadLibrary()` 需在首帧前加载完成。影片暂停、跳帧、换配音时，结果由同一时间确定，不依赖累计播放状态。

### 参数

| 参数 | 默认值与含义 |
| --- | --- |
| `targetRect` | 必填，真实知识点的 `{x,y,width,height}`，使用逻辑画布坐标 |
| `viewport` | `{width:720,height:960}`；可更换画幅，目标也需随新构图设置 |
| `size` | 170，核心头部宽度，提示符号另占空间；片头片尾建议适当放大 |
| `startTime` | 0，在主视频中的起始秒数；区间外不显示 |
| `duration` | 6.8 秒，强调为 6.2 秒；等比例调整全部动作时序 |
| `placement` | `auto`，也可偏好 `above/left/right/below`，空间不够会选其他可用方向 |
| `origin` | 可选 `{x,y}`，自定义入场起点；默认从画面外侧下方进入 |
| `avoidRects` | 不希望最终站位遮挡的区域数组 |
| `connectorColor` | `#8054c5`，连接知识点的细线颜色 |
| `variant` | 仅 greeting 生效：`opening` 或 `farewell` |
| `cues` | 可选，见下面时序说明 |

`cues` 在标准 6.8 秒局部时轴中定义：`{moveStart:.15,arrive:2.15,emphasis:4.4,confirm:5.3,end:6.8}`。严格按顺序设置；`duration` 会把这些节点整体缩放到实际时长，`startTime` 再平移到主视频。读取返回的 `actor.timing` 可得到最终主视频节点。配音完成后按真实语义设置这些节点；不是自动语音识别。

目标换位置或尺寸时重新创建动作。`actor.sample(time)` 返回表情、位置、旋转、大小、透明度和可见范围，`actor.render(ctx,time)` 直接绘制。`actor.connector(pose)` 返回当前角色边缘到真实目标边缘的两个端点。

当前路线适合单个卡片旁的入场：选择空位并沿圆角路径移动。`avoidRects` 参与最终站位选择，不是全程自动避障器；复杂多目标场景应拆段编排。自定义 origin、极端画幅和密集构图仍需审核；周围没有足够空间时会报错，应缩小角色或调整目标布局。

## 导出到剪辑软件

在包目录安装离线渲染依赖：

```sh
npm install
npx playwright install chromium
node scripts/export.cjs --motion memory --out ./exports/memory --fps 30 --format png
```

默认 1080×1440、透明背景、角色单独一层，没有审核页的卡片、字幕和指引线。PNG 序列可作为素材导入剪辑软件。已安装 FFmpeg 时也可导出：

```sh
node scripts/export.cjs --motion inspiration --out ./exports/inspiration --format webm
node scripts/export.cjs --motion greeting --variant farewell --size 250 --out ./exports/farewell --format mov
```

WebM 使用 VP9 Alpha；MOV 使用 ProRes 4444 Alpha。播放/剪辑软件需要支持对应透明通道；PNG 序列是最直接的核对方式。脚本保留透明帧与 render.json，不覆盖同名视频。`--target 305,420,330,145`、`--size 180`、`--duration 6.8` 可更改布局及时长；画幅用 `--width`、`--height`。导出逻辑坐标宽固定 720、高随画幅计算，目标必须放在该逻辑画幅内。`CHROMIUM_PATH` 可指定已有 Chromium。

仅检查几个时间点可用 `--format png --frames 0,60,120`，帧数按 fps 计算。制作完整课程时，优先直接调用组件跟随主视频逐帧输出，避免把片段的时长当成声音对齐结果。

## 本次检查与状态

63 种组合（6 类动作、告别变体、3 个尺寸、3 个目标位置），按 120 fps 检查连续位置、停稳后画面边界、目标避让、连接端点、确定性与时间区间。已检查 12 个表情覆盖、透明角像素和浏览器错误；结果见仓库 checks/six-scenes-results.json。自动检查只能发现实现问题，动作观感仍待用户审核。未生成配音、未发布、未把本轮标为已验收。


### 在自己的机器上复查

保持审核页服务运行后，在本目录执行：

```sh
npm install
npx playwright install chromium
XIXI_MOTION_URL=http://127.0.0.1:8080/ node checks/six-scenes.cjs
```

Windows PowerShell 可先设置 `$env:XIXI_MOTION_URL='http://127.0.0.1:8080/'`，再运行同一 Node 命令。检查截图会写入本目录的 checks；其中仅总览和 JSON 记录纳入版本管理。已有 Chromium 可设置 CHROMIUM_PATH。重建表情素材需额外安装 sharp，并保留上级 head-expressions 中的原图；常规使用不需要重建。
