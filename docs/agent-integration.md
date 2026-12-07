# 其他 Agent 接入 MXStudio

本文面向为 MXStudio 开发执行器或生产 Agent 的团队成员。MXStudio 是课程推广 Agent，目标是把课程内容制作成面向新手的短视频。工作台负责保存任务、展示过程、收集人工确认与反馈；执行器负责运行当前阶段并交付可审阅结果。Hermes 和 Codex ACP 都使用项目内的 `mx-studio` Skill 生成视频，制作进度和可播放镜头显示在 Motion Showreel 预览框中。

## 当前可用范围

Hermes SDK 的各阶段及工作台对话使用 Hermes 可用的工具集，并遵循 Hermes 全局禁用项、依赖和服务凭据。记忆、上下文文件与历史工具遵循 Hermes 本身的配置；工作台任务资料和本任务对话仍会传入。文件工具的写入根目录是当前任务，终端和其他工具遵循 Hermes 自身权限，不能视为操作系统沙箱。启用外部工具不代表授权发布或推进阶段。

Hermes Runs 的工具集、记忆和上下文由网关配置管理。每轮使用独立的工作台会话；已有记忆和历史是否可用由网关配置决定。

- 工作台默认使用 Hermes SDK，可选择 Hermes Runs 或标准 ACP 阶段执行器。它按阶段启动进程，传入任务、已确认内容和反馈，再收集进展及结构化结果。
- 本机服务保留聊天 API，使用 Hermes SDK 并按任务保存会话号和消息；它与逐阶段执行器是两条独立链路，当前网页通过「提出修改」提交返修意见。
- 本机提供执行进度和结果的 HTTP 接口，以及给工作台界面使用的任务、确认、反馈和事件接口。只监听本机。启用 Hermes Runs 时，九个阶段均使用原生插件。
- 提供 ACP stdio 入口的 Agent 可以直接使用下列配置。每个工作台实例选择一个阶段执行器。

## 用 ACP 接入其他 Agent

工作台作为 Agent Client Protocol 客户端，为每个阶段启动一个本机进程。它经标准输入输出协商协议版本，用 `session/new` 提供任务工作目录，再用 `session/prompt` 发送当前阶段的制作 Skill、已确认版本、反馈及交付格式。Agent 使用自己的登录、模型和工具配置。用户在网页确认候选后，工作台才会启动下一阶段。

在 PowerShell 中从仓库根目录启动 OpenCode：

```powershell
$env:MXSTUDIO_RUNNER = 'acp'
$env:MXSTUDIO_ACP_COMMAND = 'opencode'
$env:MXSTUDIO_ACP_ARGS = '["acp"]'
$env:MXSTUDIO_ACP_NAME = 'OpenCode'
node .agents/skills/mxstudio/scripts/start.mjs --setup
node .agents/skills/mxstudio/scripts/start.mjs --open
```

Windows 的 npm 安装可能只在 PATH 上提供 `.cmd` / `.ps1` 启动器。此时把 `MXSTUDIO_ACP_COMMAND` 指向安装包实际的 `opencode.exe`。对于 JavaScript 入口，用 `node` 作命令，将脚本的绝对路径列为参数数组的第一项。命令和参数分别传给进程；有空格的路径直接填入单项参数。Linux/macOS 可用 `export` 设置同名变量。独立发行包在包目录运行 `node scripts/start.mjs`。

| 已安装的 Agent 或入口 | 命令 | 参数数组 |
| --- | --- | --- |
| OpenCode | `opencode` | `["acp"]` |
| Hermes | `hermes` | `["acp"]` |
| Codex 的 ACP 适配器 | `codex-acp` | `[]` |
| Claude Agent 的 ACP 适配器 | `claude-agent-acp` | `[]` |

