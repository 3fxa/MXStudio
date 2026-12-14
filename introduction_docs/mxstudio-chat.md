# MXStudio Chat 版

MXStudio 是一个课程推广 Agent。它把技术课程里的知识点做成面向新手的短视频。你可以在同一对话里确认口播、审看片段、获取成片和提出返修。

## 开始制作

在比赛 Hub 新建一次运行并选择 **mxstudio-chat**。自行部署时，按系统安装依赖并在 Codex 中加载同名 Skill。两种方式都可以把课程原文、字幕或课程文件发到对话里，告诉 MXStudio 目标观众、视频时长、画幅和配音要求。[Windows、macOS 和 Linux 安装与验证](../skills/mxstudio-chat/references/installation.md)

同系列视频可以一并给上期样片或风格模板，例如「沿用上期的紫绿配色、曦曦出场和字幕大小」。第一次定风格时，可以让 MXStudio 用本期同一个镜头画三种方向，选好再看动态样片。内置的 Transformer、KV Cache 等课程工程可复用原有的连续动效。

1. **选题**。MXStudio 从材料中提取能独立讲清的问题，说明每个选题可以怎么讲。回复你想做哪一个。
2. **确认口播**。MXStudio 给出讲解顺序和口播稿。直接指出要调整的句子，满意后回复「确认口播，先做样片」。
3. **审看样片**。下载并播放同一对话里收到的短段 MP4。需要调整时注明秒数。回复「样片确认，按这个风格做整片」后，MXStudio 会沿用已有的场景、字幕和声音扩展全文。也可以一开始就要求直接出整片。
4. **获取成片**。MXStudio 会给出 MP4 版本和交付位置。本机制作时直接打开成片，远程制作时从对话附件或平台文件区下载。需要返修时，在原来的对话里说清文件版本、时间点和修改要求。

## 示例视频

[在小红书观看 MXStudio 示例成片](https://www.xiaohongshu.com/explore/6b1950bd000000001203c697?xsec_token=AB9ZI5Opuz1bSfaaEE-qWVXVFIHcCkIiSHxVR6llAA0mM=&xsec_source=pc_search)
