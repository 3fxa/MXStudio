# 控制台输入输出

控制台代码集中在 [console](../console/README.md)。现有网页已迁入九步导航、口播编辑、反馈、多平台/画幅、发布包及数据复盘演示，并接入本机Motion Showreel预览。真实AI执行、GitLink状态回填、平台发布和统计仍待实现。

## 资料入口

| 内容 | 正式位置 |
| --- | --- |
| 任务、选题、计划、确认与发布结果 | GitLink Issue |
| 口播 | `narration/<视频ID>.md` |
| 视频 | `episodes/<视频ID>-v1.mp4` 或视频索引中的共享链接 |
| 素材与复用经验 | `resources/` |
| 制作工程 | 工具工作目录，入口记录在Issue |

## 已实现的本机接口

Node服务仅绑定127.0.0.1，校验Host和Origin，不提供远程登录或团队数据服务。

| 请求 | 行为 |
| --- | --- |
| `GET /api/repository` | 列出 `narration/` 的Markdown原稿与相对路径、SHA-256，排除README |
| `GET /api/repository/file?path=narration/ep-001.md` | 只读返回原稿与版本，JSON包含 `schema_version`、`path`、`sha256`、`content` |
| `GET /repository/docs/workflow.md` | 以纯文本查看允许范围内的仓库Markdown资料 |
| `GET /__workbench/runtime?...` | 为任务、输入版本、主题、风格与画幅创建独立Motion预览工程，返回同源代理入口 |
| `/__motion-runtime/<id>/…` | 代理仓库固定的原生Motion编辑器API、素材和下载 |

文档范围仅限根README/CONTRIBUTING/LICENSE以及 `docs/`、`narration/`、`episodes/`、`resources/` 下的Markdown。拒绝路径穿越、符号链接及超大文件；没有通用文件写入接口。

本机工程生成在被Git忽略的 `console/.runtime/`。前端JSON下载和浏览器状态包含 `schema_version`，使用snake_case；字段包括 `task_id`、`input_version`、`revision`、`publish_platforms`、`output_formats` 和具体输出规格。上游Motion接口保留原生session协议，以CSRF token保护写操作。

## 输入版本与演示状态

- 页面载入原稿时记录路径与SHA-256；页面改稿标为本地草稿，不覆盖 `narration/`。
- 主题、口播、风格或画幅变化会使受影响下游演示状态失效；任务与输入版本隔离本机工程，旧结果不会回填到新工作区。
- 视频意见附版本、画幅、关键帧及时间位置。浏览器中的“确认”只作演示，不写GitLink正式批准记录。
- 浏览器状态与意见不在团队间同步，交接时下载记录并人工关联Issue。

## 待接通的执行请求

一次真实制作仍需视频编号、任务链接、输入稿件与版本、所选工具、风格与画幅、工作目录和输出位置。执行结果应返回视频与可编辑工程入口、实际检查和错误信息；修改意见附对应视频版本及时间点。

[Motion请求](examples/video-job/motion-request.json)与[SGLang请求](examples/video-job/sglang-request.json)仍是样片输入格式参考，当前控制台不会消费它们执行正式任务。正式 `narration_path` 指向独立口播稿，`brief_path` 指向工具工作目录内说明；路径按仓库或明确的运行目录解释。

后续接入AI执行器、TTS、发布及数据源时，需继续核对任务身份、输入哈希、失败重试与过期结果。发布操作遵循具体授权，凭据不写入请求或仓库。文件存在、界面进度完成和模拟发布不能作为正式交付证据；验收后按 [制作流程](workflow.md) 更新Issue和视频索引。
