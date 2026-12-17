# Codex 接入 MXStudio

工作台在本机端口接收网页操作并保存任务。加载 Skill 的 Agent 使用自己的模型和工具执行当前阶段。宿主需要能运行本机命令、访问该端口并读写任务目录。

## 资料处理

由宿主 Agent 按本轮提示读取文件、仓库、网页、影音等资料。实际可访问范围取决于本轮宿主权限与工具。B 站 AI 字幕等可选工具由资料整理 Agent 按需通过 submit 请求，再次 wait 获取结果。扫码后的新一轮使用新 run_id。工具请求和最终候选见[接口说明](workbench-api.md)。

## 领取与提交

在源码或安装包的根目录运行。首次使用按[安装说明](install.md)准备依赖。由宿主直接执行 `node scripts/start.mjs --background --open --port 0`。启动器在新建或复用服务后调用用户的系统默认浏览器，Agent 无需再开侧栏。只需要本机链接时将 `--open` 换成 `--no-open`。远程会话按[主 Skill](../SKILL.md)使用前台服务和宿主预览入口。

1. 用户在网页创建或选择任务，运行 `node scripts/host.mjs list` 找到对应的任务编号。Agent 也可以直接创建并启动任务。
2. 运行 `node scripts/host.mjs wait <task_id>`。有工作时读取返回的 `stage.prompt`、`schema`、`workspace` 和 `required_artifacts`。已有任务可随时用 `read <task_id>` 查询。单次等待最多约 45 秒，返回空阶段时按任务状态决定是否继续等待。
3. 在本轮工作目录完成制作，按该阶段的 schema 将候选或阻塞原因存为 JSON。运行 `node scripts/host.mjs submit <task_id> <run_id> <结果.json>`。若 `stage.agent.requires_id` 为真，提交候选时追加 `--agent-id <独立会话 ID>`。工作台校验并冻结附件。
4. 资料整理完成后自动继续 wait，交给新建的选题 Agent。用户在网页选择题目或返修。持续制作时继续等待同一个任务，按新一轮的运行编号提交。若收到 409，应重新读取当前阶段，避免用旧稿覆盖返修稿。

CLI 自动读取工作台的本机连接信息。直接使用 HTTP 的宿主也可以通过同一端口读取任务、获取阶段、提交结果。请求体和事件流见 [工作台接口](workbench-api.md)。设置自定义数据目录时，服务和 CLI 使用相同的 `XIXI_DATA_DIR`。服务重启后，网页可重试中断的任务。提交响应中断时，先用 `read` 确认原任务状态和当前运行编号。

结果对象包含 `kind`、`summary`、`content`、`choices`、`artifacts`。选题的 `choice_details` 与选项一一对应。附件路径相对于本轮工作目录，所缺的输入或执行条件写入 `blocked` 结果。

## 从已有口播稿直接制作

将任务 JSON 和原稿放在宿主可读取的位置。例如 `task.json` 引用同目录下的 `narration.md`。

```json
{
  "schema_version": 1,
  "start_from": "narration",
  "inputs": [{"type": "narration", "file": "narration.md"}],
  "goal": "video",
  "formats": ["portrait_3_4"],
  "audio_mode": "generate",
  "review_points": ["final_preview"]
}
```

```sh
node scripts/host.mjs create /path/to/task.json --start
node scripts/host.mjs wait <task_id>
node scripts/host.mjs get <task_id>
```

CLI 将 `inputs[].file` 相对于任务 JSON 解析并读取。HTTP 调用和 CLI 均可直接传 `inputs[].content`。工作台保存原稿快照，按其版本制作动画与配音。`final_preview` 会停在最终预览，可在确认前按镜头或秒数提出返修。用户授权自动完成时可传 `review_points: []`。任务目标为 `video` 时工作台直接导出 MP4 和可编辑工程 ZIP，调用 `get` 可读取附件 ID，网页和 [候选附件接口](workbench-api.md) 均可下载。

其他入口使用 `start_from: "course"` 或 `"topic"`。链接或文本填 `course_material`，本机原始文件可填 `source_files: [{"file":"./资料.pdf"}]`，已有选题填 `inputs: [{"type":"topic","content":"选题正文"}]`。例如指定 `goal: "topics"` 只获取选题，指定 `goal: "narration"` 从已给选题直接写稿。只提交 `course_material` 或 `source_files` 时默认整理资料并自动生成选题。

如果用户希望先保存当前结果，再决定是否继续，创建时增加 `progression: "manual"`。`get` 返回当前结果及 `task.next`。用户确认继续时，运行 `node scripts/host.mjs continue <task_id> <next.json>`，在 `next.json` 中传当前 `run_id`、`revision`，以及本步需要的选题或制作设置。工作台网页用同一个接口处理「下一步」。

