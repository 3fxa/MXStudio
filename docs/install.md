# 安装和启动 MXStudio

准备 Node.js 22 或更新版本、npm、带 libx264 编码器的 FFmpeg 和 ffprobe，并确保这些命令在 PATH 中可用。加载 Skill 的 Agent 需要能运行本机命令、读写任务目录并访问工作台的回环端口。首次安装按锁文件获取 npm 依赖并准备 Chromium。

## 安装到 Codex 或其他助手

从源码或解压后的发行包安装时，进入含 `SKILL.md` 的根目录，运行：

```sh
node scripts/install.mjs --skills-dir "<当前助手的技能父目录>"
```

本机 Codex 可以指定 `~/.codex/skills`。省略 `--skills-dir` 时，安装目标是 `~/.agents/skills/mxstudio`。安装完成后，使用安装器打印的实际路径启动。升级时先停止工作台，将旧安装移出技能目录保存，再运行安装器。

## 从源码或发行目录直接启动

在含 `SKILL.md` 的目录运行：

```sh
node scripts/start.mjs --setup --check
node scripts/start.mjs --background --open --port 0
```

第一条命令仅在首次安装、更新依赖或排障时执行。第二条命令在后台启动或复用工作台，命令退出后仍可使用。后台启动默认调用系统默认浏览器，macOS 使用 `open`，Windows 使用 `explorer.exe`，Linux 使用 `xdg-open`。浏览器无法自动打开时，可手动打开命令输出的完整链接。

只需后台服务时将 `--open` 换成 `--no-open`。前台运行默认不打开浏览器，适合远程预览。后台启动失败时，诊断信息保存在任务数据目录的 `workbench.log`。要停止服务，运行 `node scripts/start.mjs --stop`，有自定义任务目录时沿用同一个 `XIXI_DATA_DIR`。

## 打开工作台时注册模型

Hermes 用户启动或复用时带 `--hermes`，点击「下一步」后，Hermes 会自动领取研究、写稿、视频制作等任务。可用 `--host` 切回手动领取。

也可运行 `hermes acp --check` 检查本机支持情况，再用 `node scripts/start.mjs --background --open --port 0 --hermes-acp` 启动。模型栏显示「Hermes ACP 自动执行」即为生效。复用服务时也要带此选项。请用新任务测试 ACP，已有任务继续使用原连接方式。

启动命令接受 `--current-model <id>` 和可重复的 `--available-model <id>`。当前助手从会话元数据取得准确的当前模型，并从可用执行工具取得本次真正能调用的模型 ID。只提供已知信息。没有这两项时，使用上面的普通启动命令，任务默认继承当前会话。使用已有服务时，启动器也会更新为本次会话报告的能力。

用户在网页选择模型后，该选择从下一次首次领取阶段时生效。实际委派与结果提交按 [Skill 入口](../SKILL.md) 执行。

## 试用与接续

在左侧选择「资料输入」，粘贴仓库链接、视频链接、正文或添加文件，点击「整理资料」，整理完成后会自动交给新的选题 Agent，选好题目后点击「下一步」。已有口播稿时直接选择「口播稿」，保存后再决定是否制作视频。资料整理 Agent 可按提示调用 B 站 AI 字幕接口。已有字幕可直接导入，需要登录时按页面提示扫码。制作视频时可选择画幅、配音和预览确认。[网页缓存课程样例](example-course.md)

默认任务目录位于用户目录下的 `.mxstudio/workbench/executors/host`。要接续保存在其他工作台目录中的任务，在启动工作台和调用 `scripts/host.mjs` 时都使用同一个 `XIXI_DATA_DIR`，指向包含 `tasks` 的目录。工作台重启后可在网页「我的任务」接续。Linux 或 WSL 如提示 Chromium 缺少共享库，在控制台依赖目录运行 `npx playwright install-deps chromium`，并安装可用的中文字体。

## 渲染与配音环境

工作台用 Playwright 和 FFmpeg 渲染与导出。优先使用 `CHROME_PATH` 指定的浏览器，也可自动使用 Playwright Chromium、系统 Chrome 或 Edge。配音时按所选声音引擎准备依赖。已有配音的镜头按音轨时间播放。[配音对接](../skills/sync-narration-audio/references/workbench.md)

制作独立的 SGLang 技术文章或 PR 讲解视频时，按固定版本的上游说明准备环境。[SGLang Explainer Video](https://github.com/BBuf/AI-Infra-Auto-Driven-SKILLS/tree/ecfadca7e60a26105c72dfa384b4617c7d26ba44/skills/sglang-explainer-video)
