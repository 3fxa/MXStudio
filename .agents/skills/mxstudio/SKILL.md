---
name: mxstudio
description: 安装、打开或排查 MXStudio 本机科普视频工作台。用户说「打开工作台」或「打开 MXStudio 工作台」，或要开始、接续 MXStudio 制作任务时使用。由加载本 Skill 的当前 Agent 从课程原文或字幕完成选题、口播、动态短段、逐镜制作和审片，交付成片、封面和平台文案。
---

# MXStudio 创作工作台

从此 SKILL.md 所在目录解析下文的脚本。安装后的 Skill 包含工作台运行时、视频制作 Skill `mx-studio` 和 Motion Showreel 的预览组件。

## 由当前 Agent 执行

由加载本 Skill 的会话完成创作。宿主需要能运行本机命令、读写任务工作目录并访问本机 HTTP。准备 Node.js 22+、npm、FFmpeg（libx264）及 ffprobe。首次从源码或解压目录使用，在本文件所在目录运行下方命令。

启动前读取当前宿主提供的可信模型元数据。如果宿主公开了本会话的准确模型 ID，给启动命令追加 `--current-model <id>`。从当前会话可用的、能指定模型的执行或委派工具中取得可调用选项，每个 ID 追加一次 `--available-model <id>`。例如在 Codex 中，读取当前工具的 `model` 参数枚举。只传本次允许调用且能实际取得结果的 ID；模型系列名、猜测或历史列表不能用作本次注册。缺少确切当前模型时省略 `--current-model`。没有可选项时省略 `--available-model`，网页仍可选择「跟随当前会话」。重新启动并复用工作台时也传入本次会话的能力。

```sh
node scripts/start.mjs --setup --check
node scripts/start.mjs --open --port 0
```

保持服务运行，把启动器显示的本机链接交给用户。若要安装到其他助手，从源码或发行包运行 `node scripts/install.mjs --skills-dir "<助手的技能父目录>"`。启动器按锁文件安装渲染依赖并准备 Chromium。任务默认保存在 `~/.mxstudio/workbench/executors/host`，也可通过 `XIXI_DATA_DIR` 指定位置；所有命令使用相同设置。

1. 用户在网页创建或接续任务。执行 `node scripts/host.mjs list` 获取任务编号，按用户指定的课程选择任务。
2. 执行 `node scripts/host.mjs wait <task_id>` 并读取本轮的 `stage.model`。为 `null` 时由当前会话执行；为模型 ID 时，用宿主支持的执行或委派工具，把该 ID 作为实际的 `model` 参数传入，连同 `stage.prompt`、`workspace`、`schema` 和 `required_artifacts` 一并交给该模型，等待它完成。在给定目录校对本轮附件，按用户授权使用音源。
3. 将实际结果对象保存成 JSON，执行 `node scripts/host.mjs submit <task_id> <run_id> <结果文件路径>`。指定模型成功执行时，追加 `--model <实际执行的模型 ID>`。继承时仅在确知实际模型的情况下提供该参数。遇到指定模型不可调用、委派失败或无法核实是否由其完成时，按本轮 schema 提交 `kind: "blocked"`，写明原因，省略未经核实的模型。把用户选的 ID 抄进命令不能代替执行。工作台校验并冻结提交内容，后续确认或返修使用网页反馈和新的 run_id。
4. wait 每次最多等 45 秒。用户正在操作时可继续等待；会话恢复后用同一任务编号接续。用户仅要求打开页面时交付链接即可。需要持续制作时保持会话运行，直到任务完成、被取消或需要用户处理失败。

## 制作与交付

工作台的主流程为课程输入 → 选题 → 研究与计划 → 口播稿 → 视频制作 → 材料包。确认口播后，当前 Agent 按 `mx-studio` Skill 将确认稿制作成动态短段，再沿用确认的短段工程制作完整视频。Motion Showreel 的预览框显示当前制作阶段、镜头和可播放版本。

工作台按当前版本记录每次确认。确认动态短段后沿用其工程制作完整视频。用户可按镜头或秒数返修。第 8 步确认预览后，第 9 步从对应版本导出所选画幅的 MP4 和封面，当前 Agent 根据已确认口播准备平台文案。

小红书文案在同一张卡片内逐行点击复制，点击封面或视频会打开文件所在的文件夹。用户在小红书创作中心手动粘贴文案、上传素材和发布。其他平台可下载对应材料包。

安装及依赖问题见[安装说明](INSTALL.md)，任务恢复、数据位置与阶段接口见[接入说明](references/integration.md)。
