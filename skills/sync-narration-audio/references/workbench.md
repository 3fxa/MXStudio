# MXStudio 口播稿版本与 Motion 接入

工作台的关键镜头与整片配音由当前 Agent 执行。整片只用一个音色，旁白与曦曦默认都使用清禾（`qinghe`）。用户明确指定其他声音时，同一个声音用于全部台词。选择无声模式时跳过配音，保留字幕。

## 1. 读取任务绑定的稿件

工作台启动动画制作时，将任务绑定的 `narration.md` 从不可变口播快照复制到 `voice-input/<run_id>/`。`context.json` 记录 task_id、run_id、revision 和原稿哈希。新任务包含产物 ID 与版本，历史任务可继续按确认的候选 ID 和哈希定位。用户导入的稿件可直接使用。返修时读取新 run_id 中的版本。

可以为镜头节奏、可理解性和衔接修改口播。保持事实和用户意图，改稿时将修订后的**全文**保存为 `motion/<run_id>/narration.md` 并列入附件，保留原始快照。若没有改动，省略此文件。工作台随工程保存本轮修订稿，进入下一步时重新绑定生效版本。

在任务 workspace 中，用本 Skill 内 scripts 目录的绝对路径替换 `<SCRIPT_DIR>`。根据本轮任务选择稿件。

- 三个有声关键镜头从当前成片稿摘取三段原文，按播放顺序用空行分隔，存为 `motion/<run_id>/excerpt.md` 并列入附件。运行第一条命令。
- 制作整片且本轮修改了台词时，运行第二条命令。两条命令都生成 `motion/<run_id>/context.json`，后续 `prepare` 和 `bind-motion` 都要使用这个路径。
- 整片沿用上一步稿件或旧任务没有 `revision_target` 时，直接使用 `voice-input/<run_id>/context.json`。

```sh
python <SCRIPT_DIR>/workbench.py revise --context voice-input/<run_id>/context.json --excerpt
python <SCRIPT_DIR>/workbench.py revise --context voice-input/<run_id>/context.json
```

将下方 `<context>` 替换为所选路径，每轮使用新的请求名和音频目录。

```sh
python <SCRIPT_DIR>/workbench.py prepare --context <context> --out voice-request-r1.json
python <SCRIPT_DIR>/voice_sync.py render --input voice-request-r1.json --out voice-r1
```

`prepare` 会验证文件哈希并保留完整口播及角色。含公式、代码块或制作备注的稿件需要先明确可朗读部分。配音请求携带 `workbench` 来源信息。修改台词时使用新的口播产物版本。画面备注单独保存在 `storyboard.md`。

模型与环境按 engines.md 提前准备；下载命令先复用本地缓存，不会在 render 时偷偷下载。工作台后台只能在任务 workspace 写入，因此安装环境、登记个人声音及下载权重应在运行工作台前完成。清禾的参考录音随包分发，运行时只读，无需在用户数据目录额外注册。

使用生成的时间戳按帧调整镜头长度，再调用下文的 `bind-motion` 绑定音轨和字幕，提交对应清单及附件。

### 复用已授权的对齐录音

已有对应的单声道 48 kHz PCM16 WAV 和原始句段时间（秒）时，可以使用已有录音。时间文件支持 `[{"text":"第一句","start":0.1,"end":1.5}]` 或既有 `captions.json` 的 `{audio_sha256,captions}` 结构。后者还会校验录音哈希。只能使用已知属于这份录音的时间戳。按上文选择本轮 `<context>`，把录音和时间戳放在任务目录内。

```sh
python3 <SCRIPT_DIR>/workbench.py reuse --context <context> --audio reference/voice.wav --timestamps reference/cues.json --out voice-r1
```

整片必须覆盖原音全文。关键镜头用 `revise --excerpt` 后的上下文，三段摘录须与原音顺序相同，首尾在已有时间戳边界上，重复片段需扩展至能准确定位。工具按相邻句段之间的停顿切取原音并重新计算偏移。已有录音以句段级精度标记，改写的台词无法沿用不匹配的旧录音。

结构化分镜路径在 `storyboard.json` 顶层填入 `"voice_bundle":"voice-r1"`，列入分镜文件、本轮改稿及摘录，工作台自动冻结七项声音附件并完成绑定。此路径无需手工运行 `bind-motion`。直接提交自编 v2 动画工程时继续按下文绑定。

## 2. 先声音，再安排画面

render 默认要求强制对齐模型。缺少模型或对齐失败时返回具体问题；`--audio-only` 只交付 needs_alignment 音频，不能进入“已同步画面”流程。已有可靠时间戳可通过 align --timestamps 导入，句段级时间须标记 granularity=phrase，并在候选说明。ASR 转写不等于词级强制对齐。

画面 Agent 从 voice-r1 的 manifest.json、captions.json 和 cue-events.json 读取实际时长、字幕与动作锚点，制作/重排 `motion/<format>-draft.json`。镜头长度按帧计，与音频相差不超过一帧；允许在最后留一帧内静止画面，不改变声音速度。动作按语义锚点提前起势、到词句处落定，不由 bind-motion 自动缩放动画。更换声音后重新对齐并修改镜头，不复用旧音频的秒数。

```sh
python <SCRIPT_DIR>/workbench.py bind-motion --workspace . --context <context> --bundle voice-r1 --plan motion/<run_id>/portrait-draft.json --out motion/<run_id>/portrait.json
```

适配器验证稿件版本、音频、字幕和事件哈希与实际时长，把全局字幕切为每镜的局部时间，写入 `audio` 相对 WAV 路径。输出 `voice_sync` 记录绑定的口播产物版本、对齐方法、时间粒度和事件。历史稿件保留候选 ID。重复覆盖、未对齐音轨、不同口播版本和镜头时长不符都会报错。

## 3. 返回与审阅

将各画幅最终 motion/<run_id>/<format>.json、实际 voice.wav、captions.srt、manifest.json 及需要审核的时间锚点列入本步附件，遵守单文件64MB和最多30个附件的工作台限制。工作台使用既有渲染器发布预览，按任务设定等待确认并导出。保持整包源码和独立声音原件在任务目录，以便换声返修。

此版本验证的是确认稿传递、版本校验、字幕与 WAV 接入及打包。Mac MLX 的声音生成已运行；清禾是用户授权的第一课克隆音频参考，新的随包参考仍需试听相似度。强制对齐模型实推、Windows/Linux 推理、工作台完整真人操作端到端尚未验收，不能据离线夹具宣称一键成片已通过。
