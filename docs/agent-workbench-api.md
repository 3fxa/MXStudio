# 本机 Agent 工作台接口

本地分支已实现：任务输入 → Hermes 或 ACP 执行当前阶段 → 实时进展/候选 → 网页确认 → 下一阶段。本机工作台的「查看演示」显示内置示例，演示与实际任务使用同一界面。演示中的确认和反馈在当前页面模拟，不创建真实任务。下文的演示反馈接口保留，供已有调用方使用。

## 启动或安装 Skill

团队成员按[安装说明](../.agents/skills/mxstudio/INSTALL.md)安装 MXStudio，运行安装器打印的 `start.mjs --open` 命令。安装包内的同一份说明位于 Skill 根目录的 `INSTALL.md`。启动器提供本机临时连接链接，网页从链接片段取得令牌。停止服务后任务仍保存在数据目录中。

维护者可在仓库根目录将完整 Skill 打包到新目录，再将输出的 `mxstudio` 文件夹整体压缩为 ZIP 分发。

```sh
node console/scripts/package-skill.mjs dist/mxstudio
```

在原生 Windows 的 PowerShell 中可验证发行包从课程输入到材料包下载的完整流程。以下命令从源码仓库根目录运行，假设 ZIP 放在仓库的上一级目录。

```powershell
npm.cmd --prefix console ci
node console/acceptance/installed-skill-smoke.mjs ..\MXStudio-Skill.zip
```

该验收使用固定的 Hermes 回复，实际执行安装、预览、视频编码和材料包下载。桌面端验收时，运行安装版启动命令打开工作台，再使用一段测试课程原文完成一次真实任务。

## 协议

所有自有JSON包含 `schema_version: 1`，字段为 snake_case。服务只监听127.0.0.1，检查Host/Origin。界面请求须携带 `X-Workbench-Token`；写操作为JSON。令牌和最近使用的端口保存在工作台数据目录的 `connection-preferences.json`，在支持 POSIX 文件权限的系统上仅当前用户可读写。重启复用令牌，浏览器按地址和端口保存在 localStorage，URL 片段读入后清除。接口不启用跨域访问。

| 方法与路径 | 功能 |
| --- | --- |
| GET /api/agent/session | 当前执行器、可选执行器列表、可用性及任务目录。请求头 `X-Workbench-Executor` 选择执行器；旧任务链接可传 `task` 查询参数识别任务归属。 |
| GET /api/tasks | 列出本机任务 |
| POST /api/tasks | 创建。使用 `course_material` 提交课程链接、原文或字幕，使用 `request` 提交制作要求，两项至少填写一项。另可传 `platforms`、`formats`、`provider: hermes`。旧客户端仍可通过 `request` 提交整段内容。 |
| POST /api/tasks/demo-feedback | 从研究计划示例创建并启动真实任务，提交 `topic: 0`、`message` 和 UUID 格式的 `client_request_id`；同一编号和内容重试返回同一任务 |
| GET /api/tasks/{task_id} | 获取当前阶段、候选、确认、反馈、事件 |
| GET /api/tasks/{task_id}/chat | 获取对话历史、文字草稿、草稿版本与运行状态 |
| POST /api/tasks/{task_id}/chat | 按草稿版本发送 `{message, version}`，以 SSE 返回 `delta`、`done` 或 `error` 事件 |
| POST /api/tasks/{task_id}/workspace | 以 `{content, version}` 保存独立文字草稿 |
| POST /api/tasks/{task_id}/workspace/undo | 以 `{version}` 撤销上一次草稿修改 |
| POST /api/tasks/{task_id}/start | 启动或重试当前阶段。课程字幕扫码后可传原 `run_id` 防止重复启动，也可传 `skip_bilibili_login: true` 使用现有课程资料 |
| POST /api/tasks/{task_id}/bilibili/qr | 字幕获取返回 `bilibili_login_required` 后传 `run_id` 生成登录二维码 |
| POST /api/tasks/{task_id}/bilibili/poll | 传 `run_id` 查询扫码进度，返回等待扫码、等待确认、过期或已登录状态 |
| POST /api/tasks/{task_id}/bilibili/cancel | 传 `run_id` 取消本轮扫码 |
| POST /api/bilibili/logout | 清除本机工作台的 B 站登录状态。请求体 `{}` |
| GET /api/tasks/{task_id}/events?after=N | SSE，递增event_id；也接受Last-Event-ID |
| POST /api/tasks/{task_id}/approve | 确认当前候选并开始下一阶段 |
| POST /api/tasks/{task_id}/feedback | 停止当前执行，保存意见，返修指定阶段 |
| POST /api/tasks/{task_id}/retry | 传 `run_id`、`revision`、已到达的 `target_stage`，从该阶段重新生成 |
| POST /api/tasks/{task_id}/fork | 传 `run_id`、`revision`、`target_stage` 和 UUID `client_request_id`。新建分叉任务并启动目标阶段。同编号及同参数返回同一任务 |
| POST /api/tasks/{task_id}/cancel | 传当前的 `run_id` 和 `revision` 停止任务。版本过期返回 409 |
| POST /api/tasks/{task_id}/motion | 打开本任务原生 Motion 进度窗；可传 `format` 和 `view_stage`（5 或 6）查看历史风格候选或动态短段 |
| GET /api/tasks/{task_id}/motion-state | 读取原生制作进度、镜头、版本 |
| GET /api/tasks/{task_id}/artifacts/{candidate_id}/{sha256} | 下载候选附件快照，不能执行HTML/JS |
| GET /api/tasks/{task_id}/publishing-materials/{candidate_id} | 读取第 9 步小红书候选的 `title`、`content`、`raw_copy` 与附件 `cover`、`video`。附件有 `path` 和 `sha256`，缺失时为 `null` |
| POST /api/tasks/{task_id}/reveal-artifact | 传 `candidate_id` 和 `sha256`。在工作台所在电脑的文件管理器中定位候选的封面或视频，成功返回 `opened: true` |
| POST /api/tasks/{task_id}/runs/{run_id}/events | Agent专用进展接口 |
| POST /api/tasks/{task_id}/runs/{run_id}/result | Agent专用候选/阻塞结果接口 |

