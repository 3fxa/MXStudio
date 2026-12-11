# 从当前 Agent 接入 MXStudio

工作台在本机端口接收网页操作并保存任务。加载 Skill 的 Agent 使用自己的模型和工具执行当前阶段。宿主需要能运行本机命令、访问该端口并读写任务目录。

## 领取与提交

在源码或安装包的根目录运行。首次使用按[安装说明](../INSTALL.md)准备依赖。由宿主直接执行 `node scripts/start.mjs --background --port 0`，再用宿主的浏览器打开启动器返回的完整链接。同一任务目录再次启动会复用当前服务。

1. 用户在网页创建或选择任务。运行 `node scripts/host.mjs list` 找到对应的任务编号。
2. 运行 `node scripts/host.mjs wait <task_id>`。有工作时读取返回的 `stage.prompt`、`schema`、`workspace` 和 `required_artifacts`。已有任务可随时用 `read <task_id>` 查询。单次等待最多约 45 秒，返回空阶段时按任务状态决定是否继续等待。
3. 在本轮工作目录完成制作，按该阶段的 schema 将候选或阻塞原因存为 JSON。运行 `node scripts/host.mjs submit <task_id> <run_id> <结果.json>`。工作台校验结果、冻结附件，并在视频阶段渲染预览。
4. 用户在网页查看候选并选择确认或返修。持续制作时继续等待同一个任务，按新一轮的运行编号提交。若收到 409，应重新读取当前阶段，避免用旧稿覆盖返修稿。

CLI 自动读取工作台的本机连接信息。直接使用 HTTP 的宿主也可以通过同一端口读取任务、获取阶段、提交结果。请求体和事件流见 [工作台接口](agent-workbench-api.md)。设置自定义数据目录时，服务和 CLI 使用相同的 `XIXI_DATA_DIR`。服务重启后，网页可重试中断的任务。提交响应中断时，先用 `read` 确认原任务状态和当前运行编号。

结果对象包含 `kind`、`summary`、`content`、`choices`、`artifacts`。选题的 `choice_details` 与选项一一对应。附件路径相对于本轮工作目录，所缺的输入或执行条件写入 `blocked` 结果。

## 选择制作模型

启动时，宿主将能确认的当前模型及本会话可调用的备选模型交给启动器。工作台默认跟随启动会话。若宿主只能确认继承关系，网页显示「跟随当前会话」。用户可在右上角为随后领取的阶段选择模型，或恢复跟随。

新启动或复用服务时，启动器通过 `POST /api/host/models/register` 注册模型。网页通过 `GET /api/host/models` 查询选项，通过 `POST /api/host/models` 更新所选模型；设为 `null` 即继承。每轮首次领取时确定该轮使用的模型。

领取阶段后读取 `stage.model`。值为 `null` 时由当前会话制作；有具体 ID 时，通过宿主原生的模型选择或委派工具指定该 ID，等待该模型产出本轮候选，再用 `host.mjs submit … --model <id>` 回传。若所选模型不可用，报告这一轮被阻塞，让用户重新选择后重试。

## 视频制作工具与抽帧

第 6 步先提交可播放短段，用户在网页确认风格。第 7 步沿用已确认的工程快照制作完整场景。宿主可在任务工作目录运行下列命令抽帧，输出的 PNG 用于核查画面。

```sh
node <运行时目录>/console/scripts/render-draft-frames.mjs <画幅> <清单相对路径> [全片秒数...]
```

清单格式见 [Motion 场景格式](../console/scripts/motion-format.md)。需要配音时，使用已确认的口播快照及 [本机配音脚本](../skills/sync-narration-audio/references/workbench.md)。用户确认整片后，工作台根据对应的预览版本导出视频和封面，当前 Agent 提供平台文案。发布由运营人员完成。
