# 本机 Agent 工作台接口

已实现：任务输入 → Codex CLI 单阶段执行 → 实时进展/候选 → 网页确认 → 下一阶段。原网页演示保留在 `/index.html`；本机服务默认 `/` 为真实任务页。没有生成答案的演示适配器。

## 启动或安装 Skill

在仓库根目录：

```sh
node .agents/skills/xixi-workbench/scripts/start.mjs --check
node .agents/skills/xixi-workbench/scripts/start.mjs --open
```

需要 Node.js ≥22、已安装并登录的 Codex CLI。默认读取本机 Codex 的模型配置及登录，不需要在网页填写密钥。`--port 4175` 可改端口。启动器前台运行，Ctrl+C 停止服务及其管理的执行。网页使用启动链接片段中的临时令牌；重启后请使用新链接，原任务仍保留。

启动器支持 `--permissions workspace|full-access`，默认 workspace；亦可用 `XIXI_CODEX_PERMISSIONS` 配置，命令行优先。macOS/Windows 初始化差异与命令见 [启动权限](../console/README.md#macos-与-windows-启动权限)。后台参数和 `--check` 共用 `console/scripts/codex-launch.mjs`；运行时模式保存在每轮 `runs/<run_id>/execution.json`。任务请求不能改变服务权限。

可分发的 Skill 包必须包含运行时，不能只复制 SKILL.md：

```sh
node console/scripts/package-skill.mjs /tmp/xixi-skill-package/xixi-workbench
node /tmp/xixi-skill-package/xixi-workbench/scripts/start.mjs --check
```

将完整 `xixi-workbench` 目录放入使用者的 Codex skills 目录（例如 `~/.codex/skills/`），重新加载 Skill 后调用 `$xixi-workbench`。也可直接运行包内 `scripts/start.mjs --open`。需要视频预览依赖时，在包内 `runtime/console/` 执行 `npm ci`；浏览器、ffmpeg与TTS另按固定版本 Motion Showreel 的说明配置。打包包含启动器、运行时、AGENTS.md、制作流程和五个阶段 Skill 及其 references；只复制白名单源码，不带个人登录、任务、node_modules 或运行缓存。

## 协议

所有自有JSON包含 `schema_version: 1`，字段为 snake_case。服务只监听127.0.0.1，检查Host/Origin。界面请求须携带 `X-Workbench-Token`；写操作为JSON。令牌仅存在服务内存和浏览器sessionStorage，URL片段读入后清除。接口不启用跨域访问。

| 方法与路径 | 功能 |
| --- | --- |
| GET /api/agent/session | 本机 Codex CLI 可用性/版本；不代表登录或额度验证成功 |
| GET /api/tasks | 列出本机任务 |
| POST /api/tasks | 创建：`request`、`platforms`、`formats`、`provider: codex` |
| GET /api/tasks/{task_id} | 获取当前阶段、候选、确认、反馈、事件 |
| POST /api/tasks/{task_id}/start | 启动/重试当前阶段；请求体 `{}` |
| GET /api/tasks/{task_id}/events?after=N | SSE，递增event_id；也接受Last-Event-ID |
| POST /api/tasks/{task_id}/approve | 确认当前候选并开始下一阶段 |
| POST /api/tasks/{task_id}/feedback | 停止当前执行，保存意见，返修指定阶段 |
| POST /api/tasks/{task_id}/cancel | 停止任务；`{}` |
| POST /api/tasks/{task_id}/motion | 打开本任务原生Motion只读进度窗；返回独立本机URL |
| GET /api/tasks/{task_id}/motion-state | 读取原生制作进度、镜头、版本 |
| GET /api/tasks/{task_id}/artifacts/{candidate_id}/{sha256} | 下载候选附件快照，不能执行HTML/JS |
| POST /api/tasks/{task_id}/runs/{run_id}/events | Agent专用进展接口 |
| POST /api/tasks/{task_id}/runs/{run_id}/result | Agent专用候选/阻塞结果接口 |

`platforms`：xhs / bili / douyin / channels，多选；`formats`：portrait / landscape / square，多选。当前不调用平台账号或发布接口。

确认请求：

```json
{"candidate_id":"当前候选ID","sha256":"当前候选内容哈希","choice":"选中的选项，无选项时空字符串","note":"可选确认备注"}
```

反馈请求：

```json
{"run_id":"当前执行ID","revision":2,"target_stage":4,"message":"缩短开头","shot":"s01","time_seconds":12.5,"motion_revision":"正在查看的视频版本，可为空"}
```

反馈绑定当前执行和工作台版本，另记录用户选看的视频版本/镜头/时间。目标阶段及之后的确认失效，后端终止旧进程再启动新执行。旧执行迟到回传不能覆盖新版。确认相同候选重复投递不重复启动；同ID不同内容报409。创建任务没有自动重试语义，客户端不可盲目重发。

## Codex 与其他执行器

`codex-runner.mjs` 以参数数组启动 `codex -a never exec --sandbox <模式> --json --output-schema … --output-last-message … -`，输入经stdin。workspace 对应 workspace-write，full-access 对应 danger-full-access；不自动降级或放宽，不通过shell拼接命令。Windows 优先寻找 codex.exe，npm 的 codex.cmd 则解析到同目录包内 bin/codex.js，由 Node 启动；可用 XIXI_CODEX_BIN 显式指定 exe 或 JS 入口。当前只配置Codex；Claude Code尚未实现。每阶段独立进程，提示中带当前任务、已确认候选、选项、反馈、仓库根目录与本阶段 Skill 的完整路径，并要求读取 AGENTS.md 和 workflow.md。01–02、03–04、05–06、07、08–09 分别路由至课程、口播、视频、审查、发布 Skill；07 返修另读视频 Skill。它不接管当前桌面聊天。

`GET /api/agent/session` 的 provider 增加 `execution`：platform、system、permissions、sandbox、approval、label、hint。页面据此显示实际执行模式；审批 never 表示后台不等待命令权限弹窗，内容阶段仍须网页确认。完整权限是当前OS账号的权限，不是管理员提权。

进展只转发CLI的agent_message及通用工具运行提示，不转发推理、原始命令输出或环境。也支持 workspace/agent-progress.jsonl：每行 `{"client_event_id":"唯一ID","message":"真实进度"}`。Codex的最终JSON格式：

```json
{"kind":"candidate","summary":"本步交付摘要","content":"完整可审阅内容","choices":["可选择的候选"],"artifacts":["相对路径.md"]}
```

`kind: blocked` 将任务停在失败/待处理状态，不能批准。服务分配候选ID、版本及SHA-256，并把附件复制到workspace之外的候选目录，后续改工作稿不改变待审附件。单附件64MB，上限30个；大视频需另做交付。路径不能绝对、上跳或经过符号链接。

可替换执行器的接口见 `CodexRunner`：availability、launch、stop、close；jobs维护当前runId和token。Agent HTTP写入使用 `Authorization: Bearer <run_token>`，地址通过 `XIXI_WORKBENCH_URL`、令牌通过 `XIXI_RUN_TOKEN` 注入子进程环境，不能用于网页审批。事件包含 client_event_id/message，结果使用上述JSON。当前Codex通过stdout和文件回传即可，不依赖沙箱允许localhost网络。

接口支持逻辑审批隔离，但同一OS账号/文件系统下的进程不构成恶意租户隔离；不将本服务反向代理到公网。UI令牌、模型登录和用户输入不进入分发包。

## 实时预览与状态

步骤5–7由Agent读取固定版本Motion Showreel并在任务 workspace/motion 制作。原生progress.mjs发布经过自查的镜头和阶段副本，界面自动展示。空工程显示真实待制作状态，不复制原型示例冒充生成结果。进度窗口使用独立本机源，不能读取工作台令牌。此接入保持只读，不开放MP4导出；需要后续单独接入导出审批和成片验收。

候选记录生成时最新motion_revision，工作台可传视频版本反馈。当前候选哈希覆盖文本及附件快照，不作为整个Motion工程不可变签名；视频文件正式验收须另外按交付版本核验。

每个任务复用同一 workspace，每轮执行使用新的 run_id；正式文件由交付负责人从确认候选归档。任务和事件在同一JSON中原子替换保存，一份数据目录只允许一个服务。重启后running标记interrupted，不自动重放可能产生副作用的执行；等用户重试。取消终止管理的进程组，30分钟超时停止。仍须检查已写出的文件和任何外部结果；不会声称撤销已经发生的副作用。

工作台确认是本机事实记录，尚未同步到GitLink Issue，不等于团队正式批准。数据复盘、平台发布、跨机器共享、Claude适配、自动导出仍未实现。

## 验证

`cd console && npm run check && npm test` 检查既有编辑器行为与新增任务状态、候选版本、附件安全、幂等确认、过期回传、SSE续传、重启恢复、角色权限及Codex进程协议。测试夹具明确标识，不代替真实模型连通验证。

Codex协议参考：[OpenAI 官方非交互模式说明](https://learn.chatgpt.com/docs/non-interactive-mode)。
