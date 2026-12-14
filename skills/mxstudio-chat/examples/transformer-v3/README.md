# Transformer 自注意力 · 40 秒原版预演

本工程取自主仓库 `03ec4df`，也是 PR 37 在 Transformer 文字分镜末尾指向的历史版本。它用同一组词走过投影、匹配、缩放、Softmax 和加权汇总，最后由曦曦回顾。原片为 1080×1440、30 fps、无声，有简体中文字幕。原画使用系统中文字体；运行环境已提供简体中文字体。

从任务根目录复制一份可修改的工程，`$SKILL` 为已安装的 mxstudio-chat 绝对路径。

```sh
mkdir -p drafts
cp -R "$SKILL/examples/transformer-v3" drafts/transformer-v3
node "$SKILL/scripts/render-motion.mjs" project drafts/transformer-v3 drafts/shot-01-v1.png --frame 6
node "$SKILL/scripts/render-motion.mjs" project drafts/transformer-v3 drafts/shot-04-v1.png --frame 20
node "$SKILL/scripts/render-motion.mjs" project drafts/transformer-v3 drafts/shot-07-v1.png --frame 33
```

上面三张图分别取自开场、匹配和回顾。改编时先确认本期口播，再按本期时间轴选点出图。向用户展示三张图，等整组确认后再制作样片。

```sh
node "$SKILL/scripts/render-motion.mjs" project drafts/transformer-v3 drafts/attention-sample-v1.mp4 --start 8 --duration 21
```

给用户看过样片并收到确认后，再导出整片。

```sh
node "$SKILL/scripts/render-motion.mjs" project drafts/transformer-v3 drafts/attention-full-v1.mp4
```

按[审片与交付](../../references/review-and-deliver.md)打开抽帧，再把审核过的版本发布到任务的 `output/`。

- [原版分镜](storyboard.md)给出八段的讲解目的、对象承接和可核算的注意力权重。[场景源码](scene.js)实现连续运动和公式。[角色动作](actor.js)使用随包的三张原始角色图。
- [临时时间轴](timing.js)驱动画面与底部字幕。[口播初稿](sample-script.json)保留历史稿及估计时间。改编时按确认稿安排字幕和动作，默认导出无声版。[字幕时间轴](../../references/timeline-and-reuse.md)
- 原动画把四列权重取整示意为 `[0.4, 0.3, 0.2, 0.1]`。文字分镜末尾另外提供了用于验算的 `[0.125, 0.500, 0.250, 0.125]`。改编成正式例题时选定一组数据，从同一组分数计算权重、条长和加权输出。
- [画面配置](config.json)可改配色和底图。[镜头索引](timeline.js)可查镜头边界。Chat 版将依赖路径收在同一目录，补了导出尺寸与帧率。改动留在任务副本，便于与原样片对照。
