# 接入与运行

本仓库的 `docs/agent-workbench-api.md` 是 API 的完整契约。安装包内对应路径为 `runtime/docs/agent-workbench-api.md`。

## 启动与故障

`scripts/start.mjs --check` 是只读检查。`--open` 打开含界面令牌的链接。启动时优先复用同一任务目录已在运行的工作台，否则使用指定端口（默认 4173）。使用 Ctrl+C 停止首次启动的服务和它管理的执行进程。

设置 `MXSTUDIO_HERMES_PYTHON` 可指定 Hermes Python 解释器。`XIXI_DATA_DIR` 可指定独立任务存储根目录。源码版和安装版默认使用用户目录的 `.mxstudio/workbench`，ACP 再按执行器分目录。自定义 ACP Agent 可用相同的 `MXSTUDIO_ACP_NAME` 标识其本机存储。

运行失败时查看本机任务 runs/<run_id>/stderr.log。默认 Hermes worker 仅开放文件工具，文件写入限于任务工作目录。显式选择 --permissions full-access 可运行本机制作命令。

## 执行器契约

执行器接收已保存任务、当前阶段、历史确认和反馈，先读仓库 AGENTS.md、workflow.md 及当前阶段 Skill，只写任务 workspace。第 5–8 步按需读取视频制作 Skill。Hermes 工作进程通过 JSONL 返回工具进展及最终结果。可选的进展脚本读取 `XIXI_TASK_ID`、`XIXI_RUN_ID`、`XIXI_RUN_TOKEN`，调用当前执行的事件与结果接口；该令牌不能批准或管理其他任务。后端通过 XIXI_WORKBENCH_URL 注入实际接口地址，不猜测端口。

若 CLI 沙箱不允许 localhost 请求，可把进展按 JSONL 追加到 workspace 的 `agent-progress.jsonl`，字段为 `client_event_id`、`message`；后端轮询读取。默认 Hermes 适配器无需访问 HTTP API 即可返回结构化成果。

最终结果为 `{kind, summary, content, choices, artifacts}`：kind 为 candidate 或 blocked；content 为可审阅的完整中文交付；choices 为选题/风格单选项；artifacts 为 workspace 内相对路径。结果不含批准字段，服务自行分配候选 ID 与 SHA-256，并保存附件快照。返回候选不等于进入下一步。归档 narration、episodes、resources 由交付负责人另行完成，执行器不写任务 workspace 以外的正式目录。

新增执行器需实现 `availability()`、`launch(task)`、`stop(task_id)` 和 `close()`，维护当前 jobs 的 runId 与 token；在执行退出后调用 TaskStore.result/fail。不得让 Agent 提供任意 next_stage。具有 ACP stdio 入口的 Agent 共用内置执行器，具体配置见仓库 `docs/agent-integration.md` 或发行包内 `runtime/docs/agent-integration.md`。

## Motion Showreel

新任务第 7 步由当前 Agent 按 motion-format.md 编写镜头数据，服务在任务的 preview/ 下生成对应该轮次和画幅的原生 Motion Showreel 版本。第 8 步审看已确认工程，第 9 步从审片快照导出材料包。旧任务保留原路径。

## 注意事项

这是单用户本机工具，不是云端多租户服务。HTTP 令牌用于防止跨站写入与混用任务，不是对拥有同一本机账号、文件权限的恶意程序的隔离边界。
