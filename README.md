# MXStudio · AI Infra 视频工作台

从B站课程提炼知识点，制作面向有编程基础的初学者的1–3分钟中文动效视频，并将制作经验用于下一期。

[GitLink 仓库](https://www.gitlink.org.cn/p75298136/xixi-ai-infra) · [工作台参考](https://xixi-ai-infra-workbench.jazzy-tulip-7112.chatgpt.site/)

## 使用本机创作工作台

从团队分发包解压后，在 `mxstudio` 文件夹中运行 `node scripts/install.mjs`。使用源码时，在仓库根目录运行：

```sh
node .agents/skills/mxstudio/scripts/install.mjs
```

在 Codex App 新建本地对话，输入「用 $mxstudio 打开 MXStudio」。工作台在浏览器中打开，使用当前成员自己的 Codex 登录。环境要求、首次试用示例和任务存放位置见[安装说明](.agents/skills/mxstudio/INSTALL.md)。

课程输入 → 选题 → 研究与计划 → 口播稿 → 选择风格 → 生成与确认关键帧 → 视频制作 → 预览与修改 → 材料包。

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
| 01课程输入、02选题 | [course-to-topics](.agents/skills/course-to-topics/SKILL.md) |
| 03研究与计划、04口播稿 | [topic-to-script](.agents/skills/topic-to-script/SKILL.md) |
| 05视觉风格、06制作、07返修 | [script-to-video](.agents/skills/script-to-video/SKILL.md) |
| 07预览验收及各阶段审查 | [review-delivery](.agents/skills/review-delivery/SKILL.md) |
| 08发布包、09发布与沉淀 | [prepare-publication](.agents/skills/prepare-publication/SKILL.md) |
| 上游视频能力 | [两份完整Skill与固定版本](vendor/README.md) |
| 画面设计、角色动作、配音时间轴 | [mX Studio](.agents/skills/mx-studio/SKILL.md)、[曦曦动作](.agents/skills/xixi-motion/SKILL.md)、[配音匹配](.agents/skills/voice-sync/SKILL.md) |
| 控制台开发 | [接口设计](docs/console-interface.md)、[代码约定](docs/code-conventions.md)、[运行环境](docs/video-runtime.md) |
| 设计依据 | [设计文档](docs/inputs/设计文档.md)、[参考取舍](docs/reference-analysis.md) |

## 曦曦六场景动效库

[审核与调用说明](production/xixi-motion/head-motion-library/README.md) · [制作 Skill](.agents/skills/xixi-motion/SKILL.md)

使用 12 张透明大头表情，提供讲解、帮助记忆、灵感、强调、警告及开场/告别。支持目标位置、尺寸、时长与主视频时间配置，也可导出透明 PNG、WebM、MOV。当前为待审核候选，不包含全身动作或配音。仓库根目录启动静态服务后，打开 `/production/xixi-motion/head-motion-library/` 查看六场景。

## 当前进度与说明

- 已建立共享仓库与工作安排Issue，整理五个中文流程Skill和两份上游视频Skill。共享存储、成员权限及排期待落实。
- 本机工作台已接入 Codex 单阶段执行、网页确认、关键帧渲染、Motion 预览与成片材料包。[启动与验证](console/README.md)。
- 第一条视频等待课程输入，暂无口播稿和已验收成片。参考工作台中的演示内容不计入项目成果。
- 设计文档保留为需求快照，分工与进度统一在RFC和对应Issue中维护。
- 原创内容采用 [MIT License](LICENSE)。第三方内容的来源与许可见 [vendor说明](vendor/README.md)，本项目MIT许可不替代或补授第三方授权。