`platforms`：xhs / bili / douyin / channels，多选；`formats`：portrait / landscape / square，多选。新任务保存 `workflow: codex-materials-v1`。旧任务按其原阶段编号解释。新任务不接受草稿保存选项。

界面将动态短段、制作和预览合并为「视频制作」，在同一 Motion 工作区中切换。第 6 步制作代表短段后直接提交工程供用户确认视觉风格，Agent 不自行截图、看图或播放检查；工作台仍做必要的文件校验和预览渲染，确认绑定工程快照。历史任务保留已确认的风格及关键帧记录。第 7 步 Agent 按 [分镜格式](../console/scripts/motion-format.md) 编写各画幅工程，工作台渲染并向 Motion Showreel 预览框发布逐镜成果。第 8 步从上一步确认的工程生成最终审片版本。第 9 步按确认快照导出 MP4 和封面，并取得各平台的 `copy-<platform>.md`。

小红书材料页读取当前或已交付的第 9 步候选。标题和正文可分别复制，点击封面或视频会打开文件所在的文件夹。文件操作使用候选 ID 和附件哈希，调用方无需传入文件系统路径。其他平台可通过候选附件接口下载材料包。发布由用户在对应平台操作。

本机服务保留聊天与草稿 API。调用时每个任务使用独立的 Hermes 会话与工作台消息记录，草稿与审核候选分开保存；当前工作台通过各阶段的「提出修改」提交返修意见，网页不提供聊天和草稿编辑区域。

视频阶段由本机 runner 接收当前 Agent 的结构化结果并完成原生渲染，未经过该渲染的直接结果提交不能通过视频阶段。所有真实任务的创作决策仍由网页确认。

确认请求：

```json
{"candidate_id":"当前候选ID","sha256":"当前候选内容哈希","choice":"选中的选项，无选项时空字符串","note":"可选确认备注"}
```

反馈请求：

```json
{"run_id":"当前执行ID","revision":2,"target_stage":4,"message":"缩短开头","shot":"s01","time_seconds":12.5,"motion_revision":"正在查看的视频版本，可为空"}
```

重试和返修都绑定当前执行和工作台版本。返修会额外记录意见、目标阶段的候选、视频版本、镜头和时间。目标阶段及之后的确认失效，保留旧候选和附件。后端终止旧进程再启动新执行。旧执行迟到回传不能覆盖新版。确认相同候选重复投递不重复启动；同ID不同内容报409。创建任务没有自动重试语义，客户端不可盲目重发。

