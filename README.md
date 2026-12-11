# MXStudio · AI Infra 视频工作台

从课程原文、字幕或 B 站课程提炼知识点，制作面向有编程基础的初学者的 1–3 分钟中文动效视频。

[GitLink 仓库](https://www.gitlink.org.cn/p75298136/MXStudio)

## 启动工作台

在仓库根目录运行。首次使用需要 Node.js 22 或更高版本、npm、FFmpeg 和 ffprobe。

```sh
node start.mjs --setup --check
node start.mjs --background --open --port 0
```

以后打开工作台只需第二条命令。工作台在后台运行，打开的网页里可从「我的任务」接续制作。使用 AI 助手制作时，让它读取根目录的 [SKILL.md](SKILL.md)，从同一个工作台领取任务并提交结果。[安装到助手的说明](INSTALL.md)

## 目录

| 位置 | 内容 |
| --- | --- |
| `console/` | 网页工作台、任务服务、视频渲染和测试 |
| `skills/` | 八个制作子 Skill 及其配套素材 |
| `scripts/` | 安装、启动和 Agent 领取任务的命令 |
| `docs/` | 课程样例、操作说明、接口及团队归档 |
| `vendor/` | 固定版本的预览组件与许可 |

## 第一次使用工作台

- 点「查看演示」了解流程，也可以粘贴样例，选择平台和画幅，点「开始创作」运行真实任务。[《网页缓存入门》课程样例](docs/example-course.md)
- 用自己的课程时，可以粘贴原文、导入字幕或填写 B 站视频链接。字幕需要登录时，按页面提示用哔哩哔哩 App 扫码。从「我的任务」接续已有制作。

依次确认课程内容、选题、研究与计划和口播稿，再审看动态短段和整片。确认整片后，工作台准备视频、封面和平台文案，供运营人员发布。[网页设计参考](https://xixi-ai-infra-workbench.jazzy-tulip-7112.chatgpt.site/)

## 制作与开发资料

工作台的八个子 Skill 放在同一个主 Skill 下。选题、分镜、角色、配音、审片和发布材料均由主 Skill 按阶段引用。角色动效库和配音脚本随对应子 Skill 提供。[阶段与子 Skill 对照表](SKILL.md#按阶段读取子-skill)

| 用途 | 入口 |
| --- | --- |
| 运行、开发与验证工作台 | [控制台](console/README.md) · [仓库架构](docs/architecture.md) · [本机接口](docs/agent-workbench-api.md) |
| 制作与交接 | [制作流程](docs/workflow.md) · [协作约定](CONTRIBUTING.md) · [工作安排](https://www.gitlink.org.cn/p75298136/MXStudio/issues/1) |
| 查找制作成果 | [视频索引与团队归档](docs/deliverables.md) |
| 查看角色六场景与复用方式 | [角色动效库](skills/animate-character/README.md) |

## 当前进度与说明

- 已建立共享仓库与工作安排Issue，将八个制作子 Skill 接入统一入口，并固定工作台所用的 Motion Showreel 预览组件版本。共享存储、成员权限及排期待落实。
- 本机工作台支持当前 Agent 领取阶段任务、网页确认、关键帧渲染、Motion 预览与成片材料包。[启动与验证](console/README.md)。
- 第一条视频等待课程输入，暂无口播稿和已验收成片。参考工作台中的演示内容不计入项目成果。
- 设计文档保留为需求快照，分工与进度统一在RFC和对应Issue中维护。
- 原创内容采用 [MIT License](LICENSE)。第三方内容的来源与许可见 [vendor说明](vendor/README.md)，本项目MIT许可不替代或补授第三方授权。
