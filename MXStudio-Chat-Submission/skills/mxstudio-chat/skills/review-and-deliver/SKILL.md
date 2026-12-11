---
name: review-and-deliver
description: 在同一个对话中核对导出的 MP4，提供可下载的成片和版本说明，接收返修并按需准备发布素材。
---

# 审片与交付

先固定正在检查的稿件、分镜和 MP4 版本。核对实际视频时长、尺寸、画幅、视频流和预期音轨。检查完整解码，在关键镜头及变化中段抽帧，检查文字可读性、技术表达、布局与字幕遮挡。结合实际可用能力试听术语和节奏，并核对字幕和动作是否对应实际音轨。只有抽帧或机器检查时，如实写出检查范围。

```sh
"${MXSTUDIO_FFPROBE:-ffprobe}" -v error \
  -show_entries stream=codec_type,codec_name,width,height,duration:format=duration \
  -of json drafts/render-v1.mp4
"${MXSTUDIO_FFMPEG:-ffmpeg}" -v error -ss 1.5 -i drafts/render-v1.mp4 \
  -frames:v 1 drafts/check-v1-1.5s.png
```

将完成的 MP4 按版本发布到本任务的 `output/` 后，再在当前对话提供附件和实际时长。优先调用平台提供的文件交付能力。平台没有附件工具时，给出从 run 工作区根目录算起的文件路径与相对链接，如 `[下载视频](jobs/cache-01/output/video-v1.mp4)`，并让用户按平台提供的文件下载能力领取。若平台尚未开放该路径的下载，明确交付的文件位置与当前限制。

返修意见定位到实际已交付的文件名和时间点。确认已涉及的画面或台词后，复查受影响的内容、镜头和时间。使用新版本文件名并更新任务记录。

用户需要发布素材时，从验收版成片取封面，准备面向目标平台的标题、正文和课程来源，交给用户审阅。已有公开发布链接或回执时才记录已发布。
