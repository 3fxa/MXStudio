# Windows 本机课程转写

有现成字幕时直接用，节省转写时间。对 B 站完整 BV 链接，脚本先核对分 P，再读取无需登录的字幕。取不到时，下载该分 P 的可访问音轨，由本机 CPU 上的 Faster Whisper 转写。也可以给脚本一个已经下载好的音频或视频文件。脚本不需要 B 站 Cookie、云端转写账号或 NVIDIA 显卡。

## 一次配置

安装 Python 3.10 以上版本，建议用 Python 3.12 x64。需要本机转写时，另准备 FFmpeg 和一个 Faster Whisper 模型目录。可以复用已经安装的模型，Windows 下推荐先用 `small`。首次配置时可在 PowerShell 用独立环境下载模型：

```powershell
$asrRoot = Join-Path $env:LOCALAPPDATA 'XixiWorkbench\asr'
py -3.12 -m venv (Join-Path $asrRoot 'venv')
$env:XIXI_ASR_PYTHON = Join-Path $asrRoot 'venv\Scripts\python.exe'
& $env:XIXI_ASR_PYTHON -m pip install faster-whisper
$env:XIXI_ASR_MODEL = Join-Path $asrRoot 'faster-whisper-small'
& (Join-Path $asrRoot 'venv\Scripts\hf.exe') download Systran/faster-whisper-small --local-dir $env:XIXI_ASR_MODEL
ffmpeg -version
```

FFmpeg 也可用 `XIXI_FFMPEG` 或 `--ffmpeg` 指向 `ffmpeg.exe`。上述变量只对当前 PowerShell 和它启动的工作台生效。把它们设好后，从同一个窗口启动工作台。已配置的模型由脚本本地读取，运行时不会自动下载。

## 单独运行或从第 01 步调用

从仓库根目录在 PowerShell 运行：

```powershell
$tool = '.agents/skills/course-to-topics/scripts/transcribe-course.py'
& $env:XIXI_ASR_PYTHON $tool --bilibili 'https://www.bilibili.com/video/BV1pjtw67E8K/' --out './course-transcript-01'
```

需要转写本机文件时，将 `--bilibili <链接>` 换成 `--media <路径>`。默认转写语言为中文，混合或其他语言输入可试 `--language auto`。只读公开字幕时，用普通 Python 或 `py` 即可，无需安装 Faster Whisper 或 FFmpeg。

工作台执行 Agent 使用提示中的仓库根目录找到本脚本。从任务 workspace 运行，并给 `--out` 一个新的相对目录，例如 `source-transcript-v1`。优先使用已设置的 `XIXI_ASR_PYTHON`，未设置时使用 PATH 中的 Python。若沙箱无法联网、启动 Python 或读取模型，可以在普通 PowerShell 运行后，把生成的 JSON 或 SRT 作为课程资料提供。

输出 `course-transcript.json`（含来源、分 P、获取方式及毫秒时间）和 `course-transcript.srt`（可用于回看）。本机自动转写的时间为句段级，技术术语和关键数值仍应回听核对。输出目录需为新目录，以便保留已有转写。原始音轨和中间 PCM 不进入工作台候选。

依赖与模型来源：[Faster Whisper](https://github.com/SYSTRAN/faster-whisper) · [Systran small 模型](https://huggingface.co/Systran/faster-whisper-small)
