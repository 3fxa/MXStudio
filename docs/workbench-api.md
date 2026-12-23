# 工作台 API

Hermes 自动执行使用 ACP 续接会话，按需读取原始资料并直接交付文件。见 [Hermes 文件交接](hermes-handoff.md)。普通宿主的领取和提交接口保持兼容。

供开发者和需要直接调用本机 HTTP 的 Codex 查阅。安装和命令行用法分别见[安装说明](install.md)与[Codex 接入](agent-integration.md)。

## 页面与任务状态

| 页面 | 用途 | 状态保存 |
| --- | --- | --- |
| `/`、`/index.html` | 提交原始资料、制作要求、平台和画幅，预览、确认或返修候选，下载发布材料 | 本机任务目录 |
| `/demo.html` | 试用课程、动效预览和示例材料包。研究计划处可主动把示例和反馈转为真实任务 | 演示操作保存在当前页面 |

## 协议

所有自有JSON包含 `schema_version: 1`，字段为 snake_case。服务只监听127.0.0.1，检查Host/Origin。界面请求须携带 `X-Workbench-Token`；写操作为JSON。令牌和最近使用的端口保存在工作台数据目录的 `connection-preferences.json`，在支持 POSIX 文件权限的系统上仅当前用户可读写。重启复用令牌，浏览器按地址和端口保存在 localStorage，URL 片段读入后清除。接口不启用跨域访问。

| 方法与路径 | 功能 |
| --- | --- |
| GET /api/agent/session | 当前工作台状态、阶段信息、B 站登录状态 |
| GET /api/host/models | 读取启动会话报告的模型 `current_model`、可切换的 `models` 和网页选择的 `selected_model` |
| POST /api/host/models/register | 宿主启动时登记 `{current_model, models}`。默认恢复跟随会话。启动器 --luna 增加 automatic_luna:true 并选中 gpt-6-luna，此时由 Codex CLI 自动领取。`--hermes` 登记 `automatic_hermes:true`，在跟随会话时自动领取资料与选题，两种自动方式互斥 |
| POST /api/host/models | 网页提交 `{selected_model}`。可选已登记的模型 ID，或传 `null` 恢复跟随会话 |
| GET /api/tasks | 列出本机任务 |
| POST /api/tasks | 按输入和交付目标创建任务。`auto_start: true` 在创建后立即启动。旧客户端可继续使用 `course_material` 或 `request`。 |
| POST /api/tasks/demo-feedback | 从研究计划示例创建并启动真实任务，提交 `topic: 0`、`message` 和 UUID 格式的 `client_request_id`；同一编号和内容重试返回同一任务 |
| GET /api/tasks/{task_id} | 获取当前阶段、候选、确认、反馈、事件 |
| POST /api/tasks/{task_id}/start | 启动或重试当前阶段。课程字幕扫码后可传原 `run_id` 防止重复启动，也可传 `skip_bilibili_login: true` 使用现有课程资料 |
| POST /api/tasks/{task_id}/take-with-luna | 传当前 `run_id`，交由 Luna 接手尚未领取的阶段。须已选中自动执行。原会话已领取、重复接手或版本过期返回 409 |
| POST /api/tasks/{task_id}/hermes-permission | 主会话任务详情返回临时的 permission 时，提交 run_id、permission_id 和布尔值 allow 允许或拒绝一次操作。过期或重复请求返回 409。 |
| POST /api/tasks/{task_id}/bilibili/qr | 字幕获取返回 `bilibili_login_required` 后传 `run_id` 生成登录二维码 |
| POST /api/tasks/{task_id}/bilibili/poll | 传 `run_id` 查询扫码进度，返回等待扫码、等待确认、过期或已登录状态 |
| POST /api/tasks/{task_id}/bilibili/cancel | 传 `run_id` 取消本轮扫码 |
| POST /api/bilibili/logout | 清除本机工作台的 B 站登录状态。请求体 `{}` |
| GET /api/tasks/{task_id}/events?after=N | SSE，递增event_id；也接受Last-Event-ID |
| POST /api/tasks/{task_id}/approve | 确认当前候选并开始下一阶段 |
| POST /api/tasks/{task_id}/continue | 按用户操作将已完成的逐步任务延伸到下一个创作环节，传当前 `run_id` 和 `revision`，从选题继续时可传 `choice` |
| POST /api/tasks/{task_id}/feedback | 停止当前执行，保存意见，返修指定阶段 |
| POST /api/tasks/{task_id}/retry | 传 `run_id`、`revision`、已到达的 `target_stage`，从该阶段重新生成 |
| POST /api/tasks/{task_id}/fork | 传 `run_id`、`revision`、`target_stage` 和 UUID `client_request_id`。新建分叉任务并启动目标阶段。同编号及同参数返回同一任务 |
| POST /api/tasks/{task_id}/cancel | 传当前的 `run_id` 和 `revision` 停止任务。版本过期返回 409 |
| POST /api/tasks/{task_id}/motion | 打开本任务原生 Motion 进度窗；可传 `format` 和 `view_stage`（5 或 6）查看历史风格候选或动态短段 |
| GET /api/tasks/{task_id}/motion-state | 读取原生制作进度、镜头、版本 |
| GET /api/tasks/{task_id}/artifacts/{candidate_id}/{sha256} | 下载候选附件快照，不能执行HTML/JS |
| GET /api/tasks/{task_id}/inputs/{artifact_id} | 下载已导入的文件快照，响应前核对内容哈希 |
| GET /api/tasks/{task_id}/publishing-materials/{candidate_id} | 读取小红书发布候选（旧流程第 9 步，逐步流程第 10 步）的 `title`、`content`、`raw_copy` 与附件 `cover`、`video`。附件有 `path` 和 `sha256`，缺失时为 `null` |
| POST /api/tasks/{task_id}/reveal-artifact | 传 `candidate_id` 和 `sha256`。在工作台所在电脑的文件管理器中定位候选的封面或视频，成功返回 `opened: true` |
| GET /api/tasks/{task_id}/host-stage | 读取当前任务状态和待执行阶段，无可领取阶段时 `stage` 为 `null` |
| POST /api/tasks/{task_id}/host-stage | 使用 `{run_id, result}` 提交本轮候选或阻塞原因。指定了制作模型的阶段提交候选还需传入同级 `model`，接收成功返回 202 |

