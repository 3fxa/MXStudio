# MXStudio 分镜输入

Codex 在第 7 步按确认稿和关键帧为每种画幅创作真实分镜。写入 workspace/motion/portrait.json、landscape.json 或 square.json。使用已确认的分辨率和帧率。以下只说明结构。每个镜头按实际课程内容绘制，使用所选主题的文字、颜色、图解和运动元素。

```json
{"width":360,"height":640,"fps":12,"shots":[{"name":"第一镜","seconds":3,"layers":[{"svg":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"360\" height=\"640\" viewBox=\"0 0 360 640\"><circle cx=\"50\" cy=\"120\" r=\"20\" fill=\"#1753c4\"/></svg>","from":[0,0,1,1],"to":[100,0,1,1]}]}]}
```

图层按从底到顶的顺序合成。每个 SVG 都包含 xmlns、宽高和 viewBox，独立可读。使用本机字体、矢量路径与内嵌图片。SVG 按图片加载，脚本不会执行。用透明图层拆出主体、箭头、文字等可独立运动的元素；from 和 to 表示镜头起止的 [横移像素,纵移像素,缩放,透明度]，中间按绝对时间缓动。画面变化较复杂时拆分连续镜头。每镜秒数乘以 fps 应为整数。多个画幅分别布局。声音按已确认方案制作，有口播或混音时在 JSON 顶层添加 audio（工作目录相对 WAV 路径），时长应与全片对齐，静音任务省略此字段。已确认本机 TTS 时，可用已安装的系统中文语音合成已确认稿件，再用 ffmpeg 转成 WAV。先实测语音时长，再安排镜头；缺少所需音轨或语音时返回 blocked，并告知缺少的输入。

工作台读取 JSON 后通过固定版本 Motion Showreel 做逐镜校验并开放预览，再由第 8 步从通过确认的不可变版本制作审片窗口。第 9 步按各自的确认版本和音轨导出。Codex 无需打开浏览器、监听端口或自行调用导出。第 6 步静态分镜图可使用本机 Pillow 等工具生成，显式加载可显示中文的本机字体。

## 每镜角色与字幕

可在镜头添加 `character: {"variant":"explain","position":[0.75,0.85],"height":0.24}`。`position` 是角色停留位置的归一化脚底坐标，`height` 是角色可见高度占画面高度的比例。动作可选 `explain`、`remember`、`inspire`、`emphasize` 和 `warn`。工作台将这段动作的进场、停留、离场映射到镜头时长。先预览实际位移、角色与图解的遮挡，再确认构图。动作和原图由 [曦曦动作 Skill](../../.agents/skills/xixi-motion/SKILL.md) 提供。

可在镜头添加 `captions: [[0.25, 2.75, "缓存命中时直接读取数据。"]]`。字幕时间从该镜开始计算，区间左闭右开，按顺序排列且互不重叠。工作台将字幕烧入预览、封面和 MP4；按语义拆行，给底部字幕留空间。[配音匹配 Skill](../../.agents/skills/voice-sync/SKILL.md) 说明如何按实际录音校准字幕与动作锚点。无录音时可使用临时时间轴，并在候选中注明。

## 本地配音 Skill

配音任务从 `voice-input/<run_id>/context.json` 读取第4步确认稿，按 [voice-sync 工作台接口](../../production/voice-sync/references/workbench.md) 生成音轨并对齐。先依据真实时长与事件调整分镜，再调用 `workbench.py bind-motion` 生成最终 JSON：audio 为工作目录内 WAV，captions 为每镜局部时间。voice_sync 元数据记录原稿、音频哈希、对齐方法、粒度和事件，供 Agent 核对。适配器不自动修改镜头长度；缺少模型或实际时间戳时明确阻塞。未要求配音的任务保留原流程。
