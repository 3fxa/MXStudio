# 接入与运行

本仓库的 `docs/agent-workbench-api.md` 是 API 的完整契约。安装包内对应路径为 `runtime/docs/agent-workbench-api.md`。

## 启动与故障

`scripts/start.mjs --check` 是只读检查；`--open` 启动服务并用系统浏览器打开含界面令牌的 URL。默认端口4173，冲突时换端口；同一数据目录禁止同时开两个服务。使用 Ctrl+C 停止服务和它管理的执行进程。

`XIXI_CODEX_BIN` 可指向已安装的 Codex CLI 可执行文件。`XIXI_DATA_DIR` 可改任务存储目录，不要选公开目录。命令执行采用参数数组，不拼接用户输入。模型由本机 Codex 配置决定，服务不收集 API key，也不内置模型订阅。

缺少 Codex、未登录、额度或网络不可用，会显示执行失败并保留任务；不会返回演示答案。原始错误仅保存在本机任务 `runs/<run_id>/stderr.log`，分享诊断前检查敏感信息。默认 `--permissions workspace` 对应 workspace-write；已获用户授权时可显式选择 `--permissions full-access`，对应当前OS账号的完整权限。两者均使用 never 命令审批，不会在后台等权限弹窗，也不会因失败自动放宽。macOS使用Seatbelt；Windows需先完成本机沙箱初始化，exe或npm JS入口由启动器识别；WSL使用Linux环境。具体运行模式写入 `runs/<run_id>/execution.json`，不继承桌面聊天授权。

## 执行器契约

执行器接收已保存任务、当前阶段、历史确认和反馈，先读仓库 AGENTS.md、workflow.md 及当前阶段 Skill，只写任务 workspace。01–02 使用 course-to-topics，03–04 使用 topic-to-script，05–06 使用 script-to-video，07 使用 review-delivery 并按需返修，08–09 使用 prepare-publication。打包脚本同时包含这些 Skill 及其 references。Codex 默认通过 `--json` 的进展事件和 `--output-schema` 的最终结果接入。可选的进展脚本读取 `XIXI_TASK_ID`、`XIXI_RUN_ID`、`XIXI_RUN_TOKEN`，调用当前执行的事件与结果接口；该令牌不能批准或管理其他任务。后端通过 XIXI_WORKBENCH_URL 注入实际接口地址，不猜测端口。

若 CLI 沙箱不允许 localhost 请求，可把进展按 JSONL 追加到 workspace 的 `agent-progress.jsonl`，字段为 `client_event_id`、`message`；后端轮询读取。默认 Codex 适配器无需访问 HTTP API 即可返回结构化成果。

最终结果为 `{kind, summary, content, choices, artifacts}`：kind 为 candidate 或 blocked；content 为可审阅的完整中文交付；choices 为选题/风格单选项；artifacts 为 workspace 内相对路径。结果不含批准字段，服务自行分配候选 ID 与 SHA-256，并保存附件快照。返回候选不等于进入下一步。归档 narration、episodes、resources 由交付负责人另行完成，执行器不写任务 workspace 以外的正式目录。

新增执行器需实现 `availability()`、`launch(task)`、`stop(task_id)` 和 `close()`，维护当前 jobs 的 runId 与 token；在执行退出后调用 TaskStore.result/fail。不得让 Agent 提供任意 next_stage。Claude Code 需要另行实现、验证其认证和输出适配，不直接套用 Codex 参数。

## Motion Showreel

服务使用 vendor 中 createProgressServer 打开独立源的只读窗口。制作端在 workspace/motion 中调用原版 progress.mjs。源码写入不直接热重载；完成自查且 --publish 成功的版本才出现。最终版仍为只读，不能绕过工作台批准导出。候选记录最新 motion_revision；反馈需填写正在查看的具体版本，旧镜头不能自动当作当前版本。

## 注意事项

这是单用户本机工具，不是云端多租户服务。HTTP 令牌用于防止跨站写入与混用任务，不是对拥有同一本机账号、文件权限的恶意程序的隔离边界。