`platforms`：xhs / bili / douyin / channels，多选；`formats`：portrait / portrait_3_4 / landscape / square，多选。新任务保存 `workflow: mxstudio-materials-v1`。旧任务按其原阶段编号解释。新任务不接受草稿保存选项。

## 制作入口与产物

显式任务通过 `start_from` 指定入口，`goal` 指定本次交付。`request` 保存制作要求。资料输入填 `course_material`。已有选题填 `inputs: [{"type":"topic","content":"选题正文"}]`，已有口播稿填 `inputs: [{"type":"narration","content":"口播正文"}]`，也可由 CLI 从文件读取。`review_points` 可指定 `course_outline`、`topics`、`research_plan`、`narration`、`short_preview`、`editable_project`、`final_preview` 和 `publishing_materials`，也可传空数组。新视频任务默认确认 short_preview（三个关键镜头）和 final_preview（成片），不再额外确认 editable_project。旧任务按已保存计划执行。视频任务可提供 `audio_mode: "generate"` 或 `"silent"`。

| 能力 | 所需输入 | 产物 | 本次可用方式 |
| --- | --- | --- | --- |
| 资料理解 | 仓库、网页、影音、文本或原始文件 | 内容大纲与总结或逐字稿 | `course` 入口，`course_outline` 目标 |
| 选题 | 课程资料 | 选题列表及各题知识点 | `course` → `topics`，生成后即可交付列表 |
| 研究计划 | 已选选题 | 讲解结构、技术依据 | `topic` → `research_plan`，也可沿完整课程流程生成 |
| 口播写作 | 已选选题或研究计划 | `narration.md` | `topic` → `narration`，完整流程也支持从计划写稿 |
| 分镜设计 | 口播稿 | 镜头清单、台词及画面时序 | 与动画制作一起执行 |
| 配音 | 已绑定版本的口播稿 | 音轨、字幕、时间戳 | 有声视频的制作输入 |
| 动画制作 | 口播稿和适用的音画素材 | 可编辑动画工程 | `narration` 入口可直接制作，默认先做三个关键镜头 |
| 视频渲染 | 动画工程、画幅和预览版本 | 预览、各画幅 MP4 | `video` 目标交付 MP4 和 `MXStudio-project.zip` |
| 视频审查 | 整片预览 | 对应版本、镜头、秒数的反馈 | 最终预览和反馈接口 |
| 视频返修 | 工程候选、反馈 | 新工程及预览版本 | 反馈指定已执行环节，旧候选保留 |
| 发布材料 | 口播稿、确认的预览及目标平台 | 封面、各平台文案、视频 | `publishing_materials` 目标或原课程完整流程 |

