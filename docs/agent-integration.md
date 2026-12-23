# Codex 接入 MXStudio

Hermes 自动执行使用 ACP 持久会话和任务范围内的 MCP 工具，资料按需读取，候选由工具提交，聊天回复不承担 JSON 协议。见 [Hermes 原生工具交接](hermes-handoff.md)。以下领取与提交协议仍适用于普通宿主 Agent。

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
  "review_points": ["short_preview", "final_preview"]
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

Hermes 启动或复用时带 `--hermes`。启动器检测到 `HERMES_SESSION_ID` 时也会启用。`--host` 可显式改为手动领取。使用 `hermes acp --check` 检查本机 ACP 支持。使用宿主传来的 `--current-model`，未提供则使用 Hermes 默认模型。

各 Agent 阶段由 Hermes 自动领取，每个任务按需创建内容主会话和独立视频会话。关键镜头、制作、预览与视频导出使用视频会话，发布材料回到主会话。重启后用 session/load 恢复，恢复失败时以当前资料重新建立会话。派生任务不继承会话。工作台保存会话 ID，校验交付物并管理用户确认。Hermes 自主选择工具、Skill、子 Agent 和检查方式，实际可用能力取决于本机 ACP 配置。工作台不传工具白名单，不禁用规则或记忆。默认每阶段 30 分钟，视频 60 分钟，子任务等待最多 15 分钟，JSON 和正文格式各最多返修 3 次。启动前可设置 `MXSTUDIO_HERMES_TIMEOUT_MS`、`MXSTUDIO_HERMES_WAIT_MS`、`MXSTUDIO_HERMES_MAX_REPAIRS`。
支持 `accept_edits` 时使用该模式，以便写入任务文件。额外授权请求会停止本轮，由用户在 Hermes 中处理后重试。选择外部宿主模型后由对应宿主领取。手动模式下页面若显示「待领取」，将页面给出的任务编号发回启动工作台的会话即可，无需重复创建。

Hermes ACP 使用 UTF-8 管道。回复可在单个 JSON 对象前后附加说明。资料正文或口播稿附件漏交时，工作台在当前会话中请求一次补交。视频阶段仍走原有校验和返修流程。

如果执行失败并有诊断信息，任务会提示本机日志 `runs/<runId>/hermes.stderr.log`。日志只记录过滤后的有限错误信息。分享前请检查是否还有私人资料或路径。任务事件不包含原始错误输出。

## Luna 自动执行

在“跟随当前会话”模式下启动的任务若还在等 Agent 领取，可先选择自动执行模型，再点“让 Luna 接手当前步骤”。已经领取的阶段由原执行者完成，切换模型只影响后续步骤。

制作[结构化分镜](../console/scripts/storyboard-format.md)时，在本轮工作目录运行 `node <MXStudio>/console/scripts/check-storyboard.mjs` 检查拍号、组件输入、字幕与音频版本。确认后导出的 ZIP 保留原始分镜和展开关键镜头后的 `storyboard.resolved.json`，可据此逐镜返修。混合绘制模块、配音和编译后的每种画幅清单在 `source/` 中。

本机安装并登录 Codex CLI 后，用 `node scripts/start.mjs --background --port 0 --luna` 开启。新启动的模型任务使用 gpt-6-luna，工作台保留确认与导出权限。资料整理与选题分别使用全新的临时会话。选题只读，制作文件时使用 workspace-write，审片另开只读会话，采样每画幅首尾及中间镜头，最多 12 帧。自动返修最多两轮，检查失败保留草稿并指出问题。抽帧不能代替连续观看和试听。切回跟随会话后，新任务由外部 Agent 领取。

## 视频制作工具与抽帧

新任务的第 6 步提交三个动态关键镜头，第 7 步复用已确认工程库和模块生成整片。按[结构化分镜](../console/scripts/storyboard-format.md)提交 storyboard.json，运行 `node <运行时目录>/console/scripts/check-storyboard.mjs` 可在任务 workspace 只读校验。特殊项目仍可直接提供 v2 工程。宿主可在任务工作目录运行下列命令抽帧，输出的 PNG 用于核查画面。

```sh
node <运行时目录>/console/scripts/render-draft-frames.mjs <画幅> <清单相对路径> [全片秒数...]
```

清单格式见 [Motion 场景格式](../console/scripts/motion-format.md)。需要配音时，使用已确认的口播快照及 [本机配音脚本](../skills/sync-narration-audio/references/workbench.md)。用户确认整片后，工作台根据对应的预览版本导出视频和封面，当前 Agent 提供平台文案。发布由运营人员完成。
