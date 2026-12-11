# 输入、交付与画面交接

## 工作台输入

Agent 直接从当前任务的已确认稿件附件读取内容，把请求和输出放本任务 workspace。prepare 从文件读取，不要求用户在第二个界面重新粘贴。它不会读取浏览器令牌、改变任务审批、自动开始下一阶段或批准稿件。

普通口播 TXT/Markdown（无公式代码等制作备注）可用：

```sh
python scripts/voice_sync.py prepare --source "/path/to/confirmed-script.md" --script-id episode --revision 1 --confirmed --narrator serena --character vivian --out "/path/to/workspace/voice-request.json"
```

`--confirmed` 记录既有确认，不能代替用户批准。标题段不朗读；空行区分语义块，默认旁白，`曦曦：`／`旁白：` 前缀可分配角色。文字与段内标点保留，段内换行规范为空格；不擅自扩写台词。包含公式、代码或画面指令时，Agent 从确认稿明确提取可朗读内容为 JSON，不让程序猜哪些该读。

结构化请求字段：

- schema_version=1、script_id、revision、confirmed=true。
- lines：每项含 line_id、speaker、display_text、spoken_text，可选 language=Chinese、lang_code=zh。
- voices：speaker 到声音 ID 的映射；narrator 和 xixi 独立。
- script_sha256：scripts/timing.py 的 digest(lines)，绑定全部台词与读法映射；改 lines 后须重新确认版本并重算。
- cues：cue_id、line_id、match（匹配实际朗读文本）、edge=start/end。关键词出现多次时需 occurrence（从 1 起）；未指明则拒绝猜测。

line_id 稳定标识语义块。prepare 用内容哈希和同文本出现次序生成 ID，前面插入无关段落不会改变其他段落 ID。JSON 输入已经符合协议时，prepare 仅核对并复制。

display_text 与 spoken_text 不同时，提供 caption_spans，逐项包含 text、spoken_match、可选 occurrence。所有 text 按序拼接必须等于 display_text；每条字幕不超过 max_chars。比如字幕的 BOS 念为「句首符」时，显式映射，不把字幕偷偷改掉。关键词按语音文字定位，最终画面符号仍由图解模块决定。

## 随包声音与追加自定义声音

清禾 qinghe 与四个内置声音在同一个 catalog.json 列表。qinghe 的 kind=clone，profile() 只读加载 assets/qinghe/reference.flac 并验证哈希。合成时 FFmpeg 在任务临时目录还原 WAV，脚本核对原始 WAV 的 SHA-256 后交给 Base 模型；其他四种 kind=preset 使用 CustomVoice。无需把清禾样本复制到个人声音目录。用户已授权该课程片段随仓库分发，后续个人上传样本仍仅保存在用户目录。

工作台的确认稿与 Motion 接口见 [workbench.md](workbench.md)。

## 追加自定义声音

```sh
python scripts/voice_sync.py register --voice-id my-narrator-v1 --name "我的旁白" --audio "/path/to/reference.wav"
python scripts/voice_sync.py register --voice-id my-character-v1 --name "我的角色声" --audio "/path/to/another.wav"
```

支持更多 ID，不固定为两格。样本 WAV/MP3/M4A 由 FFmpeg 解码，统一为 PCM16/48kHz/单声道。脚本限制 50 MB、3–120 秒，并检查明显静音和削波；这是项目输入约束，不是模型保证。使用清晰单人样本；底噪、多人和相似度仍靠试听核对。

可用 `--transcript /path/to/reference.txt` 提供参考文字。未提供时自动调用已经准备好的 ASR。依赖或模型缺失时，样本保留为 needs_transcription；完成环境准备后生成流程会继续自动转写，不需要重新上传。自动转写状态标 automatic_needs_review，先试听再定声音。自定义 ID 不覆盖旧 ID 或内置预设；修改样本注册新版本。

## 生成与重做