`task.plan` 保存入口、目标、参与制作的步骤和确认点。步骤编号沿用历史接口，调用方可从 `plan.steps` 得知本任务有哪些阶段。`task.artifacts` 记录产物 ID、类型、来源、版本、内容或任务相对路径、哈希、依赖和确认状态。导入材料以用户提供的版本为制作依据。`task.decisions` 是用户确认，`task.accepted` 是工作台校验通过后采用的候选引用。`candidate`、`advanced`、`completed` 等事件分别反映等待确认、自动进入本次目标内部的下一步或完成。仅用 `request` 的旧客户端保留原有阶段和审批行为。

网页新任务使用 `progression: "manual"`。资料入口默认目标为 `topics`，只传 `course_material` 或 `source_files` 时也采用该计划。显式指定 `goal: "course_outline"` 可只整理资料。例如从左侧口播稿入口创建时传 `start_from: "narration"` 和原稿，原稿保存后当前任务为 `complete`。此时 `task.next` 告知下一项可开始的创作环节。只有调用 `/continue` 才会延伸当前任务。进入视频制作时可在同一次请求指定 `formats`、`audio_mode` 和 `review_points`，进入发布材料时可指定 `platforms`。视频制作包含动画、预览和导出，完成后可下载成片和工程。继续到发布材料时复用该视频版本。

新计划的 video_flow 为 mx-studio-key-shots。第 6 步从完整稿中选三个动态镜头，用户确认后第 7 步自动扩展成片。工作台接受[结构化分镜](../console/scripts/storyboard-format.md)或原有 v2 场景。可附 motion/<run_id>/narration.md 保存新成片稿。task.execution_model 表示本轮领取模型。候选可含 model、narration_revision 和 review_report，区分程序检查、模型抽帧与用户审核。第 8 步使用已校验的工程生成整片审核版本。反馈指向第 7 步并携带镜头或时间，成片确认后按快照导出。历史任务保留已有短段和确认记录。

小红书材料页读取当前或已交付的发布候选。标题和正文可分别复制，点击封面或视频会打开文件所在的文件夹。文件操作使用候选 ID 和附件哈希。其他平台可通过候选附件接口下载材料包。发布由用户在对应平台操作。

视频阶段由本机 runner 校验 Agent 的动画结果并完成原生渲染。显式任务的最终预览由工作台准备，`video` 目标的导出也由工作台直接执行。启用预览确认时，工作台等待用户决定。

确认请求示例

```json
{"candidate_id":"当前候选ID","sha256":"当前候选内容哈希","choice":"选中的选项，无选项时空字符串","note":"可选确认备注"}
```

反馈请求示例

```json
{"run_id":"当前执行ID","revision":2,"target_stage":4,"message":"缩短开头","shot":"s01","time_seconds":12.5,"motion_revision":"正在查看的视频版本，可为空"}
```

重试和返修都绑定当前执行和工作台版本。返修会额外记录意见、目标阶段的候选、视频版本、镜头和时间。目标阶段及之后的确认失效，保留旧候选和附件。服务撤销旧运行，再为新的阶段分配编号。旧执行迟到回传不能覆盖新版。确认相同候选重复投递不重复启动；同ID不同内容报409。创建任务没有自动重试语义，客户端不可盲目重发。

