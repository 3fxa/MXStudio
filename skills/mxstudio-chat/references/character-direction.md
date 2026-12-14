# 曦曦的动作、站位与时间轴

PR 37 的大头库提供 12 个透明表情，保留原图外观和提示符号。场景通过注入的 `headLibrary` 取得组件。角色动作与课程图解在同一画布、同一全片时钟上运行。角色可以在样片中审核，也可以按用户要求关闭。

| 调用 | 适用台词与动作 |
| --- | --- |
| `explain` | 出现具体对象或关键关系时沿弧线靠近目标框，到位后轻点头讲解。 |
| `memory` | 一到三个回顾要点出现时靠近、两次点头、收势鼓励。 |
| `inspiration` | 思路转折处歪头思考，亮出灯泡表情时轻跃。 |
| `emphasis` | 定义或关键区别处短促前倾，重点到位后停留供阅读。 |
| `warning` | 已出现错误案例或例外时停住、后撤，停在错误对象旁。 |
| `greeting` | `opening` 俏皮入场，`farewell` 用笑容、歪头和离场回应告别台词。 |

## 角色的尺寸与段落职责

- 开场和结尾可让角色可见高度占画面约 28%–36%，中间 recap 可从 14%–18% 起试排。比例按不透明轮廓计算。组件的 `size` 设置核心头部宽度，提示符号另占空间，按实际绘制边界检查。
- 先摆好主体和字幕，首尾角色可放中上或侧面，为主图解保留展开空间。拥挤时先调整角色站位、出现时机和路线。用目标展开、字幕最长和表情尺寸最大的时间点检查；留意运动途中与字幕、公式和要点标签的交叉。
- 首尾角色要与 recap 明显区分。原大头可表达表情、连续位移、轻转与告别。带手臂或教鞭的全身动作需使用用户提供、具备相应部位的素材。
- 用户替换外观时先校准核心头部、脚底或配件锚点，清理旧头轮廓。全身姿态要有预备、执行、收势和重心转移，检查耳朵、尾巴和道具边缘。新的复杂动作先在对应短段中实际演示。

## 在 v2 场景中叠加动作

在 `createScene` 中创建动作，把真实知识点的矩形和字幕保留区传给组件。下例使用与主画布一致的坐标。每帧先绘课程，再调用 `recap.render(ctx, t)`。字幕由播放器叠加。

```js
const recap = headLibrary.createMotion('memory', {
  viewport: {width, height},
  targetRect: {x: width * .32, y: height * .44, width: width * .36, height: height * .12},
  size: width * .19,
  startTime: 12,
  duration: 6.8,
  placement: 'auto',
  avoidRects: [{x: 0, y: height * .88, width, height: height * .12}]
});
```

默认站位优先从 `above/left/right/below` 选空位。目标移位或缩放后重建动作。`avoidRects` 参与最终站位的评分，移动全程仍需看路径。自定义入场点可传 `origin: {x, y}`。空间不足时调整布局；无须压缩整个主图。可用 `actor.sample(t)` 检查位置、表情和 `bounds`，用 `actor.connector(pose)` 核对指引线两端。默认画连接线，独立叠层需要隐藏时可传 `actor.render(ctx, t, {showConnector: false})`。

在 `cues` 中调整标准局部时轴的运动、到位、强调、确认、结束节点，默认分别为 0.15、2.15、4.4、5.3、6.8 秒，必须递增。`duration` 将整组节点等比缩放；`startTime` 再把它平移到全片时间。使用返回的 `actor.timing` 读取最终秒数。按字幕关键词出现的时刻对齐动作，换速时连同字幕和主体图解一起校准。[原动作定义](../runtime/motion/character/motions.js)和[表情清单](../runtime/motion/character/manifest.json)记录可用动作与图像锚点；安装包里的图像保存在 [xixi 目录](../xixi/)。

## 画面分层与旧工程

把背景、课程主体、角色和字幕分别绘制。主题色、底图路径、缩放方式和不透明度集中配置，针对实际输出检查深浅背景上的字形。字幕、动作和镜头共用一份以秒为单位的时间轴，按当前稿件的阅读节奏安排。

新 v2 场景使用[场景清单和渲染命令](produce-course-video.md)。直接续作旧工程时使用它已实现的配置。例如，随包的 40 秒历史工程从工程内的配置、时间轴读取主题、角色尺寸和段落；其他旧工程若已实现 `window.MX_STUDIO_INPUT`，可复用其 `theme/background/character/timing` 及 `anchors/captions/characterCues`。调整字幕时同步核对角色动作、停顿和相应对象落位时间。
