# voice-sync｜口播配音与对齐

把工作台已确认口播变成可选声音的 WAV/MP3，按实际音频输出字幕和动作锚点。声音和画面使用同一版本；换声后重新对齐。使用规则见 [SKILL.md](SKILL.md)，工作台接入见 [references/workbench.md](references/workbench.md)。

## 声音

同一个 catalog.json 列表含 Vivian、Serena、Uncle_Fu、Dylan 四个模型内置声音，以及「清禾」qinghe 课程克隆声音。清禾随包带有用户授权分发的 Transformer 第一课参考片段（9.56秒、24kHz单声道）与原文；它不是模型内置 speaker。个人声音可继续 register 追加，旁白和角色分别选择。清禾参考来自已生成的课程音轨，克隆相似度仍需试听。

## 命令

以 `python scripts/voice_sync.py` 调用 voices、doctor、setup、download、import-model、prepare、register、render、align、check-audio、package。`--help` 显示参数；模型/系统准备见 [engines.md](references/engines.md)，输入输出协议见 [input-output.md](references/input-output.md)。脚本不要求用户重新粘贴已有确认稿，不自动上传参考声音，不在 render 时隐式下载模型。

工作台用 `python scripts/workbench.py prepare` 读取确认稿快照，再用 `bind-motion` 将已对齐的 WAV、字幕和事件接入各画幅 JSON。适配器会拒绝过期稿件、不同音频版本、未对齐数据和镜头时长冲突；不会自动缩放动画代替编排。当前为执行器/脚本接入，没有新增网页上传和选声面板。

## 分发与验证

Skill 包含规则、源码、参考说明、测试和显式授权的清禾参考。模型权重、环境、个人声音与任务运行结果不进入包。工作台打包白名单已同步这些资源。

`python -m unittest discover -s tests -v` 验证协议、哈希、字幕、适配与打包（使用合成音频和固定测试时间戳）。本机已有 MLX TTS 实际生成过 Serena 与用户旧克隆参考配音；测试夹具不代表新预设音质或强制对齐验收。词级强制对齐实推尚未跑通，其他三个内置声音、Windows/Linux/CUDA 以及工作台完整声音端到端仍待实测。