分叉使用独立任务 ID 和工作目录。目标步骤以前的确认、附件、原始课程字幕与已确认的 Motion 工程会复制到新任务。继承第 7 步时同时复制截至整片确认版本的逐镜预览。原任务继续按原来的状态运行，原候选和已交付材料仍可打开。分叉任务的 `provenance` 记录来源任务、来源运行和分叉步骤。分叉适用于九步材料包流程。

## 从本机端口领取阶段

宿主首次领取某一轮时，工作台将当时的模型选择写入 `stage.model`。`null` 表示沿用启动会话的模型。具体 ID 表示宿主应使用该模型执行这一轮，成功后在提交请求中报告实际调用的模型。无法执行时提交 `blocked`。网页切换会影响同一工作台此后领取的任务或返修轮次。

`host.mjs` 读取当前任务的 `/host-stage`。返回的阶段含 `task_id`、`run_id`、`workspace`、`prompt`、`schema` 和 `required_artifacts`。宿主按该轮要求在本机工作目录写文件，并用同一个端口提交结果。服务校验运行编号和附件，过期或重复的运行返回 409。安装包中的命令见 [Agent 接入指南](agent-integration.md)。

文字阶段的候选示例

```json
{"kind":"candidate","summary":"本步交付摘要","content":"完整可审阅内容","choices":["可选择的候选"],"artifacts":["相对路径.md"]}
```

第 1 步把 `course_material` 原样作为资料交给宿主，制作要求单独放在 `request`。网页上传附件时以 `multipart/form-data` 提交，`task` 字段为不含 `source_files` 的任务 JSON，每个原始文件使用同名 `source_files` 文件字段。服务流式写入临时目录并计算 SHA-256，校验后移入任务目录。旧版 JSON 客户端仍可使用 `source_files: [{"name":"文档.pdf","base64":"…"}]`，最多 12 个，合计 32 MB。服务校验后保存原始字节与摘要，向 Agent 提供只读路径。文本框和制作要求合计最多 10 万字。文件独立计量。

`candidate` 的 `content` 首两行用 `**内容名称**：原名`、`**一句话介绍**：简短介绍` 标出原始信息，随后用 `## 内容大纲` 和单层编号列表。每项以 `1. **章节名**` 起头，下一行缩进写本节核心观点。保留必要条件和不确定性，理由与例证留给正文。逐字稿中每节用 `## 章节名` 对应目录，按原话合并字幕、补标点、分自然段。优先保留原有章节名。`choices` 为空，`artifacts` 仅列一份本轮 UTF-8 Markdown。影音或字幕提交 `course/<run_id>/course-transcript.md`，仓库、文本等提交 `course/<run_id>/content-summary.md`。工作台自动将大纲和正文快照交给选题 Agent。历史逐字稿路径保持兼容。

专用方法在 [input-methods.mjs](../console/scripts/input-methods.mjs) 登记。新增方法时提供唯一的 kind、匹配条件 matches、说明 description、进度文案 progress 和读取函数 read。方法仅使用任务原始输入，返回 context。匹配只决定是否提供工具，调用由整理 Agent 自行决定。

例如请求 B 站 AI 字幕时，提交 `kind: "bilibili_subtitles"`，`choices` 和 `artifacts` 均为空数组。每种方法每轮最多一次。需要登录时提示扫码，完成后自动恢复请求。宿主重新读取 prompt、schema、run_id 和 required_artifacts。

第 1、2 步的 `stage.agent` 分别指定 `material_reader` 和 `topic_planner`，`context: "fresh"` 要求宿主每轮创建新会话。`requires_id` 为真时，宿主在 POST /host-stage 的顶层随 `run_id`、`result` 提交实际 `agent_id`。同一任务不能重复使用已提交候选的 ID。内置 Luna 每轮启动独立的临时进程。

第 2 步的候选包含同序的 `choices` 标题和 `choice_details` 知识点段落。新任务默认 20 项。用户可以在任务请求或选题返修时指定数量，已有任务沿用记录的 `topic_count`，直到再次指定。工作台校验题数、标题和对应说明。

