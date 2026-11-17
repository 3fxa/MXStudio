# 仓库架构

日常制作只需要三个位置：

| 目录 | 用途 |
| --- | --- |
| `narration/` | 口播稿 |
| `episodes/` | 视频 |
| `resources/` | 可复用素材与思路 |

例如口播 `narration/ep-001.md`，对应成片 `episodes/ep-001-v1.mp4`。复用材料按主题放resources。

项目支持文件仍放在 `.agents/skills/`（中文Skill）、`vendor/`（上游原件）、`docs/`（说明与模板）、`console/`（控制台开发）。

## 任务与制作

工作安排见 [RFC #1](https://www.gitlink.org.cn/p75298136/xixi-ai-infra/issues/1)。选题、计划、确认、交接和发布结果记在对应Issue；制作工程使用工具自己的工作目录，并在Issue留入口。可修改工程随交付保留，值得复用的模板再放resources。

九步创作顺序见 [制作流程](workflow.md)。控制台规划读取任务、口播、视频和复用材料，接口见 [设计草案](console-interface.md)。

## 当前状态与注意事项

控制台已有本机网页演示与文档只读入口，正式AI执行、平台发布及共享状态仍待接通；正式视频等待课程输入。目录按实际内容增加；episodes只存视频及一份导航README，不预建每期资料树。大媒体可存共享网盘，在任务或视频索引留可访问链接。
