# AI Infra 视频工作台

从B站课程提炼知识点，制作面向有编程基础的初学者的1–3分钟中文动效视频，并将制作经验用于下一期。

[GitLink 仓库](https://www.gitlink.org.cn/p75298136/xixi-ai-infra) · [工作台参考](https://xixi-ai-infra-workbench.jazzy-tulip-7112.chatgpt.site/)

**课程输入 → 选题 → 研究与计划 → 口播稿 → 视觉风格 → 视频制作 → 预览与修改 → 发布包 → 发布与沉淀**

## 打开本机工作台

安装依赖后，在仓库根目录运行：

```sh
node .agents/skills/xixi-workbench/scripts/start.mjs --check
node .agents/skills/xixi-workbench/scripts/start.mjs --open
```

需要 Node.js ≥22 和已登录的 Codex CLI。首次依赖安装、macOS / Windows 权限差异见 [启动说明](console/README.md)。首页是真实任务入口，按当前阶段生成候选，网页确认后继续；原型保留在 `/index.html`。

## 团队日常入口

| 要做什么 | 入口 |
| --- | --- |
| 找任务与分工 | [工作安排 RFC #1](https://www.gitlink.org.cn/p75298136/xixi-ai-infra/issues/1)、[Issue列表](https://www.gitlink.org.cn/p75298136/xixi-ai-infra/issues) |
| 找视频资料与最新验收版 | [视频索引](episodes/README.md) |
| 查找复用素材与思路 | [resources](resources/README.md) |
| 编写口播稿 | [narration](narration/README.md) |
| 确认文件放哪、下一步交给谁 | [制作流程](docs/workflow.md) |
| 了解目录与开发入口 | [仓库架构](docs/architecture.md)、[控制台](console/README.md) |

## 接一项任务

1. 确认负责人、目标、输入版本、输出位置与验收标准。
2. 给Agent提供 [AGENTS.md](AGENTS.md)、视频编号和对应Issue，按下表选择Skill。
3. 交付源文件、可访问成果和检查结果；验收后更新视频索引。换人时使用 [交接模板](docs/templates/handoff.md)。

分支与合并规则见 [CONTRIBUTING](CONTRIBUTING.md)。

## 制作与开发资料

| 工作 | 入口 |
| --- | --- |
| 启动或排查本机工作台 | [xixi-workbench](.agents/skills/xixi-workbench/SKILL.md) |
| 01课程输入、02选题 | [course-to-topics](.agents/skills/course-to-topics/SKILL.md) |
| 03研究与计划、04口播稿 | [topic-to-script](.agents/skills/topic-to-script/SKILL.md) |
| 05视觉风格、06制作、07返修 | [script-to-video](.agents/skills/script-to-video/SKILL.md) |
| 独立画面、角色、配音匹配 | [mX Studio](.agents/skills/mx-studio/SKILL.md)、[曦曦动作](.agents/skills/xixi-motion/SKILL.md)、[配音匹配](.agents/skills/voice-sync/SKILL.md) |
| 07预览验收及各阶段审查 | [review-delivery](.agents/skills/review-delivery/SKILL.md) |
| 08发布包、09发布与沉淀 | [prepare-publication](.agents/skills/prepare-publication/SKILL.md) |
| 上游视频能力 | [两份完整Skill与固定版本](vendor/README.md) |
| 控制台开发 | [接口设计](docs/console-interface.md)、[代码约定](docs/code-conventions.md)、[运行环境](docs/video-runtime.md) |
| 设计依据 | [设计文档](docs/inputs/设计文档.md)、[参考取舍](docs/reference-analysis.md) |

## 当前进度与说明

- 已建立共享仓库与工作安排 Issue，包含五个制作 Skill、一个启动 Skill 和两份固定上游视频 Skill。
- 控制台已接入 Codex 单阶段执行、实时进展、候选附件、网页确认与返修；阶段 Skill 与流程保持对应。运行中的草稿先在任务 workspace，验收后由交付负责人归档。
- 自动 MP4 导出、平台发布与统计、Issue 同步及跨机器共享尚未接通。暂无正式口播和已验收成片；功能测试及原型示例不计入视频成果。
- 设计文档保留为需求快照，分工与进度统一在RFC和对应Issue中维护。
- 原创内容采用 [MIT License](LICENSE)。第三方内容的来源与许可见 [vendor说明](vendor/README.md)，本项目MIT许可不替代或补授第三方授权。
