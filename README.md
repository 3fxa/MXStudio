# AI Infra 视频工作台

从自己的B站课程提炼一个知识点，制作面向有编程基础的初学者的1–3分钟中文动效视频，经确认后发布。源码、任务、制作记录和验收成果都从本页进入。

**当前状态：共享仓库已建立，任务看板、共享存储及成员访问仍待配置与验证。暂无真实口播稿或已验收的正式视频。** 已有五个中文流程Skill和两份完整上游视频Skill；控制台仅预留目录，输入输出保留为设计约定，尚无接口程序、自动渲染或发布接入。

仓库入口：[GitLink · xixi-ai-infra](https://www.gitlink.org.cn/p75298136/xixi-ai-infra)。创作流程按 [工作台参考](https://xixi-ai-infra-workbench.jazzy-tulip-7112.chatgpt.site/) 整理为九步：

**课程输入 → 选题 → 研究与计划 → 口播稿 → 视觉风格 → 视频制作 → 预览与修改 → 发布包 → 发布与沉淀**。发布后用真实数据复盘，形成下一期候选；步骤对应文件与交接见 [制作流程](docs/workflow.md#九步创作主线)。页面中的演示素材与完成状态不计入本仓库成果。

## 团队日常入口

| 我现在要做什么 | 从这里进入 |
| --- | --- |
| 找到任务与初始分工 | [原始TODO](docs/inputs/TODO.md)供参考，当前工作按实际任务说明；远程看板尚未建立，上线后在其中维护进度 |
| 打开共享仓库、看板、网盘 | [共享入口配置](docs/collaboration.md#共享入口)，实际地址统一登记在这里 |
| 找到视频资料与源文件 | [视频工程索引](episodes/README.md) → [第一条视频](episodes/ep-001/README.md) |
| 查找或编写口播稿 | [口播稿目录](narration/README.md)，按视频编号命名 |
| 找到最新验收版本 | [成果索引](episodes/README.md) → 对应视频README的“成果与版本”；没有验收时明确显示“暂无” |
| 确认分工与交接规则 | [成员职责](docs/collaboration.md#成员从哪里接工作)、[提交与协作](CONTRIBUTING.md) |
| 确认成果应该存在哪里 | [存放位置与版本规则](docs/collaboration.md#成果放在哪里) |

## 接一项任务

1. 根据当前任务说明或原始TODO确认工作范围，核对输入、依赖、输出位置与完成标准；远程上线后以Issue中的最新要求为准。
2. 给自己的Agent提供 [AGENTS.md](AGENTS.md)、任务说明和目标工程。制作方法按下方Skill选择，不能仅凭“Agent做完了”关闭任务。
3. 提交源文件、可访问成果和实际检查，完成验收与索引更新后再关闭任务。换人时可用 [短交接模板](docs/templates/handoff.md)。

共享协作的完成条件是另一位成员能实际找到任务、取得文件并辨认验收版本；写好目录与模板还不代表已验收。具体走查见 [共享协作验收](docs/collaboration.md#共享协作的验收)。

## 制作与开发资料

| 工作 | 入口 |
| --- | --- |
| 01课程输入、02选题 | [course-to-topics](.agents/skills/course-to-topics/SKILL.md) |
| 03研究与计划、04口播稿 | [topic-to-script](.agents/skills/topic-to-script/SKILL.md) |
| 05视觉风格、06制作、07返修执行 | [script-to-video](.agents/skills/script-to-video/SKILL.md) |
| 08发布包、09发布与沉淀 | [prepare-publication](.agents/skills/prepare-publication/SKILL.md) |
| 07预览验收及各阶段审查 | [review-delivery](.agents/skills/review-delivery/SKILL.md) |
| 制作阶段与人工确认 | [制作流程](docs/workflow.md) |
| 两份上游视频Skill | [文件与固定版本](vendor/README.md) |
| 控制台预留位置、输入与输出 | [控制台目录](console/README.md)、[接口设计（待实现）](docs/console-interface.md) |
| 技术架构与开发约定 | [架构](docs/architecture.md)、[代码约定](docs/code-conventions.md)、[媒体运行环境](docs/video-runtime.md) |
| 风格与发音复用 | [复用约定](docs/workflow.md#风格与发音复用)，实际资料保留在对应视频工程 |
| 原始需求与本次设计依据 | [设计文档快照](docs/inputs/设计文档.md)、[TODO快照](docs/inputs/TODO.md)、[参考仓库取舍](docs/reference-analysis.md) |

两份原始文档按2026-11-17收到的文件保存，只作来源快照。任务上线后，快照不参与实时进度维护。当前A整合负责人的实名、团队账户与排期仍待明确，见协作设计。

## 控制台开发入口

后续控制台代码放在 [console](console/README.md)。当前只保留一份入口说明，技术选型、依赖和启动方式在实际开发时补充。

当前可由成员与Agent按Skill和任务说明制作，口播集中放narration，其余资料存入对应视频工程。控制台如何读写这些资料见 [接口设计](docs/console-interface.md)；文档与JSON示例不代表已有可调用程序。

## 许可证

本仓库原创内容采用 [MIT License](LICENSE)，版权署名为 `xixi-ai-infra contributors`。`vendor/` 等第三方内容不纳入本项目新增的MIT授权，其来源及许可情况见 [vendor说明](vendor/README.md)。根目录许可证不替代或补授第三方授权，未发现明确许可证的内容也不因此获得MIT授权。
