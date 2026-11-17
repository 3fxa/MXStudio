---
name: xixi-workbench
description: 启动或排查科普曦曦本机创作工作台，让用户在网页输入任务、审阅与返修九步成果，由已登录的Codex CLI执行当前阶段。用于打开工作台、解释启动权限或检查本机连接，制作方法交给各阶段Skill。
---

# 打开科普曦曦工作台

使用此 Skill 目录的 `scripts/start.mjs`。启动器兼容仓库目录与包含 `runtime/` 的完整安装包。

## 启动

1. 检查已有本机服务。若数据目录和权限模式符合当前任务，复用其启动链接，保留已有任务；否则选空闲端口，同一数据目录只运行一个服务。
2. 执行 `node <skill目录>/scripts/start.mjs --check`，确认 Node.js ≥22 和 Codex CLI 可用。需要登录时由用户在本机完成。
3. 执行 `node <skill目录>/scripts/start.mjs --open --permissions workspace`，保持进程运行。端口用 `--port 4175` 指定。用户已明确授权完整权限时可使用 `--permissions full-access`。
4. 打开终端输出的完整本机链接，确认页面显示实际执行模式与连接状态。新任务由用户输入并点击“交给 Codex”；启动服务本身不创建或确认制作任务。

macOS 的 workspace 模式使用 Seatbelt；Windows 需先在终端完成本机沙箱初始化；WSL 使用 Linux 环境。完整权限沿用当前系统账号。命令、故障排查和实际接口见 [接入说明](references/integration.md)。

## 工作流与文件

服务按阶段读取项目 Skill：01–02 course-to-topics，03–04 topic-to-script，05–06 script-to-video，07 review-delivery 与返修 Skill，08–09 prepare-publication。每阶段独立执行并退出，网页确认后才启动下一步。

仓库的 `docs/workflow.md` 是流程依据，安装包对应 `runtime/docs/workflow.md`。本机任务默认保存在 `console/.runtime/agent/`，可用 `XIXI_DATA_DIR` 更换。工程放任务 `workspace/motion/`；正式归档仍使用 narration、episodes、resources，由交付负责人完成。

## 排查与交接

先核对页面模式、服务日志、当前任务状态和执行记录。反馈会停止当前执行，重新运行指定阶段并撤销受影响的下游确认。重启后运行中的任务标为中断，用户重试后继续。

任务内容与执行器接口见接入说明；交接提供可访问的成果版本及实际检查。完整安装包包含运行时、阶段 Skill 和引用资料，可使用仓库打包脚本生成。

## 注意事项

本机链接片段含临时界面令牌，只在本机使用。不要读取或复制登录凭据，不把任务、令牌和运行缓存打包。权限失败不自动升级模式，Agent 不代用户调用批准接口。

工作台使用独立 CLI，不接管当前桌面聊天。主页面是真实任务，/index.html 是演示；当前仅支持 Codex。Motion 窗口只读，自动 MP4 导出、平台发布、Issue 同步和团队共享尚未接通。
