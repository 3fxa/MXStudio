# MXStudio · 课程推广 Agent

MXStudio 帮助课程运营团队把已有课程做成面向新手的短视频。每条视频讲清一个知识点，引导感兴趣的观众继续学习完整课程。

你可以提供课程视频、文档或代码仓库。MXStudio 会从资料中提炼选题、撰写口播稿、制作动画，并准备封面和发布文案。你可以在工作台里选题、改稿、预览镜头，确认后导出 MP4 和可编辑工程。

**[在小红书观看 MXStudio 制作的成片](https://www.xiaohongshu.com/explore/6b1950bd000000001203c697?xsec_token=AB_rOGTUklwhfv18dHHvk-D-Oh_JXX2VVtmZZL5owwy_c=&xsec_source=pc_search)**（可能需要登录）

## 快速开始

目前已适配 **Codex** 和 **Hermes**，也欢迎用其他 AI 助手试试。

首次使用，把下面这段话复制给助手，让它按[安装说明](docs/install.md)完成配置。

```text
帮我安装这个仓库里的 MXStudio，配好运行环境并打开工作台。
https://www.gitlink.org.cn/p75298136/MXStudio
```

以后只要说「帮我打开 MXStudio 工作台」。

## 制作第一条视频

用[《网页缓存入门》样例](docs/example-course.md)做一条 8 秒的无声字幕动画，就能体验从选题到导出的完整流程。

1. **输入资料**。将样例全文粘贴到「资料输入」，点击「整理资料」，查看整理好的内容大纲和总结。
2. **选择一个问题**。从候选选题中挑一个，例如「缓存过期后，浏览器还要重新下载整个文件吗？」点击「下一步」生成口播稿。
3. **确认文稿**。检查讲解是否准确，按需要修改措辞。已有完整稿件时，也可以直接从左侧「口播稿」开始。
4. **预览与返修**。进入「视频制作」，先看关键镜头，再看整片。需要修改时，指出具体镜头和时间，例如「第 2 镜收到 304 响应后，请高亮浏览器里的本地副本」。
5. **导出成片**。确认画面和字幕后导出 MP4 和可编辑工程。需要发布时，在「发布材料」查看封面和平台文案。

换成自己的课程时，可以粘贴视频链接、仓库地址或上传文件。中途离开后，从「我的任务」继续制作。需要配音时，请先准备[配音环境或录音](skills/sync-narration-audio/references/workbench.md)。

## 参与贡献

欢迎分享课程案例、补充教程、改进制作 Skill，或参与工作台开发。

- **分享案例或建议**。在 [GitLink Issues](https://www.gitlink.org.cn/p75298136/MXStudio/issues) 中介绍你用的课程资料、想讲的知识点和实际效果，也可以附上成片链接。
- **提交文档或代码**。先查找或新建相关 Issue，Fork 仓库后在独立分支修改，按改动范围验证，再提交 Pull Request，附上关联 Issue 和验证结果。详见[开发与协作](docs/development.md)和[工作台 API](docs/workbench-api.md)。

## 使用反馈

哪一步让你犹豫了？哪段讲解不够清楚？欢迎把使用体验写进 [Issue](https://www.gitlink.org.cn/p75298136/MXStudio/issues)。如果遇到故障，请附上使用的助手、操作步骤、预期结果和实际现象，方便我们复现。

## 许可

项目原创内容采用 [MIT License](LICENSE)。第三方素材和组件的来源与许可见 [vendor 说明](vendor/README.md)。
