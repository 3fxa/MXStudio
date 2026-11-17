---
name: xixi-workbench
description: 启动科普曦曦本机创作工作台，由网页输入视频任务、审阅和返修各阶段成果，使用已登录的 Codex CLI 执行九步制作并查看 Motion Showreel 实时进度。用于打开或排查本工作台，不代替用户批准下一阶段或公开发布。
---

# 科普曦曦工作台

使用此 Skill 所在目录的 `scripts/start.mjs` 启动。它能识别仓库中的 Skill，也能识别包含 `runtime/` 的安装包；不依赖开发者机器路径。

1. 运行 `node <skill目录>/scripts/start.mjs --check`，确认 Node.js ≥22 和 Codex CLI 可用。Codex 需由用户在本机完成登录；不要读取或复制登录凭据。
2. 运行 `node <skill目录>/scripts/start.mjs --open --permissions workspace`，保持该进程运行。macOS 使用 Seatbelt；Windows 需先在终端完成本机沙箱初始化。用户已明确授权完整权限时，可指定 `--permissions full-access`，沿用当前OS账号权限；不因报错自动切换。`--check`和页面会显示实际模式。端口可用 `--port 4175` 指定。把终端输出的完整本机链接交给用户；链接片段是本次服务的界面令牌，不发布到外网。服务仅监听 127.0.0.1。
3. 由用户在网页输入任务并点击“交给 Codex”。后端启动真实的 `codex exec`，逐步返回候选，等待网页中的版本确认。启动工作台不等于创建或批准任务。
4. 每个阶段运行结束，Codex 进程会退出；下一阶段只在网页确认当前候选之后启动。返修停止当前进程并重新执行指定阶段，下游旧确认失效。不要从聊天记录猜测网页审批，也不要代替用户调用 `/approve`。

任务、事件和确认持久化于运行时 `console/.runtime/agent/`。制作源码在任务的 `workspace/motion/`；不要把 `.runtime/`、认证信息或用户任务打包进 Skill。重启后运行中的任务标记中断，用户显式重试后才能继续。

视频步骤使用包内原版 Motion Showreel。逐镜发布自查过的可播放版本，进度窗自动显示；不能用占位动画或计时器充当真实制作。网页中的修改反馈可带镜头、秒数和正在查看的版本。当前工作台的实时窗口只读；MP4导出与平台发布未接入自动执行。

需要排查连接、开发其他 Agent 适配器或解释接口时，读取 [接口与运行边界](references/integration.md)。Claude Code 目前只是扩展目标，没有已实现的执行器，不能把它显示为可用。不会直接控制当前 Codex 桌面聊天；后台使用独立 CLI 执行。