分叉使用独立任务 ID 和工作目录。目标步骤以前的确认、附件、原始课程字幕与已确认的 Motion 工程会复制到新任务。继承第 7 步时同时复制截至整片确认版本的逐镜预览。原任务继续按原来的状态运行，原候选和已交付材料仍可打开。分叉任务的 `provenance` 记录来源任务、来源运行和分叉步骤。分叉适用于九步材料包流程。

## Hermes 与其他执行器

工作台支持 Hermes SDK、Hermes Runs 和 ACP。ACP 连接使用标准 stdio，通过本机 Agent 命令、参数和可选 mode 选择执行环境。接入示例、权限和返回格式见 [ACP 配置](agent-integration.md#用-acp-接入其他-agent)。

其他 Agent 的职责、执行器契约与接入步骤见 [其他 Agent 接入指南](agent-integration.md)。

`hermes-runner.mjs` 以任务目录启动独立的 `hermes-worker.py`。工作进程使用 Hermes 的 AIAgent 调用模型与工具，通过 stdin 接收提示词，stdout 返回进度、结果、模型名和会话号。阶段结果须通过字段与附件校验。

工作台从任务事件流读取进展，界面显示用户当前需要了解的处理状态。任务事件可包含 SDK 提供的耗时、首流式响应和 token 用量，缺少字段时省略。工具事件记录类别、耗时及终端退出码；退出码 1 不直接解释为失败。Hermes SDK 与 ACP 的答复正文以未确认草稿形式显示在当前任务中，内容按进度事件保存在本机任务记录；生成中的 JSON 可能不完整，最终以校验后的候选为准。思考内容、工具参数、命令和工具输出不作为草稿转发。Hermes Runs 插件仍仅报告工具及流式活动状态。流式计数适配 Hermes 0.23.5 的 `_StreamingCall._count_chunk`，属于需要随 SDK 升级回归的兼容接口；不修改安装文件。

Hermes SDK 与 Runs 插件在每轮 `runs/<run_id>/trace.jsonl` 记录模型请求、响应、失败和工具调用的参数、结果与时间。记录仅供本机诊断，不显示在普通进度流；文件权限为 0600。凭据和内部推理字段会脱敏，单条长字符串及超大事件会标明截断，Hermes 的供应商响应摘要也可能已截断；工具回调收到的是 Hermes 的展示参数，可能已经脱敏。日志含课程、命令及文件内容，应与任务数据同等保护。ACP 协议不保证暴露 Agent 内部每次模型请求，本记录不覆盖 ACP 内部调用。旧任务不会自动补齐。

Runs 插件以 `mxstudio_submit` 提交并冻结当前阶段附件，工作台收到后立即停止模型、校验文件并接手渲染。每轮保留 transport、网关 run ID、预算与提交哈希清单。总时限和调用预算不因持续输出而重置；取消、超限和失败保留工作目录及已保存的旧稿。配置及共享盘边界见 [Agent 接入指南](agent-integration.md)。

进展转发通用工具运行提示，不转发推理、原始命令输出或环境。也支持 workspace/agent-progress.jsonl：每行 `{"client_event_id":"唯一ID","message":"真实进度"}`。Hermes的最终JSON格式：

```json
{"kind":"candidate","summary":"本步交付摘要","content":"完整可审阅内容","choices":["可选择的候选"],"artifacts":["相对路径.md"]}
```

正式任务第 1–2 步使用 `course-to-topics`。第 1 步取得字幕或已有转写时，将去掉时间戳的完整逐字稿保存为 `course/<run_id>/course-transcript.md` 并列入 `artifacts`，`content` 按讲授顺序列出课程大纲，简记来源、资料范围及缺口。界面同时显示大纲和逐字稿附件快照。B 站字幕由工作台直接获取，课程输入阶段的 Hermes 只使用文件工具整理资料。第 2 步优先使用已确认的逐字稿，候选包含同序的 `choices` 标题和 `choice_details` 知识点段落。默认 10 项，任务请求或选题返修指定题数后，任务的 `topic_count` 记录当轮数量，工作台在接收候选时校验题数、标题和知识点。选题阶段不额外规定时长、标题风格或说明字数；每轮在 `runs/<run_id>/topic-skill.md` 和 `prompt.txt` 保存实际使用的 Skill 快照及发送给执行器的提示词（含任务资料，应按任务数据保管）。执行器自身的系统指令不包含在该提示词记录中。历史候选仍可查看。资料不足时可以返回 `blocked`。

第 4 步主 Agent 可按需委派口播审稿。工作台用最终的 `narration.md` 快照生成审阅正文，配音和平台文案参考同一份确认稿。插件执行口播时接收已确认逐字稿的正文。第 6 步提交动态短段场景、清单和依赖，经渲染后供用户确认。第 7 步从已确认短段的附件快照接续制作。

`kind: blocked` 将任务停在失败/待处理状态，不能批准。服务分配候选ID、版本及SHA-256，并把附件复制到workspace之外的候选目录，后续改工作稿不改变待审附件。单附件64MB，上限30个；大视频需另做交付。路径不能绝对、上跳或经过符号链接。

可替换执行器的接口见 `HermesRunner`：availability、launch、stop、close；jobs 维护当前 runId，使用 HTTP 回传的执行器另有 token。Agent HTTP写入使用 `Authorization: Bearer <run_token>`，地址通过 `XIXI_WORKBENCH_URL`、令牌通过 `XIXI_RUN_TOKEN` 注入子进程环境，不能用于网页审批。事件包含 client_event_id/message，结果使用上述JSON。当前Hermes通过stdout和文件回传即可，不依赖沙箱允许localhost网络。

接口支持逻辑审批隔离，但同一OS账号/文件系统下的进程不构成恶意租户隔离；不将本服务反向代理到公网。UI令牌、模型登录和用户输入不进入分发包。

## 实时预览与状态

第 6 步展示动态短段预览，第 7 步开始逐镜生成完整视频预览。进度窗口使用独立本机源。第 8 步的确认绑定各画幅的最终预览版本，第 9 步由本机制作者从这些版本导出视频和封面。

候选记录生成时最新motion_revision，工作台可传视频版本反馈。当前候选哈希覆盖文本及附件快照，不作为整个Motion工程不可变签名；视频文件正式验收须另外按交付版本核验。

任务和事件在同一JSON中原子替换保存，一份数据目录只允许一个服务。重启后running标记interrupted，不自动重放可能产生副作用的执行；等用户重试。取消终止管理的进程组，30分钟超时停止。仍须检查已写出的文件和任何外部结果；不会声称撤销已经发生的副作用。

工作台确认是本机事实记录，尚未同步到GitLink Issue，不等于团队正式批准。数据复盘、平台发布、跨机器共享、Claude 适配仍未实现。

## 验证

`cd console && npm run check && npm test` 检查既有编辑器行为与新增任务状态、候选版本、附件安全、幂等确认、过期回传、SSE续传、重启恢复、角色权限及Hermes进程协议。测试夹具明确标识，不代替真实模型连通验证。

[Hermes Agent 源码](https://github.com/NousResearch/hermes-agent)

## 本地 voice-sync 接入

第7步启动时，执行器通过 `console/scripts/voice-context.mjs` 校验第4步确认记录与 narration.md 附件哈希，写入本轮 workspace/voice-input/<run_id>/narration.md 和 context.json。副本携带任务、run、候选和原稿版本，不读取正在编辑的草稿，不生成新的审批。没有确认稿时不伪造内容。

用户要求配音时，Agent 调用 [voice-sync](../production/voice-sync/SKILL.md) 和 [工作台适配脚本](../production/voice-sync/references/workbench.md)。声音先生成并对齐，画面再按真实时间编排，bind-motion 把同版本 WAV、字幕与动作锚点接到 motion/<format>.json，由既有制作器继续预览与导出。未要求配音时不触发生成。缺少模型/权限/可靠时间戳时报告具体阻塞，不把已有无声预演时间冒充实录。

清禾 qinghe 与四种内置音色位于同一声音目录配置；其参考是用户明确授权随本次仓库分发的 Transformer 第一课音轨片段。其他个人上传的声音、权重和任务运行记录均不打包。此改动不新增网页选声面板，不改变 Edge TTS 的独立实现；跨系统模型实推与完整声音端到端仍待实测。
