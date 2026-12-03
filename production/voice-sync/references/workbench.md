# MXStudio 确认稿与 Motion 接入

适用于工作台第7步的配音任务。不改变现有阶段、审批或 Edge TTS 实现；未要求配音时继续无声制作。声音选择从任务请求和已确认要求读取：qinghe（清禾课程克隆女声）、vivian、serena、uncle-fu、dylan，也可使用已注册的自定义 ID。旁白与曦曦可分别指定声音。当前是执行器/脚本接入，没有新增网页选声面板。

## 1. 取得确认版本

工作台在启动第7步时，将第4步已确认的 `narration.md` 从不可变候选快照复制到本任务 `voice-input/<run_id>/`。`context.json` 记录 task_id、run_id、revision、candidate_id、候选哈希和原稿文件哈希。未确认的 workspace/narration.md 不作为配音来源；返修后使用本轮新 run_id 的输入。没有确认稿时不能开始声音生成。

在任务 workspace 中，使用仓库或安装包内的绝对脚本路径（下例 SCRIPT_DIR 代表 production/voice-sync/scripts，不是额外依赖）：

```sh
python <SCRIPT_DIR>/workbench.py prepare --context voice-input/<run_id>/context.json --narrator qinghe --character vivian --out voice-request-r1.json
python <SCRIPT_DIR>/voice_sync.py render --input voice-request-r1.json --out voice-r1
```

prepare 会验证文件哈希并保留完整口播及角色，默认不改写读法。包含公式、制作备注的稿件会明确报错；先由 Agent 提取真正要朗读的内容并核对确认版本，不让程序猜测。自动准备的 request 带有 workbench 来源信息；修改台词时重新核对确认，不手工伪造来源哈希。第4步的稿件应以口播正文为主，画面备注放 storyboard.md。

模型与环境按 engines.md 提前准备；下载命令先复用本地缓存，不会在 render 时偷偷下载。工作台后台只能在任务 workspace 写入，因此安装环境、登记个人声音及下载权重应在运行工作台前完成。清禾的参考录音随包分发，运行时只读，无需在用户数据目录额外注册。

Hermes SDK 在视频阶段可调用 `synthesize_narration`。按本轮需求选择两种角色的音色与语速，工具从确认稿合成新录音，返回本轮音轨、实测句段时间和字幕位置。Hermes 据此编排场景、按帧调整镜头长度后，调用 `bind_narration` 将声音和字幕绑定到自己的清单，并提交返回的清单与所需附件。

## 2. 先声音，再安排画面

render 默认要求强制对齐模型。缺少模型或对齐失败时返回具体问题；`--audio-only` 只交付 needs_alignment 音频，不能进入“已同步画面”流程。已有可靠时间戳可通过 align --timestamps 导入，句段级时间须标记 granularity=phrase，并在候选说明。ASR 转写不等于词级强制对齐。

画面 Agent 从 voice-r1 的 manifest.json、captions.json 和 cue-events.json 读取实际时长、字幕与动作锚点，制作/重排 `motion/<format>-draft.json`。镜头长度按帧计，与音频相差不超过一帧；允许在最后留一帧内静止画面，不改变声音速度。动作按语义锚点提前起势、到词句处落定，不由 bind-motion 自动缩放动画。更换声音后重新对齐并修改镜头，不复用旧音频的秒数。

```sh
python <SCRIPT_DIR>/workbench.py bind-motion --workspace . --context voice-input/<run_id>/context.json --bundle voice-r1 --plan motion/portrait-draft.json --out motion/portrait.json
```

适配器验证确认稿来源、音频/字幕/事件哈希和实际时长，把全局字幕切为每镜的局部时间，写入 audio 相对 WAV 路径。输出 voice_sync 元数据保留候选 ID、对齐方法/粒度和事件，供画面/角色复核。镜头跨度不符、音频-only、旧版本对齐、不同确认稿或输出覆盖均拒绝，不整体倍速或伪造时刻。

## 3. 返回与审阅

将各画幅最终 motion/<format>.json、实际 voice.wav、captions.srt、manifest.json 及需要审核的时间锚点列入本步附件，遵守单文件64MB和最多30个附件的工作台限制。工作台继续使用既有渲染器发布预览、等待确认并导出；不会自动批准或提前生成材料包。保持整包源码和独立声音原件在任务目录，以便换声返修。

此版本验证的是确认稿传递、版本校验、字幕与 WAV 接入及打包。Mac MLX 的声音生成已运行；清禾是用户授权的第一课克隆音频参考，新的随包参考仍需试听相似度。强制对齐模型实推、Windows/Linux 推理、工作台完整真人操作端到端尚未验收，不能据离线夹具宣称一键成片已通过。