每轮选题从 [选题 Skill](../skills/select-course-topics/SKILL.md) 读取创作指引，在 `runs/<run_id>/topic-skill.md` 和 `prompt.txt` 保存实际使用的 Skill 快照和发送给执行器的提示词。提示词含任务资料，应按任务数据保管。执行器自身的系统指令不包含在该记录中。历史候选仍可查看。资料不足时可以返回 `blocked`。

第 4 步主 Agent 可按需委派口播审稿。工作台用最终的 `narration.md` 快照生成审阅正文。配音、动画、平台文案可以使用已导入的原稿或已确认的生成稿。第 6 步提交关键镜头，第 7 步从对应快照接续制作。

`kind: blocked` 将任务停在失败/待处理状态，不能批准。服务分配候选ID、版本及SHA-256，并把附件复制到workspace之外的候选目录，后续改工作稿不改变待审附件。单附件64MB，上限30个；大视频需另做交付。路径不能绝对、上跳或经过符号链接。

接口支持逻辑审批隔离，但同一OS账号/文件系统下的进程不构成恶意租户隔离；不将本服务反向代理到公网。UI令牌、模型登录和用户输入不进入分发包。

## 实时预览与状态

第 6 步展示关键镜头或旧版短段预览，第 7 步开始逐镜生成完整视频预览。进度窗口使用独立本机源。第 8 步的确认绑定各画幅的最终预览版本，第 9 步由本机制作者从这些版本导出视频和封面。

候选记录生成时最新motion_revision，工作台可传视频版本反馈。当前候选哈希覆盖文本及附件快照，不作为整个Motion工程不可变签名；视频文件正式验收须另外按交付版本核验。

任务和事件在同一JSON中原子替换保存，一份数据目录只允许一个服务。重启时，中断的运行标记为 interrupted，可在网页重试。取消会终止本机渲染，之后提交该轮结果会被拒绝。

工作台确认是本机事实记录，尚未同步到GitLink Issue，不等于团队正式批准。数据复盘、平台发布、跨机器共享仍未实现。

## 仓库资料与示例预览

| 方法与路径 | 用途 |
| --- | --- |
| GET /api/repository | 列出口播稿的相对路径与 SHA-256 |
| GET /api/repository/file?path=narration/ep-001.md | 获取允许读取的仓库文件内容与哈希 |
| GET /repository/docs/workflow.md | 直接查看允许读取的 Markdown |
| GET /__workbench/runtime?... | 按原型输入版本创建示例 Motion 工程 |
| /__motion-runtime/<id>/… | 代理原型的 Motion 编辑器与下载 |

示例预览有独立工作目录。更改原型的主题、口播、风格或画幅会使后续演示状态失效。仓库资料接口只读。

下面的 JSON 是文件接口示例。创建工作台任务时使用上面任务路由的请求字段。[Motion 请求](examples/motion-request.json) · [SGLang 请求](examples/sglang-request.json)

## 本地 voice-sync 接入

视频制作启动时，执行器通过 `console/scripts/voice-context.mjs` 校验绑定口播稿的快照哈希，写入本轮 `workspace/voice-input/<run_id>/narration.md` 和 `context.json`。导入稿从产物记录解析，生成稿从确认的候选快照解析。两条路径都以绑定版本处理配音和返修。

用户要求配音时，Agent 调用 [voice-sync](../skills/sync-narration-audio/SKILL.md) 和 [工作台适配脚本](../skills/sync-narration-audio/references/workbench.md)。声音先生成并对齐，画面再按真实时间编排，bind-motion 把同版本 WAV、字幕与动作锚点接到 motion/<format>.json，由既有制作器继续预览与导出。未要求配音时不触发生成。缺少模型/权限/可靠时间戳时报告具体阻塞，不把已有无声预演时间冒充实录。

清禾 qinghe 与四种内置音色位于同一声音目录配置；其参考是用户明确授权随本次仓库分发的 Transformer 第一课音轨片段。其他个人上传的声音、权重和任务运行记录均不打包。此改动不新增网页选声面板，不改变 Edge TTS 的独立实现；跨系统模型实推与完整声音端到端仍待实测。
