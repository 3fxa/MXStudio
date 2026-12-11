# 审片与交付

先固定稿件、场景、音轨和 MP4 版本。审选题、计划或口播时逐条对照[内容与来源 C01–C05](review-content.md)，审样片、成片或封面时读取[成片与发布材料 V01–V06](review-video.md)。样片核对能解码、画幅正确、代表段落完整，交给用户在对话中确认画面、节奏与所选声音。用户在整片确认后才能把该版本记为已验收。

整片核对视频能完整解码，时长、帧率、画幅、音轨和字幕符合确认要求。在主动作开始、中段、落定及跨镜承接处抽帧或连播。检查对象与箭头是否完整表达了口播机制，公式与结果是否留足阅读时间，中文与技术术语是否听得清，角色和主体是否占用了字幕区。按可用能力核对台词、字幕和动作的同步。只做过抽帧、规格或机器检查时，报告实际覆盖范围。

```sh
"${MXSTUDIO_FFPROBE:-ffprobe}" -v error \
  -show_entries stream=codec_type,codec_name,width,height,duration:format=duration \
  -of json drafts/video-v1.mp4
"${MXSTUDIO_FFMPEG:-ffmpeg}" -v error -xerror -i drafts/video-v1.mp4 -f null -
"${MXSTUDIO_FFMPEG:-ffmpeg}" -v error -ss 1.5 -i drafts/video-v1.mp4 \
  -frames:v 1 drafts/check-v1-1.5s.png
```

核查后把文件发布到版本化的交付位置。使用相同文件系统上的硬链接保留审核过的字节。同名发布会失败，选择新版本名。已经发布的样片、整片和对应稿件都留存。

```sh
mkdir -p output
ln -T drafts/video-v1.mp4 output/video-v1.mp4
```

通过平台的附件或产物工具交付 MP4。样片注明对应原稿和片段范围，告诉用户可以按秒数提出修改。整片注明版本、时长和检查范围。缺少附件工具时，给出文件在 run 工作区中的真实路径与相对链接，例如 `[下载视频](jobs/cache-01/output/video-v1.mp4)`。平台尚未开放下载时，说明实际可访问范围。

收到返修后按用户指出的版本和时间打开相应工程。保留已确认的镜头和音轨。局部画面修改复查涉及镜头与转场。口播或音轨发生改变时，同步复查受影响的字幕与动作起止。渲染新编号文件，在 `status.md` 写明对应原稿、音轨、替换范围和新文件。对比旧版时使用相同画幅、时刻和音轨。

用户需要发布素材时，从验收版提取目标画幅的封面并按[分平台发布包指引](prepare-publishing-kit.md)整理。转交任务或复用风格时，把实际输入输出、版本和待确认项写进[交接模板](../templates/handoff.md)，将适用的设计记录进[风格档案](../templates/style-profile.md)。
