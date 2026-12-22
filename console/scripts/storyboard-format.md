# MXStudio 结构化分镜

在任务工作目录写 `storyboard.json`，列入候选的 artifacts。工作台收集其引用的模块和配音包，生成每个画幅的 mx-studio v2 工程。配音目录只需填入 `voice_bundle`，附件无需逐个列出。不要同时提交手绘清单。特殊工程可改用 [完整场景接口](motion-format.md)。默认沿用暖白、深紫与琥珀黄图解，曦曦在开场、难点或总结按需出现。保留跨镜对象，借动作解释知识。示意数值标明为示意，不能暗示实测。

## 关键镜头和整片

`voice-input/<run_id>/cues.json` 按完整底稿拆拍，数组 id 从 1 起。为成片改稿时在 `motion/<run_id>/narration.md` 保存并提交修订全文，按脚本 `storyboard-cues.mjs` 的 narrationCues 重新编号。整片使用本轮成片稿，原稿仍保存。全片规划写在 `motion/<run_id>/storyboard.md`，包含所有段落的口播锚点、镜头动作和衔接，同时提交。

第 6 步只提交三个不同的动态镜头，按原稿顺序，范围可不连续。每个 id 仅用英文、数字、下划线或短横线，from、through 是首尾拍号（含）。每个镜头有单独的可播放预览。以下是假定有十拍的例子，请按实际口播修改。

```json
{"schema_version":1,"shots":[
  {"id":"intro","from":1,"through":2,"kind":"choice","items":["放学后想去","操场","图书馆"],"actor":"opening"},
  {"id":"clue","from":3,"through":4,"kind":"choice","items":["放学后想去","操场","图书馆"],"focus":3,"cue":"更有可能","actor":"inspiration"},
  {"id":"append","from":7,"through":8,"kind":"sequence","items":["放学后","我想去","图书馆"]}
]}
```

第 7 步从第 1 拍覆盖到最后一拍，不重叠、不遗漏，引用已确认的三个 id 各一次。只有整片任务时直接编写全部镜头。改稿后可以随引用重设 from、through，根据原动作的 cue 检查新稿。若明确要求重画已确认的某镜，用 `{"replace":"原id","from":...,"through":...,"kind":...,"items":[...]}` 指定替代设计，修改的模块换新文件名。只调整中间某镜时保留其余镜头。示例续上。

```json
{"schema_version":1,"shots":[
  {"sample":"intro"},{"sample":"clue"},
  {"id":"prob","from":5,"through":6,"kind":"flow","items":["前文","模型预测","候选概率"]},
  {"sample":"append"},
  {"id":"again","from":9,"through":10,"kind":"sequence","items":["放学后","我想去","图书馆","借","书"],"add":2}
]}
```

仅在用户要求时用顶层 theme 覆盖颜色，可设 paper、ink、plum、purple、lilac、gold、deepGold、white，使用 #RRGGBB。关键镜头确认后沿用配色。

## 局部返修

台词与拍号范围不变时，在工作目录写 `changes.json`，只列需要替换的完整镜头设计。例子中只有 `clue` 更改。有声任务须另填顶层 `voice_bundle` 指向本轮重新绑定的录音。

```json
{"shots":{"clue":{"kind":"choice","items":["放学后想去","操场","图书馆"],"focus":3,"cue":"更有可能"}}}
```

运行 `node <MXStudio>/console/scripts/check-storyboard.mjs --patch changes.json`，将标准输出保存为 `storyboard.json`。工具从反馈指向的冻结版本读取分镜，自动返修时读取上轮提交。未列出的镜头、顺序、拍号、时长和配色都保留。新模块使用新文件名。仍须运行不带参数的完整检查，提交新版分镜和对应素材。改动台词或镜头范围时请直接更新完整分镜。

## 选择动作

| kind | items 顺序 | 其他字段 |
| --- | --- | --- |
| flow | 起点、具体操作、结果 | 用可观察的结果 |
| choice | 同一题干、选项甲、选项乙 | 两条并列分支。展示选中或倾向时填 `focus: 2` 或 `3`，并列时省略 |
| exchange | 发起方、接收方、请求、返回内容 | 双向传递 |
| compare | 条件甲、结果甲、条件乙、结果乙 | 两个条件采用同一口径 |
| sequence | 2–7 块，含已有内容和新块 | `add` 表示本轮新增的尾部块数，1–3，默认 1，至少留一块已知输入。所有块拼接后须为完整例句，动作说明放在 note 里 |
| split | 2–7 个组成部分 | `focus` 从 1 开始，放大一个块 |
| mask | 2–6 个词 | `focus` 从 1 开始，展示含对角线的因果遮罩 |
| weighted | 2–4 个名称 | `values` 和 `weights` 为等长数值数组，权重非负且和为 1。用有依据的标量示例 |
| custom | 1–12 个对象名称 | 用 `module` 指向自编绘制函数。内置图解也可叠加模块 |

