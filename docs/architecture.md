# 仓库架构

正式制作成果只分三类：

| 目录 | 用途 |
| --- | --- |
| `narration/` | 口播稿，如 ep-001.md |
| `episodes/` | 视频，如 ep-001-v1.mp4；README 索引最新验收版 |
| `resources/` | 可复用图片、音效、动画、风格与讲解思路 |

支持文件放 `.agents/skills/`（六个项目 Skill）、`vendor/`（两份固定上游 Skill）、`console/`（本机应用）、`docs/`（流程、接口与模板）。

## 一次任务如何流动

用户在网页输入任务 → 服务保存状态 → Codex 执行当前阶段 Skill → workspace 产出候选 → 网页审阅确认 → 服务启动下一步。

- `agent-api.mjs` 接收任务、确认和反馈，推送事件。
- `agent-store.mjs` 保存阶段、候选、版本与确认，处理返修失效。
- `codex-runner.mjs` 传入任务上下文及阶段 Skill，启动独立 CLI，收集进展和结果。
- 视频阶段在任务 `workspace/motion/` 制作，由 Motion 显示已自查并发布的预览。

临时数据默认在 `console/.runtime/agent/`，不进入 Git。同一任务复用工作目录，每次执行另有 run_id；候选附件保存独立快照。详细契约见 [实际接口](agent-workbench-api.md)。

## 从本机到团队

候选通过后，交付负责人将口播、成片和复用材料归档到三个正式目录。完整工程沿用制作目录或共享存储，在 Issue 留入口。

选题、计划、分工、团队确认和发布结果记在对应 Issue；[RFC #1](https://www.gitlink.org.cn/p75298136/xixi-ai-infra/issues/1) 管整体安排，[九步流程](workflow.md) 管制作交接。

## 当前限制

首页 / 是真实本机工作流，/index.html 保留原型。自动成片导出、平台发布、Issue 同步和跨机器共享尚未接通。episodes 只存视频和索引，不预建每期资料树；本机临时目录不作为唯一交付副本。
