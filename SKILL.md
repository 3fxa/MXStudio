---
name: mxstudio
description: 安装、打开或排查 MXStudio 科普视频工作台。用户说「打开沐曦Studio工作台」「打开 MXStudio 工作台」或要开始、接续 MXStudio 制作任务时使用。由加载本 Skill 的当前 Agent 从仓库、文档、视频或其他资料完成选题、口播、关键镜头、逐镜制作和审片，交付成片、封面和平台文案。
---

# Codex 工作台操作入口

从此 SKILL.md 所在目录解析下文的脚本。主 Skill 负责启动工作台、领取任务和提交结果。八个子 Skill 随主包安装，在进入相应阶段时按下表读取。

## 执行方式

由 Hermes 打开本机工作台时，使用 `node scripts/start.mjs --background --open --port 0 --hermes`，按下文提供可信的当前模型 ID。新建和复用服务都传入 `--hermes`。工作台通过 Hermes ACP 自动执行各个 Agent 阶段，每个任务的资料、选题、口播和发布材料沿用主会话，视频制作和返修共用单独的视频会话。网页显示「Hermes 自动执行」时不要重复领取。工具和委派由 Hermes 配置决定。可用 hermes acp --check 检查依赖，内容阶段默认限时 30 分钟，视频阶段 60 分钟，等待子任务最多 15 分钟，JSON 和正文格式各最多自动返修 3 次。启动前可分别设置 MXSTUDIO_HERMES_TIMEOUT_MS、MXSTUDIO_HERMES_WAIT_MS、MXSTUDIO_HERMES_MAX_REPAIRS，使用正整数，时间单位为毫秒。用户要求手动领取时改用 `--host`。

用户指定 Luna 自动执行时，确认本机已登录的 Codex CLI 可调用 gpt-6-luna，运行 `node scripts/start.mjs --background --open --port 0 --luna`。工作台会自动领取新启动的阶段，在任务工作目录运行 Codex CLI。不要再用 host.mjs 重复提交。选择跟随会话可恢复手工领取。未指定自动执行的宿主按下文接入。

## 由当前 Agent 执行

由加载本 Skill 的会话协调创作。宿主需要能运行本机命令、读写任务工作目录并访问本机 HTTP。新机器按[安装说明](docs/install.md)一次性准备依赖。已经安装的工作台可直接打开。

启动前读取当前宿主提供的可信模型元数据。如果宿主公开了本会话的准确模型 ID，给启动命令追加 `--current-model <id>`。从当前会话可用的、能指定模型的执行或委派工具中取得可调用选项，每个 ID 追加一次 `--available-model <id>`。例如在 Codex 中，读取当前工具的 `model` 参数枚举。只传本次允许调用且能实际取得结果的 ID；模型系列名、猜测或历史列表不能用作本次注册。缺少确切当前模型时省略 `--current-model`。没有可选项时省略 `--available-model`，网页仍可选择「跟随当前会话」。重新启动并复用工作台时也传入本次会话的能力。

```sh
node scripts/start.mjs --background --open --port 0
```

本机用宿主的命令工具直接执行。首次启动和复用已有服务时，均由启动器调用用户的系统默认浏览器。不要再用 Agent 侧栏或内置浏览器重复打开。用户明确要求只启动服务、只给链接或使用内置浏览器时，将 `--open` 换成 `--no-open`，按要求处理完整链接。系统无法自动打开时，提供启动器返回的完整本机链接，供用户在浏览器中打开。

跳过临时 `.command` 脚本和新开的 Terminal 窗口。首次安装或排障才检查渲染依赖。后台启动失败时向用户说明原因和启动器提供的日志位置。

远程会话用受控的前台服务，省略 `--background` 和 `--open`，使用宿主分配的端口（未分配时用 `--port 0`），通过宿主的预览入口交付工作台。

若要安装到其他助手，从源码或发行包运行 `node scripts/install.mjs --skills-dir "<助手的技能父目录>"`。启动器按锁文件安装渲染依赖并准备 Chromium。任务默认保存在 `~/.mxstudio/workbench/executors/host`，也可通过 `XIXI_DATA_DIR` 指定位置。所有命令使用相同设置。