```sh
python scripts/voice_sync.py render --input "/path/to/voice-request.json" --out "/path/to/workspace/voice-v1"
```

默认自动选择 MLX 或 PyTorch，执行最终片段强制对齐并交付 WAV/MP3/SRT。--python 指定 TTS 环境，--align-python 指定转写／对齐环境。以 --backend mlx/torch 显式固定引擎。模型需要提前 download 或 import-model；推理不自动下载，不会静默上传服务。

短试听：从真实任务选取一个完整短段，保留原 line_id、speaker 和文本，准备新的已确认试听请求，再调用 render；可以明确 --audio-only 只交音频。音色确认后再生成全文。此轮没有自带课程模板或预制演示音频。

`--rate` 默认 1，0.5–2 范围是用户明确指定的 FFmpeg atempo 保音高后处理，不是所有引擎都原生支持的语速能力。它在对齐之前执行。--pause 控制语义块之间的静音，默认 0.2 秒；不向单块尾部偷偷补统一长度来凑画面。

局部重做：准备新修订请求，使用新输出目录，并加 `--reuse /path/to/voice-v1`。仅当文字、声音参考、模型 revision、运行环境、引擎、语言及 rate 匹配且音频哈希相同时复用音频；随后对最终片段重新对齐，重算后续时间。只改字幕显示和读法映射也必须形成新的稿件版本。

--audio-only 的结果是 needs_alignment，不生成猜测 SRT 或可用动作时间。后续可对已有版本运行：

```sh
python scripts/voice_sync.py align --bundle "/path/to/voice-v1" --out "/path/to/voice-v2"
```

也可传 --timestamps 导入其他工具产出的可靠对齐：schema_version=1、method 为真实工具名、lines 中每项有 line_id、audio_sha256、words；words 逐项为 text/start/end，秒数相对于对应分段音频。必须绑定当前分段文件哈希，不接受旧音频时间。可借此接入外部录音和对齐工具，输入段必须为最终统一规格。

## 交付协议

最终目录包含：

- voice.wav、voice.mp3（--no-mp3 可关闭 MP3），segments/ 分段音频。
- script.json：本次确认稿快照。
- segments.json：片段实际时长、全局起止时间、文件哈希、复用标识。
- alignment.json：全局词／字时间、方法与审核状态。
- captions.json、captions.srt：依据真实词句边界合并字幕，不按字数估秒数。
- cue-events.json：事件 ID、源台词和真实关键字时刻。
- manifest.json：稿件、音频、声音与模型版本；输出一律先标 aligned_needs_review，实际试听和用户确认另记。

字幕和语义事件共享主 WAV 的 audio_sha256。画面子 Skill 读取 cue-events 的时间，安排预备、移动、落定和停留；角色动作子 Skill 读取相同时间锚点。用适配层转换为 MX_STUDIO_INPUT 的 captions/anchors/characterCues，不维护第二套独立估计秒数。当前 Skill 交付数据，不会自动重写任意画面工程。

遇到录音内容错误、对齐缺词、重叠时间、字幕过长、读法映射不全或关键词歧义，返回具体错误，不标为已对齐。强制对齐算法不能证明声音真的读对内容；模型输出仍需试听。失败工作目录保留以排查，不自动无限重试；旧成功输出不覆盖。工作台 Agent 可取消进程；图形界面的取消／进度按钮尚需接入。


## 使用已有本地 ASR 核对内容

`check-audio --bundle <版本包> --model-path <已有MLX-ASR快照> --python <MLX环境Python> --out <新报告JSON>` 可以在不下载模型的情况下，对比各片段的自动识别文本与已知原稿。它不返回词级时间，不是强制对齐；同音字和专业术语差异需试听核对，不自动把文本相似度当成发音质量。

Markdown 输入按行识别 ATX 标题（`#` 至 `######` 后接空白或行尾）；标题后的正文即使没有空行也会保留。标题作为分段边界，后续旁白或角色标签独立解析；正文中的 `#` 不按标题删除。
