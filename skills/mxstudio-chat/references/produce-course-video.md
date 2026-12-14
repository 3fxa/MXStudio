# 动画、字幕与成片

从已确认的口播和分镜出发。新稿先做有代表性的 20–30 秒样片，较短任务按实际台词截取。用准备交付的画幅与音轨制作样片。用户在对话确认后，在同一个场景工程里扩展完整视频。用户已经确认过短段或明确授权直接出整片时沿用相应决定。

## 选模板与安排镜头

1. 先查本次对话的附件、已确认的同系列工程和画幅。需要从头定风格的正式视频，按同一段原文制作三个候选关键帧，可参考[工程蓝图、扁平插画和撞色海报原图](style-directions.md)。用户已确认模板时直接按该版制作动态短段。
2. 按[动态讲解画面制作](scene-direction.md)逐段安排观看焦点，用[镜头表达方法](shot-patterns.md)选动作。可参考 [Transformer v3 的 40 秒原工程](../examples/transformer-v3/README.md)观察四个词如何变成矩阵、匹配分数、权重再汇成输出。KV Cache、Prefill/Decode 与连续批处理另有[可编辑的六镜 SVG 范例](../examples/inference-scenes/README.md)。根据本期口播替换对象与数据。
3. 用[实现与审片](motion-timing.md)核对逐句状态变化、跨镜位置和动作落点；用[曦曦动作与站位](character-direction.md)排入角色。画幅按已确认要求，无指定可从 1080×1440、24 fps 的 3:4 画布开始。浅底紫绿是历史系列的一种选择，适用于用户指定沿用原基准的任务。
4. 配音、字幕、角色和镜头共用[同一条音画时间轴](timeline-and-reuse.md)。需要新配音或强制对齐时使用[声音工具](../voice/README.md)。交付样片时一并保留使用的口播、场景、风格帧与已选音轨。后续扩展和返修引用该版本。

## 原版场景清单

要从可执行的完整例子开始，可复制 [Decoder-Only 双镜工程](../examples/decoder-next-token/README.md)。第一镜按全片时间单独导出；第二镜继续使用同一批词块和同一个场景，不需要重写已确认镜头。

以任务根目录为基准保存清单、场景和素材。使用 PR 37 的 `mx-studio` v2 清单。以下路径对应任务内的 `drafts/v1/`。`scene`、`assets` 和可选 `audio` 都相对于任务根目录。角色库由渲染器提供。额外资源预先放到任务目录，并逐项写入 `assets`。用 ASCII 相对路径与正斜线。给已有音轨时，`audio` 指向 PCM WAV。

```json
{
  "schema_version": 2,
  "engine": "mx-studio",
  "width": 1080,
  "height": 1440,
  "fps": 24,
  "scene": "drafts/v1/scene.js",
  "assets": [],
  "shots": [
    {"name": "浏览器把图片写入缓存", "seconds": 4, "captions": [[0, 2.5, "浏览器把收到的图片存进本地缓存。"]]}
  ]
}
```

宽高应为 64–1920 的偶数，帧率为 1–60 的整数，1–60 镜，合计不超过 1200 秒。每镜的 `seconds × fps` 应为整数。底部预留约 12% 给字幕，按语义分句，长句尽量控制在两行以内。字幕条形如 `[起始秒, 结束秒, 字幕]`，时间以本镜为基准，按顺序写且互不重叠。没有字幕时填 `[]`。保存音频原始句段时间和镜头起始时间，两者都以同一份稿件和声音为基准。

场景 JS 导出 `createScene({canvas, ctx, width, height, duration, plan, headLibrary})`，返回带 `render(t)` 的对象。渲染器传入全片绝对时间 `t`，同一时刻应在任意调用顺序下得到相同画面。用时间函数推进画面，并在 `createScene` 返回前读好素材。浏览器可用 `new URL('./asset.png', import.meta.url)` 解析依赖。每个依赖不超过 64 MiB，额外素材不超过 24 项。用传入的时间计算每帧，镜头之间沿用对象位置与动画轨迹。字幕由原版播放器用系统默认中文字体叠加，场景文字同样使用系统默认字体。

角色使用 `headLibrary.createMotion('explain', {...})`，可指定 `viewport: {width, height}`、`targetRect: {x, y, width, height}`、`size`、`startTime`、`duration`、`placement` 和字幕区域的 `avoidRects`。每帧在主画面之后调用返回对象的 `render(ctx, t)`。可用动作还包括 `memory`、`inspiration`、`emphasis`、`warning` 和 `greeting`，其中开场与告别使用 `variant: 'opening'` 或 `'farewell'`。

## 在任务目录后台渲染

从任务根目录运行，`$SKILL` 为已安装 Skill 的绝对路径。首次使用或自检缺项时，按[安装与验证](installation.md)准备对应系统的工具。

```sh
node "$SKILL/scripts/render-motion.mjs" check
node "$SKILL/scripts/render-motion.mjs" plan portrait_3_4 drafts/v1/manifest.json drafts/sample-v1.mp4 --shot 1
node "$SKILL/scripts/render-motion.mjs" plan portrait_3_4 drafts/v1/manifest.json drafts/video-v1.mp4 --cover drafts/cover-v1.png
```

画幅标识可为 `portrait_3_4`、`portrait`（9:16）、`landscape`、`square`，应和清单宽高对应。用 `--shot N` 取完整的第 N 镜，编号从 1 开始。跨镜头样片用 `--start 秒 --duration 秒` 指定区间。例如工程至少 28 秒时，用 `--start 8 --duration 20` 取第 8 秒至第 28 秒。省略 `--start` 从片头开始，省略 `--duration` 取到片尾。截取沿用同一份清单、声音和字幕。整片省略所有截取参数。需要封面时指定 `--cover`。需要变速时追加 `--rate`（支持 1、1.2、1.5 或 2），裁剪区间按变速前的源时间填写。

已有可执行的旧浏览器工程时，优先复用其中的本地场景、字幕和音轨。从任务根目录运行 `project` 模式。工程目录包含 `index.html`，准备好后暴露 `window.READY`、`window.DUR` 和 `window.render(t)`。有 `editor.json` 时读取其尺寸与帧率。音轨默认沿用工程内的 `audio/final.wav`，也可通过 `--audio` 指定对应 WAV。指定片段区间时使用秒数。

```sh
node "$SKILL/scripts/render-motion.mjs" project drafts/approved-project drafts/sample-v1.mp4 --start 0 --duration 20
```

按[审片与交付](review-and-deliver.md)检查后，把确认可交付的 MP4 放到 `output/`。保留已发布文件，返修时另开版本。

### 简单动画备用路径

原版渲染依赖无法准备时，可以在当前环境用 Python/Pillow 绘制基础画面。参考[备用清单](../examples/film.json)和[逐帧场景](../examples/scene.py)。运行 `python3 "$SKILL/scripts/check_runtime.py"`，再调用 `python3 "$SKILL/scripts/render.py" drafts/film.json drafts/sample-v1.mp4`。此方式需要系统中文字体和 FFmpeg。遇到要求复用旧浏览器场景或声音的任务时，先说明当前缺少的依赖与实际能交付的范围。