Codex、Claude Code 需先按各自 ACP 适配器的安装说明取得可执行入口。WorkBuddy 有可验证的 ACP stdio 命令后，也可使用同一配置；安装 Skill 本身只提供工作方法。[ACP Agent 目录](https://agentclientprotocol.com/get-started/agents) · [OpenCode ACP](https://opencode.ai/docs/acp/) · [Hermes ACP](https://hermes-agent.nousresearch.com/docs/user-guide/features/acp)

`--check` 用 `initialize` 检查协议握手；创建会话与模型调用在实际任务中验证。使用网关版 Hermes 时，`session/new` 还需要该 profile 的网关可用。`MXSTUDIO_ACP_MODE` 可选择 Agent 在新会话中声明的 mode ID。`MXSTUDIO_ACP_CONNECT_TIMEOUT_MS` 默认 60000，可设为 1000 至 120000 毫秒；创建会话也计入阶段总时限。工作台按收到的工具调用和 `MXSTUDIO_STAGE_TIMEOUT_MS` 控制预算。模型内部请求次数由 Agent 管理。

工作台通过 `session/update` 显示工具类别与生成进度，向当前会话提供受限的文本读写。读操作限于当前任务工作目录和本阶段提供的参考资料、确认附件，写操作限于任务工作目录。工作台不提供 ACP 终端。Agent 自带的文件和命令工具使用其本机权限，应在 Agent 内配置适合项目的范围。`MXSTUDIO_ACP_PERMISSIONS` 默认 `deny`，会拒绝 Agent 发来的交互授权请求。受信任的本机 Agent 需要无人值守地处理这些请求时，可显式设为 `allow-once`，只选择协议里的单次授权。Hermes worker 的 `--permissions` 只控制 worker。

Agent 可按提示将阶段 JSON 写入每轮独有的结果路径，或直接通过消息流返回完整 JSON。只有 `end_turn` 才开始校验并冻结附件，随后进入与 Hermes 相同的快照、渲染、人工确认流程。取消发送 `session/cancel`，异常退出、超时和不完整的回合都保留草稿。每轮运行信息在 `runs/<run_id>/execution.json`。要恢复原有 Hermes 执行，设置 `MXSTUDIO_RUNNER=hermes` 并重启工作台；历史任务与确认版本可以接续。

## Hermes 原生插件

发行包的 `hermes-plugin/mxstudio/` 和源码的 `integrations/hermes/mxstudio/` 是同一份原生插件。工作台继续以网页运行。插件注册 `/mxstudio-workbench` 和 `hermes mxstudio open|serve|check`。本机使用已安装工作台的启动器。已有 HTTPS 工作台可以配置 `workbench_url`，让命令返回或打开现有网页。

在 Windows PowerShell 中从仓库根目录安装插件：

```powershell
$hermesHome = if ($env:HERMES_HOME) { $env:HERMES_HOME } else { Join-Path $env:LOCALAPPDATA "hermes" }
$pluginParent = Join-Path $hermesHome "plugins"
$destination = Join-Path $pluginParent "mxstudio"
if (Test-Path -LiteralPath $destination) { throw "已安装 MXStudio 插件，请先确认升级版本。" }
New-Item -ItemType Directory -Path $pluginParent -Force | Out-Null
Copy-Item -LiteralPath ".\integrations\hermes\mxstudio" -Destination $destination -Recurse
hermes plugins enable mxstudio
hermes mxstudio check
```

使用发行包时，复制源改为包内的 `hermes-plugin/mxstudio`。Linux 和 WSL 把同名目录放到当前 Hermes 配置对应的 `plugins` 下，默认是 `~/.hermes/plugins/mxstudio`。通过 `hermes plugins config mxstudio` 设置工作台入口。启用后用新会话打开 `/mxstudio-workbench`。

### 使用 Hermes Runs 执行阶段任务

工作台未配置 Runs 地址时使用 SDK worker。启用 Runs 后，所有阶段交给已加载 MXStudio 0.3.1 插件的 Hermes API Server；连接或插件失败会明确报错，不自动退回 worker。工作台和 Hermes 服务必须能访问同一份任务数据目录。

1. 在 Hermes API Server 所用配置中设置插件的 `workbench_data_dir`，与工作台设置的 `XIXI_DATA_DIR` 指向同一数据目录。两端使用各自进程看到的绝对路径。
2. 在 `platform_toolsets.api_server` 启用 Hermes CLI 工具集与 `mxstudio`；可按本机配置增加其他工具或 MCP。插件设置放在 `plugins.entries.mxstudio.settings`。例如：

   ```yaml
   plugins:
     enabled: [mxstudio]
     entries:
       mxstudio:
         settings:
           workbench_data_dir: C:/MXStudio/data
   platform_toolsets:
     api_server: [hermes-cli, mxstudio]
   delegation:
     gateway_mode: inline
   tools:
     tool_search:
       enabled: "off"
   ```

3. 启动 Hermes API Server。在工作台服务设置 `MXSTUDIO_HERMES_RUNS_URL`，例如 `http://127.0.0.1:8642/v1`。以部署环境变量提供 `MXSTUDIO_HERMES_RUNS_KEY`，值为 API Server 的访问凭据。跨主机地址使用 HTTPS。
   也可将 `{ "url": "http://127.0.0.1:8642/v1", "key": "服务凭据" }` 保存到任务数据目录的 `hermes-runs.json`，只允许服务账号读取，不提交仓库。环境变量优先；已保存配置缺失字段会报错，不会退回 SDK。重启工作台仍使用同一执行通道。Hermes 网关需作为独立服务保持运行。
4. 启动后确认 `/v1/toolsets` 中 `mxstudio` 已启用、配置完整，网页显示「Runs 原生插件」。每轮的 `runs/<run_id>/execution.json` 保存 `transport: plugin-runs` 和网关 run ID。人工确认仍由工作台处理。

插件提供任务绑定的读取、写入、命令和 `mxstudio_submit`。最终文本可直接通过 submit 的 `files` 一次保存并提交，省去保存后的重复检查与模型往返；附件齐全、覆盖哈希匹配才开始落盘。覆盖文件必须匹配完整读取返回的 SHA-256；旧稿保存在本轮 `drafts/`。提交复制附件并写入哈希清单，最后原子写入 `submission/result.json`。工作台看到提交即关闭工具绑定、停止该模型 run，从冻结文件校验和渲染，不等待模型继续输出结束语。若原生 Runs 已完成并返回合法的阶段 JSON，工作台也会关闭工具绑定、验证完整结构与必要附件、冻结文件后进入相同校验路径；普通结束语或仅有草稿不会被当成提交。这仍是原生 Runs 通道，不回退 SDK。第 7 步采用 `mx-studio` v2 连续场景，需一起提交清单、场景JS、所有自定义依赖和音轨，见 [场景格式](../console/scripts/motion-format.md)。工作台注入新版曦曦大头库和字幕，场景在隔离的浏览器帧里执行；旧 SVG 分层工程仅保留历史快照回放。

第 8 步核对已确认的工程，口播和时间轴；第 9 步根据已确认材料编写平台文案。两步可按需使用网关开放的工具，预览和导出由工作台执行。模型的工程检查不代替人工观看、试听或最终批准；画面修改通过返修回到制作阶段。

模型阶段默认 10 分钟，第 1、4 步 15 分钟，第 7 步制作 20 分钟（为高推理强度生成完整场景保留时间）；第 7 步默认最多 60 次模型请求和 120 次工具调用，其他阶段分别为 20 次和 40 次，由工作台轮询检查。活动不会重置总时限。用 `MXSTUDIO_STAGE_TIMEOUT_MS`、`MXSTUDIO_STAGE_MODEL_CALLS`、`MXSTUDIO_STAGE_TOOL_CALLS` 显式调整。渲染另设 20 分钟上限。超限、取消和失败保留草稿，不能自动批准或进入下一阶段。

多 profile 的 Hermes 使用宿主网关统一承载；不要直接为 `profiles/` 下的配置重复启动网关。独立服务也可使用 profiles 目录外的专用 `HERMES_HOME`。当前依赖共享任务盘，尚未提供多人账号隔离和无共享盘传输。`full-access` 的命令工具继承服务账号权限，工作目录不是操作系统沙箱。[Hermes API Server 文档](https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server)

选题和口播阶段的主 Agent 可按需通过执行器的原生子 Agent 工具委派独立审阅。Hermes SDK 的审阅会在当前调用内返回。使用 Hermes Runs 时，上面的 `delegation` 工具集提供 `delegate_task`，`gateway_mode: inline` 让审阅意见回到当前轮次。ACP 使用 Agent 自带的委派能力。

## 视频制作工具与抽帧

所有阶段可按需选择执行器提供的工具和 Skill。Hermes 全局禁用设置、工具依赖与各服务的凭据仍生效。ACP 保留 Agent 自己的权限模式。Hermes Runs 的工具来自网关的 `platform_toolsets.api_server` 配置，`mxstudio_run_command` 在所有阶段可用。

持续场景在提交前可试渲染。在任务工作目录执行 `node <运行时路径>/console/scripts/render-draft-frames.mjs <画幅> <清单相对路径> [全片秒数...]`。清单采用仓库的 [场景格式](../console/scripts/motion-format.md)，省略时间时抽取前段、中段和后段。命令返回任务内的 PNG 路径，可交给已配置的视觉工具分析。试渲染的截图不属于正式提交的附件。

## 任务和人工确认如何流转

1. 用户从工作台创建任务并启动当前阶段。服务记录 `task_id`、阶段、`revision`，为本次运行分配新的 `run_id`。
2. 执行器收到当前任务和阶段，读取已确认的候选、用户选择及返修意见，在该任务工作目录内生产结果。
3. 执行器实时回传可展示的真实进度；结束时提交 `candidate` 或 `blocked`。候选由服务分配 ID、计算哈希并保存附件快照。
4. 候选进入 `waiting`。用户在工作台确认对应的 `candidate_id` 和 `sha256` 后，服务推进到下一阶段。`blocked` 进入失败状态，等待处理或重试。
5. 用户提交返修时，服务验证 `run_id` 和 `revision`，停止当前执行，清除目标阶段及之后的确认，并从目标阶段重新执行。旧运行的迟到结果不应覆盖新结果。

新任务依次确认课程输入、选题、研究与计划和口播稿。视频制作区接续第 6 步动态短段、第 7 步完整视频和第 8 步审片，第 9 步交付材料包。历史任务沿用原有的阶段编号。平台发布由运营人员负责。

## 开发执行器适配

入口在 `console/scripts/agent-api.mjs` 的 `createAgentApi`，支持通过 `runnerFactory(store)` 注入执行器。生产启动按配置创建 `HermesRunner` 或 `AcpRunner`。需要新增传输方式时，实现同一运行接口：

| 接口或属性 | 约定 |
| --- | --- |
| `availability()` | 返回执行器 ID、是否可用及可选版本信息，可异步握手。可用不等于登录或额度已验证。 |
| `launch(task)` | 异步启动当前 `task.run_id`，传递任务上下文，维护运行句柄并最终提交结果或失败。 |
| `jobs` | 以 task ID 映射当前运行，包含 `runId`；使用 HTTP 回传时另需随机 `token`。ACP 通过 stdio 回传。 |
| `stop(taskId)` | 停止被管理的当前运行及子进程，等待其结束，避免返修后旧结果写入。 |
| `close()` | 关闭工作台时停止该执行器管理的任务。 |

`launch(task)` 接收完整 task 对象。执行器应明确向 Agent 传入当前阶段、课程请求、平台和画幅、已确认候选及选择、反馈、工作目录和本次运行标识。运行令牌不能读取任务上下文，输入需由适配器主动提供。当前 Hermes 提示词的实际内容可参考 `makePrompt`，不可假定所有字段都由环境变量注入。为新执行器实现自己的认证与输出解析；不要把一个模型 CLI 的参数直接套给另一个。

Hermes 执行器目前向受管理的子进程注入 `XIXI_TASK_ID`、`XIXI_RUN_ID`、`XIXI_RUN_TOKEN` 和 `XIXI_WORKBENCH_URL`。新适配器若沿用这些约定，需要负责生成、登记、传递和撤销每轮 token。令牌只用于当前运行的回传接口，不能用于网页确认。任务状态由服务管理，不由 Agent 自行设置下一阶段。

## 进度与结果

由已接入的受管理进程调用以下接口；`$XIXI_WORKBENCH_URL` 是服务注入的本机地址，不带末尾斜杠。不要打印或分享 token。下面的调用仅适用于运行环境允许访问本机服务的情况：

```sh
curl --fail-with-body -X POST \
  "$XIXI_WORKBENCH_URL/api/tasks/$XIXI_TASK_ID/runs/$XIXI_RUN_ID/events" \
  -H "Authorization: Bearer $XIXI_RUN_TOKEN" -H 'Content-Type: application/json' \
  --data '{"client_event_id":"research-1","message":"正在整理课程中的知识点"}'
```

同一 run 的 `client_event_id` 必须唯一；同 ID 同内容重试会去重，同 ID 不同内容会返回 409。单次进度最多 4000 字符，每轮最多 2000 条。已结束或过期的运行不能继续提交进度。

完成文字阶段时，受管理执行器可以提交下列结构，或像现有 Hermes 适配器一样在进程结束时由适配器调用 `TaskStore.result`。这两种方式必须由适配器协调，只选择一个完成路径：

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

标准 Hermes 执行器也可轮询 workspace 中的 `agent-progress.jsonl`，每行写一个 `{"client_event_id":"唯一编号","message":"真实进度"}`。当模型沙箱不能连接 localhost 时可用这个路径；它是 Hermes 执行器的文件约定，新执行器需自行实现相应读取，不能假设服务会替所有执行器监听文件。

## 视频和预览接入

视频阶段从第 4 步的已确认口播快照开始。第 6 步提交代表性动态短段的可运行场景、镜头清单和依赖，供用户播放确认。第 7 步复用短段快照制作各画幅的完整工程。第 8 步确认审片版本后，第 9 步从该版本导出视频和材料包。工程格式见 [Motion 镜头格式](../console/scripts/motion-format.md)。

第 6–9 步要求本机制作器完成渲染并向 `TaskStore.result` 提供内部 `media` 校验信息。Agent 的 HTTP result 接口没有 `media` 参数，因此直接 POST 候选不足以完成这些阶段。Hermes 与 ACP 通过 `stage-runner.mjs` 的同一制作器调用完成渲染和版本校验。需要逐镜呈现进展时应发布真实 Motion 产物，不能仅发送文字进度冒充预览。

## 实测完整工作流

准备一个已配置且可以调用工具的 Hermes 模型。从仓库根目录运行下列命令。验收脚本使用随附的《网页缓存入门》课程，自动执行与网页相同的候选确认接口，逐步检查十题盲审、动态短段、成片预览、审片和材料包下载。指定独立目录保存任务及输出。同一目录可接续已记录的样例任务。

```sh
node console/acceptance/hermes-live-smoke.mjs /tmp/mxstudio-hermes-acceptance
```

设置上文的 Runs 地址和凭据后，脚本会验证每步都记录了原生 Runs 的执行信息。省略 Runs 配置时使用 Hermes SDK worker。输出包括 8 秒 3:4 无声 MP4、封面、口播稿、小红书文案及 ZIP。验收需要本机 Chromium 和 FFmpeg。脚本对样例自动确认，团队实际任务仍由运营人员审阅。

## 给协作者的验收与限制

接入前先运行 `cd console && npm run check && npm test`。新适配器还应使用隔离任务实测一次候选、人工确认、续跑、返修、取消及迟到结果，并在目标运行环境验证登录、流式输出与视频制作；固定回复夹具不等于真实模型验证。

该服务是本机单用户工具，不是跨机器任务总线，也不是同一操作系统账号内恶意进程的安全隔离。不要将本地令牌、登录凭据或用户私有素材提交到仓库或发送到其他平台。团队共享、Issue 同步、平台发布和多 Agent 调度需要另行设计与授权。

具体路由、确认请求体、反馈请求体和 SSE 续传见 [本机工作台接口](agent-workbench-api.md)；团队职责与交接方式见 [Agent 协作说明](agent-collaboration.md)。代码和测试是当前实现的依据，接口变更时同步更新这些文档。