1. 用户在网页创建或接续任务时，执行 `node scripts/host.mjs list` 获取任务编号。Agent 可用 `node scripts/host.mjs create <task.json> --start` 直接创建并启动指定目标的任务。[输入、目标及 CLI 示例](docs/agent-integration.md)
2. 执行 `node scripts/host.mjs wait <task_id>`。读取 `stage.model`，为 `null` 时沿用当前模型，有具体 ID 时用宿主执行工具指定该模型。将 `stage.prompt`、`workspace`、`schema`、`required_artifacts` 交给执行者。
3. `stage.agent.context` 为 `fresh` 时，每个新 run_id 都要创建独立 Agent。Codex 使用不继承历史的委派（`fork_turns: "none"`），Hermes 使用独立新会话。只传本轮任务，不传父会话、上轮对话或工具历史。无法独立执行或无法使用指定模型时，提交 `kind: "blocked"` 并说明原因。
4. 将结果保存成 JSON，执行 `node scripts/host.mjs submit <task_id> <run_id> <结果文件路径>`。指定模型完成时追加 `--model <实际执行的模型 ID>`。若 `stage.agent.requires_id` 为真，提交候选时还要追加 `--agent-id <宿主返回的独立会话 ID>`。不能用模型名或运行编号代替会话 ID。
5. wait 每次最多等 45 秒。持续制作时按同一任务编号接续，直到完成、取消或需要用户操作。仅要求打开页面时交付链接即可。

## 资料输入与选题

资料整理 Agent（`material_reader`）自主决定获取方式、分工、章节结构和正文份数。左栏交付 Markdown 大纲，右栏交付一份或多份 Markdown 逐字稿或整理稿，注明各来源的缺口。若它请求可选工具，通过 submit 提交请求，重新 wait，按更新后的 prompt 与 schema 继续整理。遇到登录提示请用户在工作台扫码，恢复后使用最新 run_id。

整理完成后自动继续 wait 同一任务，派一个全新的选题 Agent（`topic_planner`）读取大纲和正文快照。工作台同时提供课程资料中的原始链接，供选题 Agent 按需回查。两个 Agent 可共用模型。等选题出来再让用户选择。

## 制作与交付

### 按阶段读取子 Skill

从本文件所在目录打开下列指引，按工作台给出的当前阶段和交付格式执行。

| 需要完成的工作 | 子 Skill 名称与入口 |
| --- | --- |
| 根据大纲和总结或逐字稿提炼独立选题 | [select-course-topics](skills/select-course-topics/SKILL.md) |
| 把已选题目写成口播稿和分镜 | [write-narration-storyboard](skills/write-narration-storyboard/SKILL.md) |
| 统筹关键帧、分镜、音画与成片，处理制作反馈 | [produce-course-video](skills/produce-course-video/SKILL.md) |
| 实现三个可播放的关键镜头，沿用该工程扩展整片 | [animate-explainer-scenes](skills/animate-explainer-scenes/SKILL.md) |
| 为讲解角色编排表情、动作和出入场 | [animate-character](skills/animate-character/SKILL.md) |
| 为确认稿配音或使用已有录音，对齐字幕与动作 | [sync-narration-audio](skills/sync-narration-audio/SKILL.md) |
| 审查口播、视频、发布材料或工作台改动，复核返修 | [review-deliverables](skills/review-deliverables/SKILL.md) |
| 准备各平台的标题、文案、封面及成片交接 | [prepare-publishing-kit](skills/prepare-publishing-kit/SKILL.md) |

工作台左侧显示资料输入 → 选题 → 口播稿 → 视频制作 → 发布材料。网页用户可以从已有材料对应的环节进入，资料整理后自动生成选题，后续按需点击「下一步」。Agent 已明确获准完成某个制作目标时，可通过 CLI 按指定输入和目标启动。Motion Showreel 的预览框显示实际制作阶段、镜头和可播放版本。

工作台按当前版本记录每次确认。新任务默认确认三个关键镜头和成片。优先使用[结构化分镜](console/scripts/storyboard-format.md)。制作中可改稿，保留原始版本并按最新稿同步配音。旧任务继续复用动态短段。用户可按镜头或秒数返修。成片目标交付所选画幅的 MP4 和可编辑工程，材料包目标另外准备封面和平台文案。

小红书文案在同一张卡片内逐行点击复制，点击封面或视频会打开文件所在的文件夹。用户在小红书创作中心手动粘贴文案、上传素材和发布。其他平台可下载对应材料包。

安装及依赖问题见[安装说明](docs/install.md)，任务恢复、数据位置与阶段接口见[接入说明](docs/agent-integration.md)。
