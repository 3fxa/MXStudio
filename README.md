# MXStudio · AI Infra 视频工作台

从课程原文、字幕或 B 站课程提炼知识点，制作面向有编程基础的初学者的 1–3 分钟中文动效视频。

[GitLink 仓库](https://www.gitlink.org.cn/p75298136/MXStudio)

## 把工作台交给当前 Agent

MXStudio 已与特定的 Agent 宿主（harness）解耦。任何能运行本机命令、读写任务目录并访问工作台本机 HTTP 端口的宿主，都可以按同一份 Skill 指引领取任务和提交结果，无需安装宿主专用 SDK 或配置 ACP。

用当前 AI 助手打开仓库，告诉它：

> 请读取仓库的 `.agents/skills/mxstudio/SKILL.md`，将 MXStudio 安装到当前助手的技能目录并打开工作台。把完整本机链接发给我。制作期间，请从工作台领取阶段任务，并把结果提交回同一个工作台。

用户在网页输入课程、审核结果或提交修改意见。默认由当前助手使用会话中的模型和工具制作。助手也可以在打开工作台时报告它能实际调用的模型，用户可在网页为后续领取的阶段选择其中一个，由助手委派执行。保持助手会话和工作台服务运行，重新打开会话后可按同一任务编号接续。[Agent 工作入口](AGENTS.md) · [MXStudio Skill](.agents/skills/mxstudio/SKILL.md)

## 安装和启动

准备 Node.js 22 或更高版本、npm、带 libx264 编码器的 FFmpeg 和 ffprobe。首次准备环境时，脚本按锁文件安装 npm 依赖，测试本机浏览器能否实际渲染，并在需要时下载 Chromium。

从源码直接使用，在仓库根目录运行：

```sh
node .agents/skills/mxstudio/scripts/start.mjs --setup --check
node .agents/skills/mxstudio/scripts/start.mjs --open --port 0
```

使用独立发行包，解压后进入含 `SKILL.md` 的 `mxstudio` 目录。执行下面的命令，再运行安装器打印的启动命令。省略 `--skills-dir` 时会安装到 `~/.agents/skills/mxstudio`。

```sh
node scripts/install.mjs --skills-dir "<当前助手的技能父目录>"
```

工作台监听本机回环端口。保持终端进程运行，使用终端显示的完整链接访问网页。同一任务目录已有服务时会复用该连接。[安装说明](.agents/skills/mxstudio/INSTALL.md)

## 第一次使用工作台

- 点「查看演示」了解流程，也可以粘贴样例，选择平台和画幅，点「开始创作」运行真实任务。[《网页缓存入门》课程样例](.agents/skills/mxstudio/references/example-course.md)
- 用自己的课程时，可以粘贴原文、导入字幕或填写 B 站视频链接。字幕需要登录时，按页面提示用哔哩哔哩 App 扫码。从「我的任务」接续已有制作。

依次确认课程内容、选题、研究与计划和口播稿，再审看动态短段和整片。确认整片后，工作台准备视频、封面和平台文案，供运营人员发布。[网页设计参考](https://xixi-ai-infra-workbench.jazzy-tulip-7112.chatgpt.site/)

## 团队日常入口

| 要做什么 | 入口 |
| --- | --- |
| 找任务与分工 | [工作安排 RFC #1](https://www.gitlink.org.cn/p75298136/MXStudio/issues/1)、[Issue列表](https://www.gitlink.org.cn/p75298136/MXStudio/issues) |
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
| 03研究与计划、04口播稿、逐镜分镜设计 | [topic-to-script](.agents/skills/topic-to-script/SKILL.md) |
| 05视觉风格、06制作、07返修 | [script-to-video](.agents/skills/script-to-video/SKILL.md) |
| 07预览验收及各阶段审查 | [review-delivery](.agents/skills/review-delivery/SKILL.md) |
| 08发布包、09发布与沉淀 | [prepare-publication](.agents/skills/prepare-publication/SKILL.md) |
| 上游视频能力 | [Motion Showreel 预览组件和 SGLang Explainer Skill 的固定版本](vendor/README.md) |
| 画面设计、角色动作、配音时间轴 | [mX Studio](.agents/skills/mx-studio/SKILL.md)、[曦曦动作](.agents/skills/xixi-motion/SKILL.md)、[配音匹配](.agents/skills/voice-sync/SKILL.md) |
| 控制台开发 | [接口设计](docs/console-interface.md)、[代码约定](docs/code-conventions.md)、[运行环境](docs/video-runtime.md) |
| 设计依据 | [设计文档](docs/inputs/设计文档.md)、[参考取舍](docs/reference-analysis.md) |

## 曦曦六场景动效库

[审核与调用说明](production/xixi-motion/head-motion-library/README.md) · [制作 Skill](.agents/skills/xixi-motion/SKILL.md)

使用 12 张透明大头表情，提供讲解、帮助记忆、灵感、强调、警告及开场/告别。支持目标位置、尺寸、时长与主视频时间配置，也可导出透明 PNG、WebM、MOV。当前为待审核候选，不包含全身动作或配音。仓库根目录启动静态服务后，打开 `/production/xixi-motion/head-motion-library/` 查看六场景。

## 当前进度与说明

- 已建立共享仓库与工作安排Issue，整理五个中文流程Skill和两份上游视频Skill。共享存储、成员权限及排期待落实。
- 本机工作台支持当前 Agent 领取阶段任务、网页确认、关键帧渲染、Motion 预览与成片材料包。[启动与验证](console/README.md)。
- 第一条视频等待课程输入，暂无口播稿和已验收成片。参考工作台中的演示内容不计入项目成果。
- 设计文档保留为需求快照，分工与进度统一在RFC和对应Issue中维护。
- 原创内容采用 [MIT License](LICENSE)。第三方内容的来源与许可见 [vendor说明](vendor/README.md)，本项目MIT许可不替代或补授第三方授权。
