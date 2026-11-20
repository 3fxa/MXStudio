# 其他 Agent 接入 MXStudio

本文面向为 MXStudio 开发执行器或生产 Agent 的团队成员。MXStudio 是课程推广 Agent，目标是把课程内容制作成面向新手的短视频。工作台负责保存任务、展示过程、收集人工确认与反馈；执行器负责运行当前阶段并交付可审阅结果。视频制作使用项目内固定版本的 Motion Showreel。

## 当前可用范围

- 当前产品内置 Codex CLI 阶段执行器。它按阶段启动进程，传入任务、已确认内容和反馈，再收集进展及结构化结果。
- 真实任务的网页聊天使用本机 Codex App Server。每个任务对应一个聊天 thread，与逐阶段执行器是两条独立链路；聊天草稿需要用户通过网页提交返修，才会进入制作流程。
- 本机提供执行进度和结果的 HTTP 接口，以及给工作台界面使用的任务、确认、反馈和事件接口。只监听本机，跨机器协作、其他模型执行器和自动发现尚未实现。
- Claude Code 或团队自建 Agent 需要开发新的执行器适配，再通过实际任务验证；现有服务不会自动发现或调度外部 Agent。

## 任务和人工确认如何流转

1. 用户从工作台创建任务并启动当前阶段。服务记录 `task_id`、阶段、`revision`，为本次运行分配新的 `run_id`。
2. 执行器收到当前任务和阶段，读取已确认的候选、用户选择及返修意见，在该任务工作目录内生产结果。
3. 执行器实时回传可展示的真实进度；结束时提交 `candidate` 或 `blocked`。候选由服务分配 ID、计算哈希并保存附件快照。
4. 候选进入 `waiting`。用户在工作台确认对应的 `candidate_id` 和 `sha256` 后，服务推进到下一阶段。`blocked` 进入失败状态，等待处理或重试。
5. 用户提交返修时，服务验证 `run_id` 和 `revision`，停止当前执行，清除目标阶段及之后的确认，并从目标阶段重新执行。旧运行的迟到结果不应覆盖新结果。

任务的九个内部阶段依次为课程输入、选题、研究与计划、口播稿、选择风格、生成与确认关键帧、视频制作、预览与修改、材料包。界面将第 5–8 步集中在视频制作区，但每个阶段的审核仍独立进行。平台发布由运营人员负责。

## 开发执行器适配

入口在 `console/scripts/agent-api.mjs` 的 `createAgentApi`，支持通过 `runnerFactory(store)` 注入执行器。生产启动目前默认创建 `CodexRunner`，新执行器需要修改装配和配置，并实现与它相同的行为：

| 接口或属性 | 约定 |
| --- | --- |
| `availability()` | 返回执行器 ID、是否可用及可选版本信息。可用不等于登录或额度已验证。 |
| `launch(task)` | 异步启动当前 `task.run_id`，传递任务上下文，维护运行句柄并最终提交结果或失败。 |
| `jobs` | 以 task ID 映射当前运行，包含 `runId` 和随机 `token`，用于 Agent HTTP 回传鉴权。 |
| `stop(taskId)` | 停止被管理的当前运行及子进程，等待其结束，避免返修后旧结果写入。 |
| `close()` | 关闭工作台时停止该执行器管理的任务。 |

`launch(task)` 接收完整 task 对象。执行器应明确向 Agent 传入当前阶段、课程请求、平台和画幅、已确认候选及选择、反馈、工作目录和本次运行标识。运行令牌不能读取任务上下文，输入需由适配器主动提供。当前 Codex 提示词的实际内容可参考 `makePrompt`，不可假定所有字段都由环境变量注入。为新执行器实现自己的认证与输出解析；不要把一个模型 CLI 的参数直接套给另一个。

Codex 执行器目前向受管理的子进程注入 `XIXI_TASK_ID`、`XIXI_RUN_ID`、`XIXI_RUN_TOKEN` 和 `XIXI_WORKBENCH_URL`。新适配器若沿用这些约定，需要负责生成、登记、传递和撤销每轮 token。令牌只用于当前运行的回传接口，不能用于网页确认。任务状态由服务管理，不由 Agent 自行设置下一阶段。

