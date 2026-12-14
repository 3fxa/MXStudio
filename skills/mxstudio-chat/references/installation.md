# 安装 mxstudio-chat 并导出第一段视频

在实际制作视频的机器上安装，使用运行 Agent 的同一账户。原版动画渲染需要 Node.js 22 或以上版本、FFmpeg（含 `libx264` 和 `aac` 编码器）、ffprobe、Chromium 无头浏览器和系统中文字体。运行环境通常已提供 Node.js、Chromium、中文字体和 Agent，只缺 FFmpeg 与 ffprobe。这里用 pip 安装 static-ffmpeg 提供这两个工具，不需要 `sudo` 或系统包管理器。下面先安装 FFmpeg 和 ffprobe，再按项目锁文件安装渲染依赖。制作无声视频或使用已有 WAV 音轨时，这些工具就够了。

## 1. 安装 FFmpeg 和 ffprobe

用 pip 安装 `static-ffmpeg`。它按平台下载带完整编解码器（含 `libx264` 和 `aac`）的 `ffmpeg` 与 `ffprobe` 二进制，不需要系统管理权限，首次运行会联网获取文件。[static-ffmpeg](https://pypi.org/project/static-ffmpeg/)

三种系统通用，把渲染脚本使用的 FFmpeg 和 ffprobe 指向 static-ffmpeg 提供的命令：

```sh
pip install static-ffmpeg
export MXSTUDIO_FFMPEG=static_ffmpeg
export MXSTUDIO_FFPROBE=static_ffprobe
static_ffmpeg -version
static_ffprobe -version
```

Windows PowerShell 使用：

```powershell
pip install static-ffmpeg
$env:MXSTUDIO_FFMPEG = 'static_ffmpeg'
$env:MXSTUDIO_FFPROBE = 'static_ffprobe'
static_ffmpeg -version
static_ffprobe -version
```

`static_ffmpeg`、`static_ffprobe` 分别是 `ffmpeg`、`ffprobe` 的等价命令，随 pip 一起装到脚本目录。系统已自带含 `libx264` 和 `aac` 的 `ffmpeg` 与 `ffprobe` 时，可省略这一步，改用 `ffmpeg`、`ffprobe` 并跳过上面的两个环境变量。原版动画渲染还需要 Node.js 22 或以上版本；运行环境未提供 Node.js 时，按[各平台 Node.js 安装说明](https://nodejs.org/en/download)自行安装。后面的渲染自检会进一步检查编码器。

## 2. 安装 Skill 和渲染依赖

解压提交包，打开同时包含 `agent/`、`skills/`、`introduction_docs/` 的目录，在这个位置运行对应命令。首次安装会把整个 Skill 复制到个人制作目录 `mxstudio-work/.agents/skills/mxstudio-chat/`。平台已经提供可写 Skill 副本时，可直接把 `SKILL` 指向该副本，从 `npm ci` 开始执行。[Codex 的 Skill 加载位置](https://developers.openai.com/codex/skills)

**Windows（PowerShell）**

```powershell
$MXWork = Join-Path $HOME "mxstudio-work"
$SkillDir = Join-Path $MXWork ".agents/skills"
New-Item -ItemType Directory -Force -Path $SkillDir | Out-Null
Copy-Item -Recurse -Path ".\skills\mxstudio-chat" -Destination $SkillDir
$SKILL = Join-Path $SkillDir "mxstudio-chat"
Set-Location -LiteralPath $MXWork
npm.cmd ci --ignore-scripts --prefix "$SKILL/runtime/motion"
```

**macOS 或 Linux**

```sh
MX_WORK="$HOME/mxstudio-work"
mkdir -p "$MX_WORK/.agents/skills"
cp -R skills/mxstudio-chat "$MX_WORK/.agents/skills/"
SKILL="$MX_WORK/.agents/skills/mxstudio-chat"
cd "$MX_WORK"
npm ci --ignore-scripts --prefix "$SKILL/runtime/motion"
```

运行环境已提供 Chromium 无头浏览器；未提供时，用 `CHROME_PATH` 指向系统已安装的 Chrome 或 Edge 可执行文件。

## 3. 检查安装，在 Codex 对话中取回 MP4

在上一步的同一终端运行。自检会启动无头浏览器，检查 FFmpeg 和 ffprobe；输出 `ready_for_motion: true` 表示原版渲染器就绪。失败时按 `errors` 字段找到缺项。浏览器或 FFmpeg 装在其他位置时，可将 `CHROME_PATH`、`MXSTUDIO_FFMPEG`、`MXSTUDIO_FFPROBE` 设为对应可执行文件的绝对路径。

```sh
node "$SKILL/scripts/render-motion.mjs" check
```

运行环境已提供 Agent；自行部署时按对应 CLI 文档安装并登录。以 Codex 为例，在 `mxstudio-work` 目录启动 `codex`（Windows 用 `codex.cmd`），按提示登录。无桌面的 Linux 可先运行 `codex login --device-auth`，在另一台设备打开提示的网址完成登录；账户或组织需启用设备码登录。[Codex 登录说明](https://developers.openai.com/codex/auth#login-on-headless-devices)

在 Codex 对话中输入 `/skills`，确认列表里有 `mxstudio-chat`。可以先发“帮我做个视频”，附一小段原文。正常情况下第一轮只给资料大纲和推荐选题，选定后展示稿件，确认稿件后展示三个不同镜头的图片，每一步都等你回复。

如需单独测试已有工程的渲染与下载，可在新对话运行下面的样例自检。[内置双镜样例](../examples/decoder-next-token/README.md)

> $mxstudio-chat 请用自带的 Decoder-Only 双镜样例，直接导出第二镜的无声 MP4，检查画幅、帧率和实际时长，告诉我成片路径。

正常结果为 1080×1440、24 fps、12.25 秒，打开答复指向的 `jobs/<任务名>/output/*.mp4` 即可观看。在远程 Linux 上运行时，可用平台文件下载功能。有 SSH 访问权限时，也可以在本地终端执行 `scp 用户@主机:/实际路径/video.mp4 .`，把示例中的路径换成答复的实际文件。样例自检只验证渲染和交付。制作新片时按[分步流程](../SKILL.md#对话流程)确认。

## 按任务选装

使用下列扩展功能时再安装 Python。第 1 步已经用到 pip，说明环境有 Python；需要在其他机器补齐 Python（含创建虚拟环境所需组件）时按本表安装。3.12 同时适用于配音和备用渲染。

| 系统 | 安装 Python（含创建虚拟环境所需组件） | 后续使用的命令 |
| --- | --- | --- |
| Windows | `winget install --exact --id Python.Python.3.12`，完成后重新打开 PowerShell | `py -3.12` |
| macOS | `brew install python@3.12` | `python3.12` |
| Ubuntu 24.04 | `sudo apt-get install python3.12 python3.12-venv` | `python3.12` |
| Debian 12/13 | `sudo apt-get install python3 python3-venv` | `python3`（分别为 3.11 / 3.13） |

| 任务 | 依赖与安装方法 |
| --- | --- |
| 为新稿生成配音、对齐字幕和动作 | Python 3.11–3.13、FFmpeg、语音推理和对齐模型。按声音指引选择后端，创建环境、下载模型并试音。[配音与对齐](../voice/README.md) |
| 从只有音视频的课程转写字幕 | Python、Faster Whisper、转写模型及 FFmpeg。按选题指引在独立虚拟环境安装、下载模型并转写。[课程转写](select-course-topics.md) |
| 生成 eSpeak NG 备用普通话草稿音轨 | Ubuntu / Debian 运行 `sudo apt-get install espeak-ng`，macOS 运行 `brew install espeak-ng`，Windows 运行 `winget install --exact --id eSpeak-NG.eSpeak-NG`。用 `espeak-ng -q -v cmn 你好` 验证；安装到自定义位置时用 `MXSTUDIO_ESPEAK` 指向可执行文件。[口播草稿](write-narration-storyboard.md) |
| 运行备用 Pillow 动画 | Python 3.9+、Pillow 9.1+、系统中文字体和 FFmpeg，使用系统默认中文字体。用上表的 Python 执行 `-m venv .pillow`。然后用 `.pillow/bin/python`（Windows 为 `.\.pillow\Scripts\python.exe`）分别执行 `-m pip install "Pillow>=9.1"` 和 `"$SKILL/scripts/check_runtime.py"`。[备用渲染说明](produce-course-video.md) |
