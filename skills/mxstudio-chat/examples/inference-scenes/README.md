# 推理课程的六镜 SVG 工程

这是 PR 37 随附的 72 秒无声工程。每个题目有六个 12 秒镜头，默认演示 KV Cache。可在任务副本中选择题目、排版与色板，抽取一段作为制作参考。[场景与中文台词](core.js)

| `topic` | 六镜讲解的内容 |
| --- | --- |
| 0 | 已算出的 Key 和 Value 如何保留、读取和追加，最后说明显存代价 |
| 1 | 从输入到首个 token，再到逐步生成，分别解释首字等待和逐字速度 |
| 2 | 长短请求如何占用和释放位置，连续批处理怎样让新请求加入 |

在任务根目录复制工程并使用 Chat 版渲染器。`$SKILL` 指向 mxstudio-chat 安装目录。

```sh
mkdir -p drafts
cp -R "$SKILL/examples/inference-scenes" drafts/inference-scenes
node "$SKILL/scripts/render-motion.mjs" project drafts/inference-scenes drafts/shot-01-v1.png --frame 6
node "$SKILL/scripts/render-motion.mjs" project drafts/inference-scenes drafts/shot-03-v1.png --frame 30
node "$SKILL/scripts/render-motion.mjs" project drafts/inference-scenes drafts/shot-06-v1.png --frame 66
```

改编时先确认本期口播，再按新内容和时间轴选择三个不同镜头出图。将三张图交给用户，收到确认后再导出动态样片。

```sh
node "$SKILL/scripts/render-motion.mjs" project drafts/inference-scenes drafts/cache-sample-v1.mp4 --start 24 --duration 12
```

在副本的 [runtime-settings.js](runtime-settings.js) 设置选项，例如 `window.XixiRuntime = { topic: 1, style: "paper", aspect: "square" };`。三种配色为 `technical`、`paper`、`editorial`，三种画幅为 `portrait`（1080×1920）、`square`（1080×1080）、`landscape`（1920×1080）。更换画幅时同步设置 [editor.json](editor.json) 的 `size`。样片确认后，导出全片时省略 `--start` 和 `--duration`。按[审片与交付](../../references/review-and-deliver.md)检查生成的 MP4，再将对应版本发布到 `output/`。

为新课制作时，在当前工程中改写对象、台词、动作与时长，或从[视频制作指引](../../references/produce-course-video.md)进入带字幕时间轴的 v2 工程。三张原版[静态风格样图](../../references/style-directions.md)可用于和用户讨论视觉方向。
