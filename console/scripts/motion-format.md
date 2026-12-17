# MX Studio 连续场景工程 v2

第6步使用 `animate-explainer-scenes` 设计三个动态关键镜头，确认后第7步扩展为完整视频。两步在同一场景工程中使用 `animate-character` 大头库。工作台把镜头和制作进度送入预览组件，并在整片确认后导出。旧任务的代表短段、关键帧和已发布快照可以继续审阅、导出和分叉。

## 关键镜头与成片

采用 `mx-studio-key-shots` 工作流且需要预览时，从完整分镜中选取能代表全片的三个不同镜头，例如开场、核心原理与复杂关系。每种画幅只交一份清单，`shots` 中恰好三项，名称各异。使用同一套视觉语言，按预览顺序拼接时间轴。工作台逐镜独立发布可播放版本，同时提供连续预览。下文单镜示例只说明清单格式。

制作时允许为画面节奏、技术解释和衔接调整口播。修改时提交完整的 `motion/<run_id>/narration.md`，后续配音、字幕和动作以该版本为准。保留原始稿件，勿改写输入快照。选择生成配音时，关键镜头须从当前完整稿中摘出三段原文，按镜头顺序用空行分隔，保存并提交 `motion/<run_id>/excerpt.md`，绑定这三段的实际音轨。成片重新绑定全稿音轨。无声任务两步均不提交音轨。

成片沿用已确认的关键镜头工程，按完整口播还原全片时间轴，镜头数量不受三镜限制。工作台核验帧时长、字幕时段、配音版本和渲染可重复性，记录按画幅区分的检查结果与提示。关键镜头抽样画面完全重复时须修改再提交。成片每镜保留经验证的中点帧用于审片，抽样不能替代整片观看和试听。

## 提交文件

每种画幅提交 `motion/<run_id>/<format>.json`，以及它引用的场景代码、资源和实际音轨。接续草稿时可直接复用 motion 目录内已有的 `<format>.json` 路径，不为更换run_id重写工程；提交只列一份该画幅最终清单，版本由本轮冻结快照和哈希绑定。`format` 可为 `portrait_3_4`（默认3:4）、`portrait`（9:16）、`landscape`（16:9）、`square`。尊重任务已选的画幅，不擅自改变旧任务规格。

```json
{
  "schema_version": 2,
  "engine": "mx-studio",
  "width": 720,
  "height": 960,
  "fps": 24,
  "scene": "motion/current/scene.js",
  "assets": [],
  "shots": [
    {"name": "对象进入并转换", "seconds": 4, "captions": [[0, 2, "对象沿同一个过程变化。"], [2, 4, "镜头边界不会重置时间。"]]}
  ]
}
```

`current` 仅为示例，实际用本轮 run_id。每镜秒数乘 fps 须为整数，总时长不超过 1200 秒。字幕采用镜内局部时间，按顺序排列，时段不重叠。画面底部预留 12% 给字幕。工作台统一使用内置思源黑体，在预览与导出中按中文标点规则自动换行。制作时仍应按实际语音拆分长句，让每条字幕尽量控制在两行以内。场景通过 `Xixi` 使用内置思源黑体，字幕由工作台叠加。无字幕镜头可用空数组。

在本轮任务工作目录内保存清单、场景和资源，并在阶段结果 JSON 的 `artifacts` 中列出所有附件的相对路径。用 Skill 安装目录中的 `node scripts/host.mjs submit <task_id> <run_id> <result.json>` 提交，工作台会冻结文件、校验并渲染。每种画幅只能列一份最终清单；配音绑定后提交绑定后的清单。`assets` 列出所有额外JS模块、图片、JSON等依赖（不含内置字体和曦曦库），依赖与 scene、audio 均须同时出现在 artifacts。使用 ASCII 相对路径和正斜线；所有资源打包进冻结版本，不加载外部网络素材，不依赖工作目录里的未提交文件。

## 场景接口

`scene.js` 是浏览器 ES 模块，导出 `createScene`，返回可异步的 `render(t)`。工作台传入已就绪的画布、尺寸、完整时长、清单和新版 `headLibrary`：

```js
export function createScene({ctx, width, height, duration, headLibrary}) {
  const ease = x => { x = Math.max(0, Math.min(1, x)); return x*x*(3-2*x); };
  const hello = headLibrary.createMotion('greeting', {
    viewport: {width, height}, targetRect: {x:width*.25, y:height*.45, width:width*.5, height:80},
    size:width*.2, startTime:0, duration:Math.min(3, duration), placement:'above',
    avoidRects:[{x:0,y:height*.88,width,height:height*.12}]
  });
  return { render(t) {
    ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle = '#faf9ff'; ctx.fillRect(0,0,width,height);
    ctx.fillStyle = '#8054c5';
    ctx.beginPath(); ctx.arc(width*(.2+.5*ease(t/3)), height*.5, width*.05, 0, Math.PI*2); ctx.fill();
    hello.render(ctx, t);
  }};
}
```

示例只说明接口，不作为正式镜头模板。根据当前口播独立设计对象进入、关系展开、状态变换与焦点转移；沿用已确认对象，不在每镜换成另一张静态幻灯片。画面样式以已确认的样片为准，角色应服务讲解并避开主体、文字和字幕。

`t` 始终是全片绝对秒数，包括单镜预览。任意顺序调用同一个t必须得到同一画面，不使用 requestAnimationFrame、Date.now、未固定的随机数或累加状态驱动动画。可以使用Canvas、SVG或DOM；资源必须在 createScene 返回前加载完成。额外资源可用 `new URL('./asset.png', import.meta.url)`，依赖保持相对目录关系。

内置大头库接口和动作说明见 [角色动效库](../../skills/animate-character/README.md)。无需复制旧 actor.js，也无需探查/安装字体、浏览器、渲染器。工作台把自编文件放到工程 `assets/content/`，自身生成 index.html、editor.json 与播放器；自编模块不会在 Node 里执行，也不能访问编辑器的令牌/API。

## 配音、预览与历史

配音从 `voice-input/<run_id>/context.json` 读取任务绑定的口播版本。先依据真实音轨调整镜头，再用 `workbench.py bind-motion` 输出最终清单。`audio` 指向任务内的 WAV。`voice_sync` 记录稿件产物 ID、版本、原稿与音频哈希、对齐粒度和事件，渲染前核对绑定。历史清单可继续按确认的候选 ID 验证。候选说明应标明临时字幕时间。[voice-sync 工作台接口](../../skills/sync-narration-audio/references/workbench.md)

工作台冻结提交文件，逐镜做确定性渲染校验、发布预览，再组装全片。审片使用本次任务选定的工程快照。视频导出使用同一快照和音轨，交付 MP4 和包含源码、素材及成片口播稿的工程压缩包。视频完成后继续准备发布材料时，工作台验证并复用已导出的 MP4，从同一预览工程生成封面。

播放条可选 1×、1.2×、1.5× 或 2×。工作台按任务保存所选倍速，在整片审阅通过时将倍速写入确认记录。导出时画面、字幕和音轨采用同一倍速，音轨保留音高。预览时间线按原稿时间定位，方便按镜头和时间点反馈。

旧版9镜头成片及任务历史保留。若从旧任务第7步分叉重新制作，须重建为本格式；从已确认的旧第8/9步继续导出仍可读取原来的自包含快照，不会修改历史成片。
