# PR 37 配音与真实时间轴

配音 CLI 和时间轴校验取自 MXStudio 的 PR 37（`adccd52`），保留清禾授权参考、Qwen3-TTS 合成、强制对齐和已生成片段复用。Chat 版补了 `MXSTUDIO_FFMPEG` 可执行路径和与 v2 工程清单的交接。清禾参考是声音模型的参考素材，生成的音轨取决于实际模型和稿件。[上游 PR 37](https://gitlink.org.cn/p75298136/MXStudio/pulls/37) · [MIT 许可](LICENSE)

## 优先检查现有环境

在当前任务根目录运行，`VOICE_SKILL` 指向本文件所在目录。Chat 版中可设置为 `$SKILL/voice`。用 `VOICE_SYNC_DATA_DIR` 指定本次任务的私有环境、模型回执及参考音频位置。使用管理员提供的解释器和本地模型时直接复用，无需重新安装。

```sh
export VOICE_SYNC_DATA_DIR="$PWD/drafts/.voice-runtime"
python3 "$VOICE_SKILL/scripts/voice_sync.py" doctor --engine torch
python3 "$VOICE_SKILL/scripts/voice_sync.py" doctor --engine align
```

Linux 容器用 `torch`。Apple Silicon 本机可以用 `mlx` 做 TTS。两个 `doctor` 命令查询依赖和模型回执，实际推理能力以短段试音为准。已有环境时分别传 `--python`，渲染时用 `--python` 和 `--align-python`。FFmpeg 在 PATH 内或由 `MXSTUDIO_FFMPEG` 指定。

## 在当前任务准备缺少的依赖

`setup --engine torch` 和 `setup --engine align` 可预览安装计划。当前运行环境允许联网且任务确实需要时，分别追加 `--install`，脚本在数据目录创建独立 Python 3.11–3.13 虚拟环境。TTS 和对齐的 Transformers 依赖分别安装。系统级工具或适用的 GPU 驱动缺少时请容器管理员提供。

平台已有模型时，用 `import-model --model <key> --path <snapshot> --revision <commit>` 登记已知本地快照。清禾使用 `torch-clone`（本机 MLX 对应 `mlx-clone`），其他预置声音使用 `torch-preset`（或 `mlx-preset`），精确对齐使用 `align`。授权联网时，`download --model <key>` 显式准备所需公共模型。模型权重体积和 CPU 合成时长取决于容器资源，先做短段核查。实际合成和对齐在本机使用已有模型快照。

## 用确认稿生成配音

纯文本或 Markdown 只保存实际要朗读的台词。空行分段，`旁白：` 与 `曦曦：` 前缀标注角色。先在对话里记录用户确认的版本，再把确认写入请求。

```sh
python3 "$VOICE_SKILL/scripts/voice_sync.py" prepare \
  --source drafts/narration-v1.txt --script-id lesson --revision 1 --confirmed \
  --narrator qinghe --character qinghe --out drafts/voice-request-v1.json
python3 "$VOICE_SKILL/scripts/voice_sync.py" render \
  --input drafts/voice-request-v1.json --out drafts/voice-v1 --no-mp3
```

输出包括 `voice.wav`、`captions.json`、`captions.srt`、`cue-events.json` 和 `manifest.json`。用实测时长安排镜头，试听通过后使用以下命令把同一组字幕和语义事件绑定到动画，路径均相对当前任务根目录。

```sh
python3 "$VOICE_SKILL/scripts/bind_motion.py" \
  --request drafts/voice-request-v1.json --bundle drafts/voice-v1 \
  --plan drafts/film.json --out drafts/film-with-voice-v1.json
```

动画清单写入实际音轨引用、镜头内字幕和全片语义动作时间。代码会核对稿件、音轨及字幕的版本哈希。输出的预览仍需要检查发音、时间切分和画面同步。语义动作需要在结构化请求的 `cues` 里指定 `cue_id`、`line_id`、匹配文本 `match` 和 `edge=start/end`，重复词用从 1 开始的 `occurrence` 区分。显示文字和读音有差异时，用 `caption_spans` 描述显示文字与朗读词组的映射。

经过用户确认的已有录音可以直接复用。要给已有配音包补对齐时运行 `align --bundle <旧版本> --out <新版本>`；已有可信的分段真实时间可用 `--timestamps` 导入，记录每段 `line_id`、`audio_sha256` 和 `words`（段内 `text`、`start`、`end`）。仅试听音色可以明确传 `--audio-only`，结果标记为待对齐。切换台词或声音后另存新版本，并重验受影响的字幕和动作。
