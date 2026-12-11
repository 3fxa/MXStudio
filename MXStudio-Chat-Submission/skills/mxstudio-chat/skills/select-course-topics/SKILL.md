---
name: select-course-topics
description: 从课程原文、字幕或已获得授权的音视频资料整理原文，并提取能独立讲解的短视频选题。
---

# 课程整理与选题

输入可以是粘贴的原文、工作区内的字幕附件或用户提供的课程链接。保留实际收到的资料，记录课程标题、资料范围和原始文件。SRT 或 VTT 的时间戳留作回查来源，给用户展示的逐字稿可以合并断行并补标点。只有文章时按章节或段落定位。记录缺段、含混的术语和待回听资料。

选题面向技术新手和泛开发者。每个候选给出一个具体问题、一句讲解思路和课程位置。根据用户要求决定数量。完整课程可以给出多条，短材料只列有证据支撑的角度。优先选择能沿一个具体例子演示机制、给出清楚结论的一条。将候选和最终选择保存到 `drafts/topics.md`。

## 按需读取 B 站字幕或本地转写

[转写工具](scripts/transcribe-course.py)来自 PR 37 的同名脚本。原文或有效字幕足够时直接使用。以下命令从当前任务目录运行，其中 `$SKILL` 是主 Skill 目录的绝对路径。公开字幕依赖容器网络和 B 站当时开放状态。

```sh
python3 "$SKILL/skills/select-course-topics/scripts/transcribe-course.py" \
  --bilibili 'https://www.bilibili.com/video/BV1pjtw67E8K/?p=1' --out inputs/transcript-v1
```

本地转写需要已有的 Faster Whisper Python 环境、模型和 FFmpeg。示例中的 `$ASR_PYTHON`、`$ASR_MODEL` 分别指虚拟环境解释器和本地模型目录。输出有 SRT 和包含来源、方法、句段时间的 JSON。

```sh
"$ASR_PYTHON" "$SKILL/skills/select-course-topics/scripts/transcribe-course.py" \
  --media inputs/course.mp4 --model "$ASR_MODEL" --ffmpeg "${MXSTUDIO_FFMPEG:-ffmpeg}" \
  --out inputs/transcript-v1
```

无公开字幕且当前环境无转写模型时，可直接请用户粘贴原文或上传字幕。缺少一段资料时说明影响范围，核对数字、专业词和片段时间后再采用转写结果。
