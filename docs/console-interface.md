# 控制台输入输出

启动见 [console](../console/README.md)，九步内容见 [制作流程](workflow.md)。当前服务有两个页面，状态与能力分别如下。

| 入口 | 输入与输出 | 状态保存 |
| --- | --- | --- |
| `/` 真实任务页 | 任务原文、平台、画幅 → Codex 当前阶段候选、附件和进展；支持确认与返修 | 本机数据目录，候选与确认持久化 |
| `/index.html` 演示页 | 九步原型、口播只读载入、示例 Motion 动画、演示发布与统计 | 当前浏览器 localStorage；可下载记录 |

## 真实任务接口

创建任务使用 `request`、`platforms`、`formats` 和 `provider: codex`。视频编号、课程材料和对应 Issue 可以写在 request 中。

服务提供任务创建/启动、SSE 进展、候选确认、返修、取消、附件下载及 Motion 只读窗口。执行器接收当前阶段、确认历史、反馈和 workspace，按对应 Skill 返回 `kind / summary / content / choices / artifacts`。

完整路由、字段、认证与错误处理统一在 [Agent 工作台 API](agent-workbench-api.md)，不在此重复维护。

## 原型与仓库资料接口

| 请求 | 用途 |
| --- | --- |
| `GET /api/repository` | 列出 narration 的 Markdown 原稿、相对路径和 SHA-256 |
| `GET /api/repository/file?path=narration/ep-001.md` | 只读获取原稿 |
| `GET /repository/docs/workflow.md` | 查看允许范围内的仓库 Markdown |
| `GET /__workbench/runtime?...` | 为原型的任务和输入版本创建示例 Motion 工程 |
| `/__motion-runtime/<id>/…` | 代理原型的 Motion 编辑器与下载 |

原型中改稿不会覆盖仓库原件，修改主题、口播、风格或画幅会使下游演示状态失效。示例工程与真实任务的 `workspace/motion/` 分开。

## 文件交接

正式口播放 narration，视频放 episodes，复用材料放 resources。真实执行的草稿、封面和工程先在任务 workspace；成员验收后归档，并在 Issue 留工程入口及确认版本。

[Motion 请求](examples/video-job/motion-request.json) 与 [SGLang 请求](examples/video-job/sglang-request.json) 是独立样片输入示例，当前创建任务 API 不直接消费这两份格式。

## 当前限制

本机确认不会自动写入 GitLink，原型确认仅为演示。服务仅供本机使用，自动 MP4 导出、平台发布和统计采集尚未接通；不能把进度、预览或示例数据当作已交付成片与发布回执。大视频通过可访问共享链接交接，凭据不写入请求或仓库。
