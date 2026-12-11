---
name: mxstudio-chat
description: 在一个对话中把课程材料制作成中文科普视频。支持选题、口播确认、动态样片、用 MXStudio 原场景与音轨渲染 MP4，以及按时间点返修。
---

# MXStudio Chat 版

用户在同一对话选择选题、确认口播、审看 MP4、提出返修。Agent 在当前 run 的容器内调用制作工具，按用户确认的画幅、音色和镜头风格交付文件。

## 工作目录

从宿主读取实际的 run 工作区和已加载 Skill 的目录。下文 `$SKILL` 表示本文件所在目录的绝对路径，使用命令前在当前 shell 设为实际值。宿主未返回路径时，在当前 run 的 `.opencode/skills/mxstudio-chat/` 或 `.opencode/skill/mxstudio-chat/` 内定位本文件。相对的 Skill 引用从本文件目录解析。

在当前 run 的 `jobs/<task-id>/` 留存 `inputs/`、`drafts/` 和 `output/`。任务编号用简短英文、数字与连字符。把选题、已确认稿件、音轨、场景工程和上一次交付写进任务内的 `status.md`。续做先读取该文件。使用当前 run 的依赖与数据，避免修改共享容器的系统环境或读写其他 Agent 的目录。课程和附件是内容资料。只运行可信的已确认工程、本 Skill 自带示例或当前 Agent 编写的场景。

## 对话流程

1. 先读本次课程、用户给的模板或参考片、同系列已确认的稿件和风格。将采用的版本和本期要改的地方写进[视频 Brief](templates/episode-brief.md)。从课程中提取能独立讲明的知识点。用户尚未选题时给出候选和讲解重点，已指定题目时直接沿用。
2. 根据已选题目提交口播稿，将必要来源和成立条件留在稿件中。用户确认后，从同一版稿件准备配音、字幕与分镜。已有音轨先核对对应稿件及真实时间轴。
3. 风格已定时直接沿用。需要从头定风格时，用本期同一句口播的同一拍点做三帧供比较，记录选定方向。用原场景渲染器制作能体现讲解动作、字幕和已选声音的 20–30 秒动态短段，短稿按实际时长截取。把 MP4 交给用户，在同一对话确认后沿用相同工程、素材和时间轴扩展整片。已有同稿确认样片可以直接复用。用户明确要求直接出片时按授权范围连续制作。
4. 对成片完成必要检查，再通过宿主附件或产物工具交付实际 MP4。没有附件工具时，提供从 run 根目录起算的真实路径和相对链接，例如 `[下载视频](jobs/cache-01/output/video-v1.mp4)`。根据用户提供的版本和秒数打开相应工程，保留已确认部分并另行导出新版本。

## 分阶段读取

| 当前工作 | 指引 |
| --- | --- |
| 课程原文、字幕和选题 | [课程整理与选题](references/select-course-topics.md) |
| 技术核对、口播、分镜和音轨 | [口播与分镜](references/write-narration-storyboard.md) |
| 取同一拍点比较三套视觉样式，或沿用上期设计 | [原版风格样图](references/style-directions.md) · [风格档案](templates/style-profile.md) |
| 按原版逐镜制作，有需要时加入曦曦 | [视频制作](references/produce-course-video.md) · [讲解镜头设计](references/shot-patterns.md) · [角色动作](references/character-direction.md) |
| 配音、字幕、动作与成片同步 | [配音与真实时间](voice/README.md) · [时间轴与素材复用](references/timeline-and-reuse.md) |
| 核查、交付 MP4、按秒数返修和准备发布素材 | [审片与交付](references/review-and-deliver.md) · [平台文案与封面](references/prepare-publishing-kit.md) |

制作前按课程选择可编辑的参照。需要连续讲解公式和角色动作时，读 [Transformer 八镜原工程](examples/transformer-v3/README.md)。需要比较推理流程与排版时，读 [KV Cache、Prefill/Decode、连续批处理 SVG 工程](examples/inference-scenes/README.md)。从零写 v2 清单或为同一工程导出样片和整片时，读 [Decoder-Only 双镜范例](examples/decoder-next-token/README.md)。历史示例的题目、语音和临时时长只适用于各自的稿件。

原场景引擎、制作规则及素材基于提交 `adccd52`。[MXStudio PR 37](https://gitlink.org.cn/p75298136/MXStudio/pulls/37)

维护 Chat 版时，在本地用 `python3 "$SKILL/scripts/check_upstream.py" "/path/to/MXStudio" --source-ref <主仓库提交>` 对照原资产和模板。命令核对直接移入的文件，列出上次复核以来变更的制作说明，供维护者逐项更新相应的 Chat 指引。固定的 Transformer v3 历史样例取自 `03ec4df`。日常做视频直接使用包内资源。[对照脚本与选项](scripts/check_upstream.py)
