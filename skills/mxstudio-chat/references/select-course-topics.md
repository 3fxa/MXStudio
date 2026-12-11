# 课程整理与选题

## 取材与逐字稿

保留用户粘贴的原文、原始字幕文件或可读取的课程链接。记下课程原名、分 P、章节、起止位置和缺段。有多份字幕时，选一份为主，其他用于校对。制作要求放进任务记录，逐字稿只收课程正文。

按讲授顺序整理完整逐字稿，合并字幕断行、补标点，订正有把握的识别错误。保留例子、术语、数字、限定条件，拿不准的词在原处标记。长课逐段整理并核对首尾。将便于阅读的正文保存到 `drafts/transcript-v1.md`，去掉时间戳、字幕序号和制作说明。另保留带时间的 SRT、VTT 或转写 JSON 供回查。在对话里按顺序简列大纲、来源和影响选题的缺口。有可靠原名才写课程名；文章按章节或原文段落定位。

## 候选与选择

读完课程再选题。面向会使用电脑或了解一般开发概念、刚接触本课的观众。每题解决一个独立问题，给出具体标题、约 30–50 字的说明及可回查的课程位置。说明用一两句写清本题会讲明的知识点。可优先推荐最适合用一个例子演示机制的一项。完整课程未指定数量时默认 10 题；用户明确指定数量时按要求选。短材料可说明能支撑的不同问题，避免为了凑数重复改写同一题。

将候选和用户选定的题目记到 `drafts/topics.md`。只改某题时保留其他已认可题目。后续研究、口播和分镜围绕选定题目展开。没有可靠字幕时间时，用章节或摘句定位。

PR 37 的《网页缓存入门》包含十二节课程原文和八秒无声短片的示例要求，可用于练习从多题收束到一个可独立解释的问题。KV Cache 的原文和 Brief 展示了如何界定一个技术示意的范围。两个 JSON 是旧工具的输入格式示例，从本 Skill 根目录解析其中的路径；当前渲染命令读取制作指南中的 v2 场景清单。[网页缓存练习](../examples/example-course.md) · [KV Cache 原文](../examples/article.md) · [对应 Brief](../examples/brief.md) · [Motion 请求](../examples/motion-request.json) · [SGLang 请求](../examples/sglang-request.json)

## 获取字幕或本地转写

已有课程正文或有效字幕时直接使用。[PR 37 转写脚本](../scripts/transcribe-course.py)支持 B 站分 P 的公开字幕和本地音视频。以下命令从当前任务目录运行，`$SKILL` 指主 Skill 的绝对路径。公开字幕依赖容器网络及平台开放状态。

```sh
python3 "$SKILL/scripts/transcribe-course.py" \
  --bilibili 'https://www.bilibili.com/video/BV1pjtw67E8K/?p=1' --out inputs/transcript-v1
```

需要转写时，使用装有 Faster Whisper 的独立 Python 环境、模型目录和 FFmpeg。技术名词及关键数字应回听。模型在本地运行，首次配置可由管理员在容器中执行以下命令。已有解释器和模型时直接复用。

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