`items` 里每项用 10 个汉字宽以内的短词，sequence 和 split 每项最多 5、合计最多 15，mask 每项最多 3。可用 `cue` 指定口播里的结果词，`note` 写一句 16 个汉字宽以内的结论。角色动作 `actor` 可取 none、opening、farewell、explain、inspiration、warning、memory、emphasis。含曦曦台词时默认 explain，其他镜头默认 none。

## 关系与镜头衔接

先判断口播表达的关系。例如“喝水还是喝茶”对应两个并列选项。“先烧水，再泡茶”有明确顺序。工作台会核对台词中明确关联的选项、顺序、直接选中的结果和比较条件，发现冲突时指出镜号。遇到含糊的说法、改写或同时涉及多种关系时，请自行复核。也可用 `relation` 显式声明知识点，工作台会检查模板是否匹配。

| relation | alternatives | process | contrast | exchange | append | parts | causal_mask | weighted_sum |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| kind | choice | flow | compare | exchange | sequence | split | mask | weighted |

下面四拍依次提到“放学后我想去”“操场，也可能猜图书馆”“我得去借本书”“图书馆就更有可能了”。让镜头沿用上一镜的题干和选项，听到新线索后再突出其中一个。

```json
{
  "schema_version": 1,
  "shots": [
    {"through":2,"kind":"choice","relation":"alternatives","items":["放学后我想去","操场","图书馆"]},
    {"through":4,"kind":"choice","items":["放学后我想去","操场","图书馆"],"focus":3,"cue":"更有可能","note":"借书时更可能去图书馆"}
  ]
}
```

- 相邻镜头按 `items` 中的同名词块匹配，同名重复时按出现次序配对。匹配的对象从上一镜的实际位置、大小和选中样式移动到新位置，包含画幅和角色造成的布局变化。当 flow 或 choice 的第一项正好是 sequence 或 split 的完整原句时，工作台也会把连写的词块拆开或收拢成一个输入。放大副本、说明、连接线单独退场。换镜完成后样式服从新镜头。
- 对象改名或同名不同义时，两镜都用 `ids` 数组标识。例子中若第二镜把“图书馆”缩写为“馆内”，两镜均填 `"ids":[null,null,"library"]`。数组与 `items` 等长，命名项在镜内唯一，`null` 沿用自动匹配。没有共同对象时，画面从上到下依次切换。需要硬切时，下一镜填 `"cut":true`。

## 画出地点和实物

在 `choice`、`flow`、`compare`、`sequence` 中，工作台按 `items` 的短词匹配插画，如“学校”“校园”“操场”“图书馆”“借书”。上例的 `choice` 题干以“放学后”开头，也会自动画出校园，两个分支分别展示操场和图书馆。续写时，新增块的插画在接回原句的过程中变为原来的文字。

可选的 `illustrations` 数组与 `items` 等长。每项填 `null` 自动匹配，`"none"` 关闭，或指定 `"school"`（学校）、`"playground"`（操场）、`"library"`（图书馆）、`"book"`（书本）。例如把上例第三项改称“馆内”时，保留两镜相同的对象标识，在改名的镜头填 `"illustrations":[null,null,"library"]`，让观众仍能认出同一座图书馆。其他题材可用下面的自编模块画出对象和动作。

叠加自编模块的模板默认保留原布局。要同时启用自动插画，填与 `items` 等长的 `illustrations` 数组，自动匹配的各项填 `null`。请为自编动作和插画各留空间。例如借书线索放在题干上方时用 `"illustrations":["none",null,null]` 保留两处地点插画，关闭上方的校园图。

## 模板与自编绘制混用

整镜自编可写 `{"through":5,"kind":"custom","items":["图书馆"],"module":"custom/book.js"}`。文件 `custom/book.js` 内容如下。它会接住上例中的同名词块。也可以把 `module` 加在内置图解上，在模板上补充绘制线索或装饰，模板已绘制的词块无需再画。

```js
export function draw({item, illustrate, phase, t}) {
  const p = phase(t, 0, 1);
  const x = 120 * (1 - p);
  illustrate('library', x, -80, 230 + 60 * p, p);
  item(0, x, 110, 240, 84, 'active', 40);
}
```

