# 安装 MXStudio

团队成员各自在自己的电脑上安装。准备 Node.js 22 或更高版本、npm、已登录的 Codex，以及支持 libx264 的 FFmpeg（包含 ffprobe）。安装器会检查工具和登录状态，按锁文件安装 npm 依赖，并在需要时下载 Chromium。

## 安装并打开

1. 解压团队提供的 ZIP。在解压后的 `mxstudio` 文件夹内打开终端，运行以下命令。

   ```sh
   node scripts/install.mjs
   ```

2. 在 Codex App 新建本地对话，输入「用 $mxstudio 打开 MXStudio」。Codex 会启动本机工作台，随后在浏览器中打开。若列表还未更新，重启 Codex App。也可在已安装的 Skill 目录运行 `node scripts/start.mjs --open`。
3. 在浏览器中点「新任务」，粘贴课程原文或 B 站视频链接，选择平台和画幅，再点「交给 Codex」。如需登录才能获取字幕，工作台会在右侧显示二维码。用哔哩哔哩 App 扫码并确认后会自动重试。

4. 查看每步的结果，在「提出修改」中提交意见，或确认当前结果后继续。

工作台仅监听本机，使用此电脑上已登录的 Codex，不需要在网页填写 API Key。

## Windows 版 Codex App

1. 准备 Windows 版 Node.js 和 FFmpeg。用 PowerShell 运行 `node --version`、`ffmpeg -version` 和 `ffprobe -version` 确认可用。若刚安装这些工具，重新打开 PowerShell 和 Codex App，使其读取更新后的 PATH。
2. 保持 Codex App 的 Agent 环境为「Windows 原生」。解压后，在 `mxstudio` 文件夹中打开 PowerShell，运行 `node .\scripts\install.mjs`。安装位置为 `%USERPROFILE%\.agents\skills\mxstudio`。
3. 在 App 新建本地对话，输入「用 $mxstudio 打开 MXStudio」。若系统浏览器没有自动打开，使用 Codex 返回的完整本机链接。

若安装器找不到 Codex，可用 `npm.cmd install -g @openai/codex` 安装 Windows 版 CLI，再重新运行安装器。若检查显示未登录，用 `codex.cmd login` 完成登录。[Codex App 的 Windows 设置](https://learn.chatgpt.com/docs/windows/windows-app#windows-subsystem-for-linux-wsl)

## 首次试用

可以粘贴「请用以下原文做一条 6 秒竖屏无声动画，带中文字幕。原文：缓存命中时，处理器直接读取缓存中的数据。未命中时，需要从下一级存储取回数据。」选择一个选题和风格，确认关键帧和整片后即可下载小红书材料包。

## 依赖与接续

- 如果已在 WSL2 使用 Codex，可继续在同一个 Ubuntu 环境中安装和调用 `$mxstudio`。
- 安装器按包内锁文件准备依赖。缺少工具时，根据检查结果补齐后重试。已手工复制整个 Skill 时，可以在安装目录依次运行 `node scripts/start.mjs --setup`、`node scripts/start.mjs --check`。
- 升级时先停止旧工作台，将旧 `mxstudio` Skill 文件夹移到 `skills` 目录之外作备份，再运行安装器。
- Linux 或 WSL2 制作中文字卡时，需要系统安装可用的中文字体，例如 Noto Sans CJK。若 Chromium 提示缺少共享库，请先按 Playwright 提示补齐 Linux 系统依赖。
- 获取 B 站字幕时可用 yt-dlp 补充查找公开字幕。也可以直接粘贴原文或导入 TXT、MD、SRT、VTT。B 站扫码只在链接取字幕需要登录时出现，登录状态保存在本机工作台数据目录，需要时可点「断开 B 站」。配音任务还需要可用的声音来源。
- 安装版将任务记录保存在 `~/.mxstudio/workbench`。如需自定义，启动前设置 `XIXI_DATA_DIR`，后续使用同一路径接续任务。
