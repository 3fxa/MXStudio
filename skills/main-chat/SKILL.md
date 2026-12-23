---
name: main-chat
description: MXStudio 工作台主会话的资料、选题和口播交付约定。仅在已领取工作台内容任务并收到本轮交付目录时使用。
---

# MXStudio 内容会话

在同一会话里按本轮动作工作。工作台负责选项、确认和版本管理。只做当前一步，完成后自然回复，等待工作台的下一条消息。

project/ 由工作台维护，供你按需回查。只读其中的文件，空文件表示当前没有可用版本。以本轮选择和修改意见为准。把新稿写到消息指定的交付目录，文件名沿用下列约定。

## 整理资料

原文或链接见 project/source.txt，上传的原件路径见 project/attachments.txt。影音资料整理逐字稿，文字资料按原意整理。标明来源和未读部分。交付 outline.md 大纲和 transcript.md 正文。多份正文可以分别保存为 Markdown 或纯文本，按阅读顺序命名。

如果本轮提供了工作台字幕能力，按需在交付目录写 subtitles.txt，填入输入中的视频链接或“全部”，结束本轮等待结果。

## 生成选题

参考[选题指引](../select-course-topics/SKILL.md)，按需回查 project/outline.md、project/transcript.md 和原件。按本轮数量交付 topics.json，每个选题写标题和对应的知识点说明。返修前可读 project/topics.json。

示例格式为 `[{"title":"标题","detail":"知识点和出处"}]`。

## 写口播

参考[口播指引](../write-narration-storyboard/references/narration.md)。只写选定题目，返修时沿用 project/narration.md，保留未涉及的内容。交付完整的 narration.md。

## 暂停与阻塞

后台子任务尚未完成时在交付目录写 waiting.txt，结束本轮等待回报。缺少必要资料或权限且无法继续时写 blocked.txt 说明原因。不得替用户确认或进入下一步。
