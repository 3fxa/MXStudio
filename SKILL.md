---
name: mxstudio
description: 安装、打开或排查 MXStudio 科普视频工作台。用户说「打开沐曦Studio工作台」「打开 MXStudio 工作台」或要开始、接续 MXStudio 制作任务时使用。由加载本 Skill 的当前 Agent 从课程原文或字幕完成选题、口播、动态短段、逐镜制作和审片，交付成片、封面和平台文案。
---

# Codex 工作台操作入口

从此 SKILL.md 所在目录解析下文的脚本。主 Skill 负责启动工作台、领取任务和提交结果。八个子 Skill 随主包安装，在进入相应阶段时按下表读取。

## 由当前 Agent 执行

由加载本 Skill 的会话完成创作。宿主需要能运行本机命令、读写任务工作目录并访问本机 HTTP。新机器按[安装说明](docs/install.md)一次性准备依赖。已经安装的工作台可直接打开。

启动前读取当前宿主提供的可信模型元数据。如果宿主公开了本会话的准确模型 ID，给启动命令追加 `--current-model <id>`。从当前会话可用的、能指定模型的执行或委派工具中取得可调用选项，每个 ID 追加一次 `--available-model <id>`。例如在 Codex 中，读取当前工具的 `model` 参数枚举。只传本次允许调用且能实际取得结果的 ID；模型系列名、猜测或历史列表不能用作本次注册。缺少确切当前模型时省略 `--current-model`。没有可选项时省略 `--available-model`，网页仍可选择「跟随当前会话」。重新启动并复用工作台时也传入本次会话的能力。

```sh
node scripts/start.mjs --background --open --port 0
```

本机用宿主的命令工具直接执行。首次启动和复用已有服务时，均由启动器调用用户的系统默认浏览器。不要再用 Agent 侧栏或内置浏览器重复打开。用户明确要求只启动服务、只给链接或使用内置浏览器时，将 `--open` 换成 `--no-open`，按要求处理完整链接。系统无法自动打开时，提供启动器返回的完整本机链接，供用户在浏览器中打开。

跳过临时 `.command` 脚本和新开的 Terminal 窗口。首次安装或排障才检查渲染依赖。后台启动失败时向用户说明原因和启动器提供的日志位置。

远程会话用受控的前台服务，省略 `--background` 和 `--open`，使用宿主分配的端口（未分配时用 `--port 0`），通过宿主的预览入口交付工作台。

若要安装到其他助手，从源码或发行包运行 `node scripts/install.mjs --skills-dir "<助手的技能父目录>"`。启动器按锁文件安装渲染依赖并准备 Chromium。任务默认保存在 `~/.mxstudio/workbench/executors/host`，也可通过 `XIXI_DATA_DIR` 指定位置。所有命令使用相同设置。

1. 用户在网页创建或接续任务时，执行 `node scripts/host.mjs list` 获取任务编号。Agent 可用 `node scripts/host.mjs create <task.json> --start` 直接创建并启动指定目标的任务。[输入、目标及 CLI 示例](docs/agent-integration.md)
2. 执行 `node scripts/host.mjs wait <task_id>` 并读取本轮的 `stage.model`。为 `null` 时由当前会话执行；为模型 ID 时，用宿主支持的执行或委派工具，把该 ID 作为实际的 `model` 参数传入，连同 `stage.prompt`、`workspace`、`schema` 和 `required_artifacts` 一并交给该模型，等待它完成。在给定目录校对本轮附件，按用户授权使用音源。
3. 将实际结果对象保存成 JSON，执行 `node scripts/host.mjs submit <task_id> <run_id> <结果文件路径>`。指定模型成功执行时，追加 `--model <实际执行的模型 ID>`。继承时仅在确知实际模型的情况下提供该参数。遇到指定模型不可调用、委派失败或无法核实是否由其完成时，按本轮 schema 提交 `kind: "blocked"`，写明原因，省略未经核实的模型。把用户选的 ID 抄进命令不能代替执行。工作台校验并冻结提交内容，后续确认或返修使用网页反馈和新的 run_id。
4. wait 每次最多等 45 秒。用户正在操作时可继续等待；会话恢复后用同一任务编号接续。用户仅要求打开页面时交付链接即可。需要持续制作时保持会话运行，直到任务完成、被取消或需要用户处理失败。

## 制作与交付

### 按阶段读取子 Skill

从本文件所在目录打开下列指引，按工作台给出的当前阶段和交付格式执行。

| 需要完成的工作 | 子 Skill 名称与入口 |
| --- | --- |
| 整理课程原文、字幕或转写，提炼独立选题 | [select-course-topics](skills/select-course-topics/SKILL.md) |
| 把已选题目写成研究计划、口播稿和分镜 | [write-narration-storyboard](skills/write-narration-storyboard/SKILL.md) |
| 统筹关键帧、分镜、音画与成片，处理制作反馈 | [produce-course-video](skills/produce-course-video/SKILL.md) |
| 实现可播放的 HTML 动效短段，沿用该工程扩展整片 | [animate-explainer-scenes](skills/animate-explainer-scenes/SKILL.md) |
| 为讲解角色编排表情、动作和出入场 | [animate-character](skills/animate-character/SKILL.md) |
| 为确认稿配音或使用已有录音，对齐字幕与动作 | [sync-narration-audio](skills/sync-narration-audio/SKILL.md) |
| 审查口播、视频、发布材料或工作台改动，复核返修 | [review-deliverables](skills/review-deliverables/SKILL.md) |
| 准备各平台的标题、文案、封面及成片交接 | [prepare-publishing-kit](skills/prepare-publishing-kit/SKILL.md) |

工作台左侧显示课程输入 → 选题 → 研究与计划 → 口播稿 → 视频制作 → 发布材料。网页用户可以从已有材料对应的环节进入，每一步完成后按需点击「下一步」。Agent 已明确获准完成某个制作目标时，可通过 CLI 按指定输入和目标启动。Motion Showreel 的预览框显示实际制作阶段、镜头和可播放版本。

工作台按当前版本记录每次确认。已有动态短段时可沿用其工程制作完整视频。用户可按镜头或秒数返修。成片目标交付所选画幅的 MP4 和可编辑工程，材料包目标另外准备封面和平台文案。

小红书文案在同一张卡片内逐行点击复制，点击封面或视频会打开文件所在的文件夹。用户在小红书创作中心手动粘贴文案、上传素材和发布。其他平台可下载对应材料包。

安装及依赖问题见[安装说明](docs/install.md)，任务恢复、数据位置与阶段接口见[接入说明](docs/agent-integration.md)。
