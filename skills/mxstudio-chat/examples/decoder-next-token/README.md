# Decoder-Only 怎样接着写

本例取自 MXStudio 既有课程《为什么主流大模型大多选择 Decoder-Only？》第 4 段的 01:29.750–02:02.500。可以直接复制到新任务，演练从确认短段到扩展成片，也可以替换课程内容、动作和颜色。两镜共享一份可编辑的 Canvas 场景，画幅为 1080×1440、24 fps。[场景代码](scene.js) · [镜头和字幕清单](film.json)

| 片内时间 | 口播锚点 | 画面和审看重点 |
| --- | --- | --- |
| 0–20.50 秒 | “根据前面的内容”“生成一个好字” | “今天 / 天气 / 真”留在原位，信号沿路径进入 Decoder，曦曦指向空格，“好”从候选移到末尾。后续词块接在这次生成结果之后。 |
| 20.50–32.75 秒 | “单位叫作 token”“再根据已有的内容生成下一块” | 保留上一镜的文字，曦曦指回“好”，下划线逐块走过后续内容。画中切块用来解释机制，实际边界由分词器决定。 |

## 从对话导出样片和整片

以下命令用于内置工程自检，或在新片已通过三镜关键帧确认后参考。先按[渲染环境说明](../../runtime/motion/README.md)准备依赖。将本目录中的 `film.json`、`scene.js` 复制到新的任务目录，切换到该目录。以下命令中的 `$SKILL` 指向本 Skill 的绝对路径。

```sh
node "$SKILL/scripts/render-motion.mjs" plan portrait_3_4 film.json sample-v1.mp4 --shot 1
```

把第一镜 MP4 发到当前对话，邀请用户观察“好”何时进入已有文字。需要审看它怎样进入第二镜时，可从同一清单取第 8–28 秒，跨过 20.50 秒的转场。

```sh
node "$SKILL/scripts/render-motion.mjs" plan portrait_3_4 film.json transition-v1.mp4 --start 8 --duration 20
```

收到确认后，沿用同一清单和场景导出两镜。若用户修改了镜头或字幕，给输出另起版本名。

```sh
node "$SKILL/scripts/render-motion.mjs" plan portrait_3_4 film.json full-v1.mp4 --cover cover-v1.png
```

## 字幕与复用

本例默认无声。改编时用确认稿替换字幕，按阅读和观察所需时间调整镜头长度和 `scene.js` 的入场时刻。[字幕时间轴与风格复用](../../references/timeline-and-reuse.md)