## 进度与结果

由已接入的受管理进程调用以下接口；`$XIXI_WORKBENCH_URL` 是服务注入的本机地址，不带末尾斜杠。不要打印或分享 token。下面的调用仅适用于运行环境允许访问本机服务的情况：

```sh
curl --fail-with-body -X POST \
  "$XIXI_WORKBENCH_URL/api/tasks/$XIXI_TASK_ID/runs/$XIXI_RUN_ID/events" \
  -H "Authorization: Bearer $XIXI_RUN_TOKEN" -H 'Content-Type: application/json' \
  --data '{"client_event_id":"research-1","message":"正在整理课程中的知识点"}'
```

同一 run 的 `client_event_id` 必须唯一；同 ID 同内容重试会去重，同 ID 不同内容会返回 409。单次进度最多 4000 字符，每轮最多 2000 条。已结束或过期的运行不能继续提交进度。

完成文字阶段时，受管理执行器可以提交下列结构，或像现有 Codex 适配器一样在进程结束时由适配器调用 `TaskStore.result`。这两种方式必须由适配器协调，只选择一个完成路径：

```json
{
  "kind": "candidate",
  "summary": "研究计划已准备好，等待审阅",
  "content": "这里填写完整、可供运营人员审阅的内容。",
  "choices": [],
  "artifacts": ["research.md"]
}
```

对应 HTTP 方法为 `POST /api/tasks/{task_id}/runs/{run_id}/result`，使用同一 Bearer token 和 JSON 请求体。`summary`、`content` 必须为非空字符串；`choices` 最多 12 个且不得重复；`artifacts` 是任务 workspace 内的相对路径。附件最多 30 个，单个上限 64 MB、合计上限 256 MB，路径不能越界或穿越符号链接。`kind: blocked` 同样提供 `summary` 和 `content`，说明阻塞及所需输入。不要在结果里放凭据或内部推理。

标准 Codex 执行器也可轮询 workspace 中的 `agent-progress.jsonl`，每行写一个 `{"client_event_id":"唯一编号","message":"真实进度"}`。当模型沙箱不能连接 localhost 时可用这个路径；它是 Codex 执行器的文件约定，新执行器需自行实现相应读取，不能假设服务会替所有执行器监听文件。

## 视频和预览接入

第 5 步提交至少三个风格选项及同序图片，第 6 步提交至少两张不同的本片关键帧。第 6 步的 SVG 需要先由执行器调用制作器渲染，直接 HTTP 提交 SVG 不经过该过程；也可以直接提供满足校验的 PNG/JPG。第 7 步根据已确认内容生成各画幅的 Motion 工程；第 8 步生成最终预览，第 9 步输出材料包。工程格式见 [Motion 镜头格式](../console/scripts/motion-format.md)。

第 7–9 步要求本机制作器完成渲染并向 `TaskStore.result` 提供内部 `media` 校验信息。Agent 的 HTTP result 接口没有 `media` 参数，因此直接 POST 候选不足以完成这些阶段。新执行器必须适配当前 `codex-runner.mjs` 的制作器调用、版本和校验流程，再进行端到端验证。需要逐镜呈现进展时应发布真实 Motion 产物，不能仅发送文字进度冒充预览。

## 给协作者的验收与限制

接入前先运行 `cd console && npm run check && npm test`。新适配器还应使用隔离任务实测一次候选、人工确认、续跑、返修、取消及迟到结果，并在目标运行环境验证登录、流式输出与视频制作；固定回复夹具不等于真实模型验证。

该服务是本机单用户工具，不是跨机器任务总线，也不是同一操作系统账号内恶意进程的安全隔离。不要将本地令牌、登录凭据或用户私有素材提交到仓库或发送到其他平台。团队共享、Issue 同步、平台发布和多 Agent 调度需要另行设计与授权。

具体路由、确认请求体、反馈请求体和 SSE 续传见 [本机工作台接口](agent-workbench-api.md)；团队职责与交接方式见 [Agent 协作说明](agent-collaboration.md)。代码和测试是当前实现的依据，接口变更时同步更新这些文档。
