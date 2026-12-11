# 动画、字幕与成片

从已确认的口播和分镜出发。新稿先做有代表性的 20–30 秒样片，较短任务按实际台词截取。用准备交付的画幅、字体与音轨制作样片。用户在对话确认后，在同一个场景工程里扩展完整视频。用户已经确认过短段或明确授权直接出整片时沿用相应决定。

## 分镜与画面

- 以实际口播时间为准。每镜列出对象从哪里来、怎样改变、何时落位以及下一镜承接什么。让连续镜头共享对象、位置或观看焦点。
- 用状态变化解释机制。讲到运算时，按发生次序让画面里的输入、中间量、结果和必要公式可对照。比较按同一尺度，示意数值标明用途。让证据、图中标签与口播一致。
- 主体动效安排预备、运动和落定。需要看懂结果时留出阅读时间，动作落点跟随实际台词重音。以帧率、持续时间及播放顺序可重现的方式实现运动。
- 可在同一镜混用 HTML/CSS 排版、SVG 连线和 Canvas 动画。顶部装饰标题、编号和无关说明留在分镜中。画面底部预留约 12% 给字幕，以实际输出尺寸检查字形、行数和遮挡。
- 使用随原引擎提供的曦曦动作时，让角色在讲到重点时服务图解。为出入路线和角色表情留出构图空间。画幅按用户确认决定。没有指定时可从 1080×1440、24 fps 的 3:4 画布开始。

## 原版场景清单

以任务根目录为基准保存清单、场景和素材。使用 PR 37 的 `mx-studio` v2 清单。以下路径对应任务内的 `drafts/v1/`。`scene`、`assets` 和可选 `audio` 都相对于任务根目录。已打包的字体和角色库由渲染器提供。额外资源预先放到任务目录，并逐项写入 `assets`。用 ASCII 相对路径与正斜线。给已有音轨时，`audio` 指向 PCM WAV。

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

每镜的 `seconds × fps` 应为整数，字幕条形如 `[起始秒, 结束秒, 字幕]`，时间以本镜为基准，按顺序写且互不重叠。没有字幕时填 `[]`。保存音频原始句段时间和镜头起始时间，两者都以同一份稿件和声音为基准。

场景 JS 导出 `createScene({canvas, ctx, width, height, duration, plan, headLibrary})`，返回带 `render(t)` 的对象。渲染器传入全片绝对时间 `t`，同一时刻应在任意调用顺序下得到相同画面。用时间函数推进画面，并在 `createScene` 返回前读好素材。浏览器可用 `new URL('./本地素材.png', import.meta.url)` 解析依赖。字幕由原版播放器用思源黑体叠加，场景使用字体名 `Xixi`。

角色使用 `headLibrary.createMotion('explain', {...})`，可指定 `viewport: {width, height}`、`targetRect: {x, y, width, height}`、`size`、`startTime`、`duration`、`placement` 和字幕区域的 `avoidRects`。每帧在主画面之后调用返回对象的 `render(ctx, t)`。可用动作还包括 `memory`、`inspiration`、`emphasis`、`warning` 和 `greeting`，其中开场与告别使用 `variant: 'opening'` 或 `'farewell'`。

## 在容器后台渲染

从任务根目录运行。原版后端需要 Node.js 22+、可用的 Chromium 和系统库，以及含 libx264、AAC 的 FFmpeg 和 ffprobe。先用容器现成工具。缺少 Node 依赖且当前 run 允许联网时，用 `npm ci --ignore-scripts --prefix "$SKILL/runtime/motion"` 安装锁定的 Playwright 与字体。如果 Skill 目录只读，先把完整 Skill 复制到当前 run 的可写位置并在本 shell 更新 `$SKILL`。容器已有浏览器时可用 `CHROME_PATH` 指定可执行文件。需要下载 Chromium 时，把 `PLAYWRIGHT_BROWSERS_PATH` 指向当前 run 可写且会复用的目录，然后运行 `"$SKILL/runtime/motion/node_modules/.bin/playwright" install --only-shell chromium`。FFmpeg 和 ffprobe 可由 `MXSTUDIO_FFMPEG`、`MXSTUDIO_FFPROBE` 指定。

```sh
node "$SKILL/scripts/render-motion.mjs" check
node "$SKILL/scripts/render-motion.mjs" plan portrait_3_4 drafts/v1/manifest.json drafts/sample-v1.mp4 --shot 1
node "$SKILL/scripts/render-motion.mjs" plan portrait_3_4 drafts/v2/manifest.json drafts/video-v1.mp4 --cover drafts/cover-v1.png
```

画幅标识可为 `portrait_3_4`、`portrait`（9:16）、`landscape`、`square`，应和清单宽高对应。样片可用 `--shot N` 导出第 N 镜，编号从 1 开始。剪裁时保留全片场景时钟，并截取对应的 WAV 和字幕。多镜样片也可使用专用清单，保持原工程、素材和口播对应关系。整片省略 `--shot`。显式指定 `--cover` 才生成封面。

已有可执行的旧浏览器工程时，优先复用其中的本地场景、字体、字幕和音轨。从任务根目录运行 `project` 模式。工程目录包含 `index.html`，准备好后暴露 `window.READY`、`window.DUR` 和 `window.render(t)`。有 `editor.json` 时读取其尺寸与帧率。音轨默认沿用工程内的 `audio/final.wav`，也可通过 `--audio` 指定对应 WAV。指定片段区间时使用秒数。

```sh
node "$SKILL/scripts/render-motion.mjs" project drafts/approved-project drafts/sample-v1.mp4 --start 0 --duration 20
```

按[审片与交付](review-and-deliver.md)检查后，把确认可交付的 MP4 放到 `output/`。保留已发布文件，返修时另开版本。

### 简单动画备用路径

原版渲染依赖无法准备时，可以在当前环境用 Python/Pillow 绘制基础画面。参考[备用清单](../examples/film.json)和[逐帧场景](../examples/scene.py)。运行 `python3 "$SKILL/scripts/check_runtime.py"`，再调用 `python3 "$SKILL/scripts/render.py" drafts/film.json drafts/sample-v1.mp4`。此方式需要可用的中文字体和 FFmpeg。遇到要求复用旧浏览器场景或声音的任务时，先说明当前缺少的依赖与实际能交付的范围。