- `draw` 是浏览器内的同步函数，按时间重绘，要支持从任意时刻预览和反向拖动。参数含 `ctx`、`visual`、`previous`、全片秒数 `time`、本镜时长 `seconds`、本镜进度 `u`（0 到 1）及 `t`（到达主落点时为 1，之后会超过 1）。`phase(value, start, end)` 返回平滑的 0 到 1 进度。
- 坐标原点在图解中心。建议在水平 ±310、垂直 ±255 的范围内作画，留出角色和字幕。使用 `ctx.save()` 和 `ctx.restore()` 配对管理画布。不要自行清空整片画布、依赖上一帧或使用随机数。
- `illustrate(name,x,y,width,emphasis=0)` 在中心点 `(x,y)` 按指定宽度等比绘制插画。名称可取 `school`、`playground`、`library`、`book`，强调程度从 0 到 1。
- `item(index,x,y,w,h,style,size,alpha)` 按 **从 0 开始** 的下标登记一个可继承词块。每项每镜调用一次，前景统一绘制。默认样式 `plain`，可用 `input`、`active`、`dark` 或 `label`。默认字号 36，透明度 1。手工装饰可用 `chip(文字,x,y,w,h,style,size)` 和 `text(文字,x,y,字号,颜色,最大宽度)`，两者不参与匹配。
- 在工作目录创建单文件模块，文件名为 `custom/` 下 1–80 个英文字母、数字、下划线或连字符加 `.js`。无需单列引用的 JS 文件。工作台会按引用收集、冻结模块，在 v2 浏览器场景内加载。整片使用 `{"sample":"镜头id"}` 时沿用已确认模块，同名文件以确认版本为准。要新增另一种绘制请换文件名。旧版引擎的短段需要重新制作才能启用新模板和混合绘制。

自编 draw 的 kit 参数提供统一的 kit.theme 和 kit.metrics。可调用 kit.card(x,y,w,h,fill,stroke)、kit.probability(x,y,w,h,value,progress,color)（值与进度为 0–1）、kit.formula(terms,x,y,{active,size,limit})、kit.matrix(rows,x,y,{active:[i,j],cell,progress})、kit.icon、kit.highlight(x,y,w,u)、kit.sparkle(x,y,u)、kit.place(x,y,scale,draw,alpha)、kit.arrow(x1,y1,x2,y2,u,color)、kit.line(points,color,width)。索引从 0 开始。kit.motion 提供 move(a,b,u)、travel(points,u)、split(point,ends,u)、merge(starts,point,u)、copy(a,b,u)、zoom(a,b,u)、focus(u)、stagger(seconds,index)、pulse(seconds)，点为 [x,y]。

## 时间和配音

- 全片最多 60 镜，每镜 1–18 秒。无声时工作台先估时。用户指定总秒数时只填顶层 `duration`，指定逐镜时长时改填每镜 `seconds`。帧率默认 24，顶层 `fps` 可选 12–60 的整数。
- 无声时按语义拆字幕，按帧为每条预留至少 0.85 秒、每秒至多 8 个汉字宽。
- 默认匹配词块原文。主动作优先使用 `cue`，重复时默认取最后一次，`"cueOccurrence":1` 指定第一次。多个动作可填 `"anchors":[null,"猜操场",{"text":"图书馆","occurrence":2}]`，与 `items` 一一对应，`null` 为自动匹配。选项出现、流程中间步骤、对照结果、请求往返、逐块续写和加权项可依次跟随匹配到的词。请保持动作顺序与讲解一致。
- 编译后的 `visual.beats` 与 `visual.reveal` 分别表示每项落点和主落点，均为本镜时长的比例。对应的 `beatSources` 与 `revealSource` 标记依据。可用的词级对齐取命中末词的中点（`token`）。只有句段时间或显示文字与读法不同，按句段估算（`phrase`），无声稿按字幕估算（`estimate`）。未命中的项为 `null`，主落点无匹配时使用默认节奏（`fallback`）。
- 关键镜头或整片已有[对齐配音包](../../skills/sync-narration-audio/references/workbench.md)时，顶层 `voice_bundle` 写任务内包目录，如 `voice-r1`。工作台读取 `voice.wav`、`script.json`、`manifest.json`、`alignment.json`、`captions.json`、`cue-events.json`、`captions.srt`。实际录音时间优先，按真实词句边界切镜。缺少切点时合并相邻镜头或重新对齐。该路径不再单独运行 bind-motion。
- 第 8、9 步仍使用相应的确认快照。动画提交成功只代表工作台收到候选，仍需审看内容和试听实际配音。

有声关键镜头在写好三个拍号范围后，运行 `node <MXStudio>/console/scripts/check-storyboard.mjs --excerpt`。工具会从完整稿或本轮修订稿摘取三段原文，每段之间空一行。将标准输出写入并提交 `motion/<run_id>/excerpt.md`，用 revise --excerpt 绑定。整片阶段改用完整口播。所有音轨必须与本轮绑定稿件匹配。未改稿时可以复用同稿已有配音及时间戳。
