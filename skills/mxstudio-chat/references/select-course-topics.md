# 资料整理、转录与选题

这三项合在同一轮。材料足够时直接整理，不单独请用户确认逐字稿。先给简明大纲，再给推荐选题，问用户是否选它并结束本轮。不要在这轮写口播稿。

## 取材与逐字稿

阅读链接正文、文档或粘贴的原文。音视频优先取可靠字幕，缺少时按下文转写。保留原始输入。链接打不开、只有标题或关键内容缺失时，说明能读到的范围，请用户补充正文、可访问的链接、字幕或文件，先停下。不要从链接标题猜测内容。仅给主题且要求原创时，标明大纲是拟议讲解思路。

记下课程原名、分 P、章节、起止位置和缺段。有多份字幕时，选一份为主，其他用于校对。制作要求放进任务记录，逐字稿只收课程正文。

音视频按讲授顺序整理完整逐字稿，合并字幕断行、补标点，订正有把握的识别错误。保留例子、术语、数字、限定条件，拿不准的词在原处标记。长课逐段整理并核对首尾。将便于阅读的正文保存到 `drafts/transcript-v1.md`，去掉时间戳、字幕序号和制作说明。另保留带时间的 SRT、VTT 或转写 JSON 供回查。有可靠原名才写课程名。文章直接按原段落整理。

## 同一条回复给出大纲和选题

1. **资料大纲**。用一句话概括主旨，按原顺序列出要点、关键例子和结论，标明可回查的章节、时间或段落。把制作要求与正文分开。
2. **推荐选题**。默认只推荐一个能独立讲清的问题，用具体标题和一两句话说明面向谁、用哪个例子、观众会看懂什么，并指出来源。用户已给题目时围绕该题提炼角度，也要等用户确认。要求多题时按要求给出不同角度，编号并推荐其中一个。
3. **请用户选择**。例如“这次讲《为什么第二次打开网页可能更快》可以吗？也可以换个角度。” 将大纲与候选保存在 `drafts/topics.md`，在 `status.md` 标记待选题。用户想换方向时只更新候选，收到明确选择后再记下选定项。

PR 37 的《网页缓存入门》可用于练习从多题收束到一个可独立解释的问题。KV Cache 的原文和 Brief 展示了如何界定一个技术示意的范围。其中的制作要求和双镜工程仅用于练习。[网页缓存练习](../examples/example-course.md) · [KV Cache 原文](../examples/article.md) · [对应 Brief](../examples/brief.md) · [可运行的双镜工程](../examples/decoder-next-token/README.md)

## 获取字幕或本地转写

已有课程正文或有效字幕时直接使用。[PR 37 转写脚本](../scripts/transcribe-course.py)支持 B 站分 P 的公开字幕和本地音视频。以下命令从当前任务目录运行，`$SKILL` 指主 Skill 的绝对路径。公开字幕依赖当前环境的网络及平台开放状态。

```sh
python3 "$SKILL/scripts/transcribe-course.py" \
  --bilibili 'https://www.bilibili.com/video/BV1pjtw67E8K/?p=1' --out inputs/transcript-v1
```

需要转写时，使用装有 Faster Whisper 的独立 Python 环境、模型目录和 FFmpeg。技术名词及关键数字应回听。模型在本地运行，首次配置可在当前工作环境执行以下命令。已有解释器和模型时直接复用。

```sh
python3 -m venv .asr-venv
.asr-venv/bin/python -m pip install faster-whisper huggingface_hub
.asr-venv/bin/hf download Systran/faster-whisper-small --local-dir .asr-model
ASR_PYTHON="$PWD/.asr-venv/bin/python"
ASR_MODEL="$PWD/.asr-model"
"$ASR_PYTHON" "$SKILL/scripts/transcribe-course.py" \
  --media inputs/course.mp4 --model "$ASR_MODEL" --ffmpeg "${MXSTUDIO_FFMPEG:-ffmpeg}" \
  --out inputs/transcript-v1
```

Windows 本机的虚拟环境入口为 `.asr-venv\Scripts\python.exe` 和 `.asr-venv\Scripts\hf.exe`。用 `--bilibili` 配合 `--model` 时，脚本先找公开字幕，缺少字幕时转写选定分 P 的可访问音轨。混合语言可传 `--language auto`。输出到新目录，`course-transcript.srt` 和 `course-transcript.json` 含句段时间与来源。环境没有可用字幕、模型或课程正文时，请用户上传字幕或粘贴原文，并说明目前能覆盖的范围。
