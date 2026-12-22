# MXStudio · AI Infra 视频工作台

从代码仓库、文档、视频和其他资料中提炼知识点，制作面向有编程基础的初学者的 1–3 分钟中文动效视频。

[GitLink 仓库](https://www.gitlink.org.cn/p75298136/MXStudio)

## 启动工作台

在仓库根目录运行。首次使用需要 Node.js 22 或更高版本、npm、FFmpeg 和 ffprobe。

```sh
node start.mjs --setup --check
node start.mjs --background --open --port 0
```

以后打开工作台只需第二条命令。Agent 在本机启动或复用工作台时，会用这台电脑的系统默认浏览器打开网页，可工作台自动将这两项交给新的选题 Agent，选好题目后再继续。仅需后台服务时将 `--open` 换成 `--no-open`。[安装到助手的说明](docs/install.md)

### 让 Luna 从口播稿开始制作

本机已登录 Codex CLI 且可使用 `gpt-6-luna` 时，用以下命令开启自动执行。

```sh
node start.mjs --background --open --port 0 --luna
```

打开启动器给出的页面，点「口播稿」导入完整稿件，保存后点「下一步」。默认先确认三个可独立播放的关键镜头，再审核成片。可在预览下方指出镜号、时间或台词，返修会保留历史版本。成片确认后导出 MP4 和可编辑工程。配音需准备[声音环境或同稿录音与时间戳](skills/sync-narration-audio/references/workbench.md)。

Luna 可调用[八类教学镜头和绘图组件](console/scripts/storyboard-format.md)，也可以在单镜叠加动画或编写完整场景。已确认的分镜、配色、自编模块与曦曦素材随工程保留。

## 从哪里开始

| 你要做什么 | 入口 |
| --- | --- |
| 使用工作台 | [安装与启动](docs/install.md) · [课程样例](docs/example-course.md) |
| 了解制作步骤或查成品 | [制作流程](docs/workflow.md) · [成果归档](docs/deliverables.md) |
| 让 Codex 操作工作台 | [SKILL.md](SKILL.md) · [Codex 接入](docs/agent-integration.md) |
| 让 Codex 修改仓库 | [AGENTS.md](AGENTS.md) |
| 开发、测试或维护工作台 | [开发与协作](docs/development.md) · [工作台 API](docs/workbench-api.md) |

## 目录

| 位置 | 内容 |
| --- | --- |
| `console/` | 网页工作台、任务服务、视频渲染和测试 |
| `skills/` | 八个制作子 Skill 及其配套素材 |
| `scripts/` | 安装、启动和 Agent 领取任务的命令 |
| `docs/` | 课程样例、操作说明、接口及团队归档 |
| `vendor/` | 固定版本的预览组件与许可 |

## 第一次使用工作台

- 点「查看演示」了解流程。要开始真实任务，可以在左侧「资料输入」粘贴样例，点击「整理资料」。[《网页缓存入门》课程样例](docs/example-course.md)
- 粘贴 GitHub、GitLab 等仓库地址、视频链接或文本，也可以添加原始文件。资料整理 Agent 可按提示调用 B 站 AI 字幕接口，需要登录时扫码。
- 查看「内容大纲」和「内容总结」。视频、音频与字幕的第二项为「内容逐字稿」。从「我的任务」接续制作。

已有口播稿时可直接从左侧「口播稿」进入。保存或生成的结果会留在当前步骤，按需点击「下一步」继续。「视频制作」页可直接播放整片预览。「发布材料」页集中提供 MP4、可编辑工程、封面和平台文案。

## 当前进度与说明

- 已建立共享仓库与工作安排Issue，将八个制作子 Skill 接入统一入口，并固定工作台所用的 Motion Showreel 预览组件版本。共享存储、成员权限及排期待落实。
- 本机工作台支持当前 Agent 领取阶段任务、网页确认、关键帧渲染、Motion 预览与成片材料包。[启动与验证](console/README.md)。
- 第一条视频等待课程输入，暂无口播稿和已验收成片。参考工作台中的演示内容不计入项目成果。
- 设计与调研记录保存在源码的 `docs/archive/`。分工与进度由团队在 Issue 维护。[工作安排](https://www.gitlink.org.cn/p75298136/MXStudio/issues/1)
- 原创内容采用 [MIT License](LICENSE)。第三方内容的来源与许可见 [vendor说明](vendor/README.md)，本项目MIT许可不替代或补授第三方授权。
