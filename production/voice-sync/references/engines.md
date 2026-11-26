# 引擎、依赖和模型

三个独立 Python 环境：mlx（Mac 苹果芯片 TTS）、torch（PyTorch TTS）、align（转写与强制对齐）。TTS 与 ASR 的上游 Transformers 依赖版本不同，不能装进同一个环境。前端 CLI 仅依赖 Python 标准库；模型环境使用 Python 3.11–3.13，优先 3.12。FFmpeg 需已在 PATH。

本机环境检查（不下载模型、不进行推理）：

```sh
python scripts/voice_sync.py doctor --engine mlx
python scripts/voice_sync.py doctor --engine torch
python scripts/voice_sync.py doctor --engine align
```

已有环境可用 `--python /path/to/runtime/python`。这不会扫描个人安装目录或导出凭据。doctor 只检查依赖元数据，报告 gpu_inference_tested=false；实际推理必须另外验证。模型运行时遇到沙箱不能访问 Metal，返回该错误，由用户选择合适执行环境；脚本不自动扩大权限。

安装先预览，确认后运行 --install；均不下载模型：

```sh
python scripts/voice_sync.py setup --engine mlx
python scripts/voice_sync.py setup --engine mlx --install
python scripts/voice_sync.py setup --engine align --install
```

Windows/Linux 用 `--engine torch`。需要指定 Python 时使用 `--python`。CUDA 还需要与显卡、驱动匹配的 PyTorch；安装成功不代表 GPU 可用，不能保证自动处理所有驱动。推理默认 --device auto（CUDA 可用则用 CUDA，否则 CPU），可显式选 cpu 或 cuda:0。MPS 未认证，不自动选择。CPU 内存与性能需要实际测量。

预设下载 CustomVoice，克隆下载 Base；下载行为是显式命令：

```sh
python scripts/voice_sync.py download --model mlx-preset
python scripts/voice_sync.py download --model mlx-clone
python scripts/voice_sync.py download --model align
python scripts/voice_sync.py download --model asr
```

PyTorch 使用 torch-preset／torch-clone。已有参考文字不需要 ASR；已有可信时间戳可通过 align --timestamps 导入，不要求再安装对齐模型。下载命令先检查 HF_HUB_CACHE、HF_HOME 和标准 Hugging Face 缓存，发现完整对应模型就直接登记复用；没有完整缓存时才解析远程 revision、下载完整 snapshot 并保存回执；不在推理过程中自动联网补权重。--revision 可指定版本。不同用途按需加载，避免同时占用所有模型内存。

已有本地模型可以登记，不复制权重：

```sh
python scripts/voice_sync.py import-model --model mlx-clone --path "/path/to/model/snapshot" --revision "its-snapshot-revision"
```

本地登记检查 config.json、safetensors 是否存在并保存配置哈希；它不能证明自填 revision 对应上游内容，也不代替实际加载检查。不要登记不完整或错误用途的模型。

用户数据目录：macOS 为 ~/Library/Application Support/lecture-voice-sync，Windows 为 LOCALAPPDATA/lecture-voice-sync，Linux 为 XDG_DATA_HOME/lecture-voice-sync（默认 ~/.local/share）。VOICE_SYNC_DATA_DIR 可改成用户指定目录；不要指向仓库、Skill 包或公开共享目录。模型回执、隔离环境及个人上传声音都存这里；显式授权分发的清禾参考是 Skill 内的只读 assets。

## 实际支持状态

- 已实现：标准库 CLI、三系统目录与可执行程序布局、MLX/PyTorch 调用、下载与本地登记、ASR 和 ForcedAligner worker。
- 2026-11-26 已用现有本机 CustomVoice 缓存实际生成 Serena 六段女声，33.32 秒；并用现有 MLX Qwen3-ASR 检查内容。其他三个预设尚未生成试听。首次尝试准备时的重复模型下载已按用户要求停止，修复为优先复用旧缓存。
- 之前第一集证实过本机 MLX 克隆路线，但不等于本次所有新 worker、四个预设和对齐器已通过实测。
- Windows、Linux、CUDA、实际词级模型对齐与完整声音面板都需后续实测。已有本机 ForcedAligner 缓存尚不完整，当前实际配音明确标为 needs_alignment。当前没有云服务适配器或已部署服务器，不声称普通电脑已有云端兜底。

上游依据：[Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS)、[MLX Audio](https://github.com/Neywa-Labs/mlx-audio)、[Qwen3-ASR / ForcedAligner](https://github.com/QwenLM/Qwen3-ASR#forcedaligner-usage)。包版本在 CLI 的 SPECS 固定，安装后记录实际依赖清单；升级需重新检查能力与声音结果。