## 选择制作模型

启动时，宿主将能确认的当前模型及本会话可调用的备选模型交给启动器。工作台默认跟随启动会话。若宿主只能确认继承关系，网页显示「跟随当前会话」。用户可在右上角为随后领取的阶段选择模型，或恢复跟随。

新启动或复用服务时，启动器通过 `POST /api/host/models/register` 注册模型。网页通过 `GET /api/host/models` 查询选项，通过 `POST /api/host/models` 更新所选模型；设为 `null` 即继承。每轮首次领取时确定该轮使用的模型。

当 `stage.agent.context` 为 `fresh` 时，按 run_id 启动独立新会话，只传本轮提示、工作目录、schema 与必要附件要求。两个阶段可以使用同一模型。无法启动独立会话时提交 blocked。

领取阶段后读取 `stage.model`。值为 `null` 时继承当前模型；有具体 ID 时，通过宿主原生的模型选择或委派工具指定该 ID，等待该模型产出本轮候选，再用 `host.mjs submit … --model <id>` 回传。若所选模型不可用，报告这一轮被阻塞，让用户重新选择后重试。

## Hermes 自动执行

Hermes 启动或复用时带 `--hermes`。启动器检测到 `HERMES_SESSION_ID` 时也会启用。`--host` 可显式改为手动领取。需要本机 Hermes CLI 支持 `chat --oneshot --query-file - --format stream-json`。使用宿主传来的 `--current-model`，未提供则使用 Hermes 默认模型。

使用 `--hermes-acp` 时，工作台通过本机 `hermes acp` 的标准输入输出发送 ACP 请求。需要支持协议版本 1 和 `session/load`。首次运行用 `session/new`，同一阶段返修复用进程，跨阶段通过 `session/load` 恢复，只接收本轮回复。恢复失败会明确报错，不自动另开会话或改走 CLI。ACP 的工具集由本机 Hermes 的 `platform_toolsets.acp` 控制。支持 `accept_edits` 时工作台选择该模式，仍需交互审批的操作会取消并提示检查权限。工作台不修改全局配置。

自动执行在同一任务、同一模型内按实际会话 ID 续接。CLI 模式通过 `--resume` 沿用对话。任务目录的 `hermes-session.json` 保存模型、连接方式和会话 ID。同一任务续接时请保持原启动选项。新任务和分叉各自开始。资料整理、选题、研究计划、口播稿、动态短段、动画工程和发布文案共用任务工作目录和同一个 Hermes 会话。Hermes 在创建会话时确定工具权限，恢复时无法更改。CLI 模式的新任务从第一步起使用相同的 `file,web,terminal,vision` 工具集，沿用本机审批设置。资料整理可请求补充方法。选题以本轮已确认的大纲和正文快照为准，避免沿用历史草稿。Hermes 的实际会话 ID 随候选保存。工作台仍负责整片预览和视频导出，原有人工确认步骤保留。选择其他宿主模型时由宿主会话领取。手动模式下页面若显示「待领取」，将页面给出的任务编号发回启动工作台的会话即可，无需重复创建。
Hermes 通过 UTF-8 管道接收输入。返回文本可在一个 JSON 对象前后附带说明。每轮解析失败最多重试一次。能识别出阶段字段的 JSON 草稿只修复格式。遇到问候语、空回复、JSON 字符串或数组时，工作台会带上原始任务和附件要求重新执行本轮。第 1 步大纲和逐字稿校验失败时，最多返修两次。返修沿用本轮会话，带上上次提交和校验意见，要求先读取原正文附件。

Hermes 执行失败或 JSON 修复失败且有标准错误输出时，任务提示会给出任务目录内的 `runs/<runId>/hermes-<序号>.stderr.log`。本机只保留末尾最多 16,384 个字符，过滤常见凭证行和网址。任务事件不包含日志正文。日志仍可能含本机路径或资料片段，分享前请检查。

## 视频制作工具与抽帧

第 6 步先提交可播放短段，用户在网页确认风格。第 7 步沿用已确认的工程快照制作完整场景。宿主可在任务工作目录运行下列命令抽帧，输出的 PNG 用于核查画面。

```sh
node <运行时目录>/console/scripts/render-draft-frames.mjs <画幅> <清单相对路径> [全片秒数...]
```

清单格式见 [Motion 场景格式](../console/scripts/motion-format.md)。需要配音时，使用已确认的口播快照及 [本机配音脚本](../skills/sync-narration-audio/references/workbench.md)。用户确认整片后，工作台根据对应的预览版本导出视频和封面，当前 Agent 提供平台文案。发布由运营人员完成。
