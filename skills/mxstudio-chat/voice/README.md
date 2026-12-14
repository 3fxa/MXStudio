# PR 37 配音与真实时间轴

本目录保留给维护者，MXStudio Chat 默认不加载此工具。日常制作请按[字幕时间轴](../references/timeline-and-reuse.md)执行。

配音 CLI 和时间轴校验取自 MXStudio 的 PR 37（`adccd52`），保留清禾授权参考、Qwen3-TTS 合成、强制对齐和已生成片段复用。Chat 版补了 `MXSTUDIO_FFMPEG` 可执行路径和与 v2 工程清单的交接。清禾参考是声音模型的参考素材，生成的音轨取决于实际模型和稿件。[上游 PR 37](https://gitlink.org.cn/p75298136/MXStudio/pulls/37) · [MIT 许可](LICENSE)

## 安装配音与对齐工具

制作新配音时准备 FFmpeg 和支持 `venv` 的 64 位 Python 3.11–3.13，首次安装建议使用 Python 3.12。仅在清单中填写 WAV 路径不会自动带入音轨。维护时如需检查已有录音，清单导出需显式传入 `--with-audio`。合成环境和强制对齐环境单独安装，各自使用对应的 Transformers 依赖。[Qwen3-TTS 安装说明](https://github.com/QwenLM/Qwen3-TTS#environment-setup) · [MLX-Audio 平台要求](https://pypi.org/project/mlx-audio/0.6.5/)

Torch 合成使用的音频工具还依赖 SoX。在 Ubuntu/Debian 执行 `sudo apt install sox`，在 macOS 执行 `brew install sox`。Windows 从 SoX 下载页安装 Windows 版本，将包含 `sox.exe` 的文件夹加入用户 PATH，重新打开 PowerShell。用 `sox --version` 和 `ffmpeg -version` 检查可执行文件。FFmpeg 也可以通过环境变量 `MXSTUDIO_FFMPEG` 指定。[SoX 下载](https://sourceforge.net/projects/sox/files/sox/) · [pysox 系统依赖说明](https://github.com/marl/pysox#install)

在本次任务根目录执行下列对应平台的一组命令。`$SKILL` 指向已安装的 `mxstudio-chat` 目录。后续命令沿用同一个 shell。若 Agent 每次启动新的 shell，需要一并执行对应平台的变量与函数定义。示例把环境、模型和声音放到当前任务的私有目录。需要跨任务复用时，可将 `VOICE_SYNC_DATA_DIR` 设为当前用户自己的固定可写目录，每次沿用同一个路径。

**macOS 或 Linux shell**

```sh
VOICE_SKILL="$SKILL/voice"
export VOICE_SYNC_DATA_DIR="$PWD/drafts/.voice-runtime"
backend=torch
if [ "$(uname -s)" = Darwin ] && [ "$(uname -m)" = arm64 ]; then backend=mlx; fi
VOICE_PYTHON=python3
if command -v python3.12 >/dev/null 2>&1; then VOICE_PYTHON=python3.12; fi
mxvoice() { "$VOICE_PYTHON" "$VOICE_SKILL/scripts/voice_sync.py" "$@"; }
mxbind() { "$VOICE_PYTHON" "$VOICE_SKILL/scripts/bind_motion.py" "$@"; }
```

**Windows PowerShell**

```powershell
$VOICE_SKILL = Join-Path $SKILL "voice"
$env:VOICE_SYNC_DATA_DIR = Join-Path $PWD "drafts/.voice-runtime"
$backend = "torch"
function mxvoice { py -3.12 "$VOICE_SKILL/scripts/voice_sync.py" @args }
function mxbind { py -3.12 "$VOICE_SKILL/scripts/bind_motion.py" @args }
```

Windows 示例使用 Python 3.12 启动器，安装其他受支持的小版本时可替换 `-3.12`。Apple Silicon 默认选用原生 arm64 Python 和 MLX。Linux、Windows 和 Intel Mac 选择 Torch，需有与系统、架构和 Python 版本匹配的 PyTorch 包。自备解释器时可在 `setup` 后加 `--python <解释器路径>`。使用 NVIDIA GPU 时按 PyTorch 说明匹配驱动和构建版本。[PyTorch 安装选择器](https://pytorch.org/get-started/locally/)

以下命令在两种 shell 中通用。前两条分别安装合成与对齐依赖，随后下载清禾使用的合成模型和逐词对齐模型，再查询环境。去掉 `--install` 可先查看安装计划。下载依赖中途失败时，网络恢复后重新运行同一条 `setup` 命令即可继续。

```text
mxvoice setup --engine "$backend" --install
mxvoice setup --engine align --install
mxvoice download --model "${backend}-clone"
mxvoice download --model align
mxvoice doctor --engine "$backend"
mxvoice doctor --engine align
```

检查两次输出中的 `data.runtime` 及 `data.models`。所选后端应有相应的包版本，所用两个模型应显示 `prepared: true`。推理能力及音色通过下面的短段实际试听验证。使用 Vivian 等模型预设时，再下载 `${backend}-preset`。已有完整模型快照可用 `mxvoice import-model --model <模型键> --path <快照目录> --revision <快照提交>` 登记。已有项目专用解释器可在 `render` 传 `--python` 和 `--align-python`。

## 用确认稿生成配音

沿用该任务已选音色和语速。原 Transformer 系列用清禾同声担任旁白和曦曦，既有偏好为 1.2 倍。新系列按其 Brief 选择，先用真实稿件的 20–30 秒和动态短段一起试听。记录术语、数字和中英文混读的实际读法。用 `--rate` 做保调变速时，在对齐前处理一次；导出整片时沿用调整后的音轨时间。如果随后对整片再变速，另记最终播放倍率，复核首尾同步。

纯文本或 Markdown 只保存实际要朗读的台词。空行分段，`旁白：` 与 `曦曦：` 前缀标注角色。先在对话里记录用户确认的版本，再把确认写入请求。

```text
mxvoice prepare --source drafts/narration-v1.txt --script-id lesson --revision 1 --confirmed --narrator qinghe --character qinghe --out drafts/voice-request-v1.json
mxvoice render --backend "$backend" --input drafts/voice-request-v1.json --out drafts/voice-v1 --no-mp3
```

输出包括 `voice.wav`、`captions.json`、`captions.srt`、`cue-events.json` 和 `manifest.json`。用实测时长安排镜头，试听通过后使用以下命令把同一组字幕和语义事件绑定到动画，路径均相对当前任务根目录。

```text
mxbind --request drafts/voice-request-v1.json --bundle drafts/voice-v1 --plan drafts/film.json --out drafts/film-with-voice-v1.json
```

绑定工具会核对确认稿和 WAV 的哈希、每句字幕是否完整覆盖显示文字，以及每个指定动作的标识、音轨和词级时间。无动作的稿件可保留空事件列表，镜头内没有台词时可保留空字幕。输出的预览仍需要检查发音、时间切分和画面同步。语义动作需要在结构化请求的 `cues` 里指定 `cue_id`、`line_id`、匹配文本 `match` 和 `edge=start/end`，重复词用从 1 开始的 `occurrence` 区分。显示文字和读音有差异时，用 `caption_spans` 描述显示文字与朗读词组的映射。

经过用户确认的已有录音可以直接复用。要给已有配音包补对齐时运行 `align --bundle <旧版本> --out <新版本>`；已有可信的分段真实时间可用 `--timestamps` 导入，记录每段 `line_id`、`audio_sha256` 和 `words`（段内 `text`、`start`、`end`）。仅试听音色可以明确传 `--audio-only`，结果标记为待对齐。切换台词或声音后另存新版本，并重验受影响的字幕和动作。

## 自备声音与逐句返修

- 用 `mxvoice voices` 查看本次可用的声音配置。除了随包的清禾参考，目录还列有 Vivian、Serena、Uncle_Fu、Dylan 四个模型预设。以真实短段试听结果选声。
- 收到获准用于本任务的个人录音时，沿用任务私有的 `VOICE_SYNC_DATA_DIR`。用 `register --voice-id <新ID> --name <显示名> --audio <录音> --transcript <参考文字>` 登记；省略文字时需要 ASR，自动结果要复核。注册器支持 FFmpeg 可解码的输入，将 3–120 秒、最大 50 MB 的单人样本转为单声道 PCM。新音色先听底噪、失真和多人串音。
- 每个语义段保留稳定的 `line_id`。字幕显示 BOS、实际念「句首符」时，在 `caption_spans` 逐项写 `text` 和 `spoken_match`。动作锚点跟着实际念出的词。只取得句级时间时，按句级报告精度。
- 修一句台词时，更新稿件修订号，使用 `render --reuse <上一版声音目录>` 和新的输出目录。脚本会按内容、声音、环境、模型及速度核对可复用的分段。把本次 `segments.json`、`alignment.json`、字幕和动作事件随同音轨保存。回听修订段及前后接缝，重排受影响的动画，保留停顿和读图时间。[音画复核](../references/timeline-and-reuse.md)
