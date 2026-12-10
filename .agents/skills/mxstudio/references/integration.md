# 工作台接入与任务接续

使用发行包时可查看 `runtime/docs/agent-workbench-api.md` 了解本机接口。在源码中对应的文档为 `docs/agent-workbench-api.md`。

## 连接与状态

服务监听本机回环地址。用启动器返回的完整链接打开网页。同一任务目录的重复启动会复用服务。首次启动的服务可用 Ctrl+C 停止。设置 `XIXI_DATA_DIR` 后，工作台和 `scripts/host.mjs` 必须使用同一个任务目录。

`list` 列出任务。`read <task_id>` 立即查询状态及可领取的阶段，`wait <task_id>` 在有新阶段或任务结束时返回，等待时限为 45 秒。工作台重启中断的任务可在网页内重试，Agent 重新获取本轮的 `run_id` 与输入。

## 模型注册与执行

启动器用 `POST /api/host/models/register` 发送本次宿主确认的 `current_model`（未知用 `null`）及可执行的 `models` 字符串数组。在网页读取 `GET /api/host/models` 查看这些信息。网页用 `POST /api/host/models` 设置 `selected_model`，用 `null` 表示继承当前模型。新启动和复用端口都会注册本次会话的能力。

每个 run 首次领取后，`stage.model` 固定为该轮选项。值为 `null` 时使用当前会话；值为 ID 时，将该值作为宿主执行工具的模型参数，委派本轮提示、工作目录和交付约束，等待执行结束并核实成果。宿主不可用或调用失败时按阶段 schema 报告 `blocked`，说明原因。

## 提交本轮结果

领取阶段后在给定的 `workspace` 内创作并校对附件，依照本轮的 `schema` 生成结果 JSON。结果包括 `kind`、`summary`、`content`、`choices`、`artifacts`。选题阶段还要求与选项顺序一致的 `choice_details`。附件使用相对于本轮工作目录的路径。无法完成时，按 schema 提交 `blocked` 并写明所缺资料。

`submit <task_id> <run_id> <结果文件路径> [--model <实际模型 ID>]` 提交本轮结果。指定模型成功执行时必须提供实际模型 ID，继承且模型未知时省略。工作台冻结附件，生成预览并保存候选版本。用户在网页确认候选或提供返修意见。若提交响应中断，先查询原任务状态再继续；过期的 run_id 会被拒绝。

## 预览与交付

第 6 步按确认口播生成动态短段。第 7 步沿用确认的工程扩展成片，第 8 步审看最终预览。确认后可领取 MP4、封面和平台文案。
