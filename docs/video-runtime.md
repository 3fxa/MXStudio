# 视频运行环境

两份视频Skill的运行入口如下，路径均相对于各自上游目录。安装配置应与选用工具一同验证。

| 能力 | 运行依赖与入口 | 当前状态 |
| --- | --- | --- |
| Motion Showreel | Node≥18、Playwright、Tone.js、Chromium/Chrome/Edge、ffmpeg/ffprobe；安装入口 `scripts/setup.sh`，模板入口 `scripts/scaffold.sh`，预览 `scripts/editor.mjs`，渲染 `scripts/render.mjs` | 文件齐全；console已接通原生编辑器预览与接口，MP4渲染仍未实测 |
| SGLang Explainer Video | Node≥22、Bash、Python venv、Chrome/Chromium、ffmpeg/ffprobe、在线 edge-tts、字体；安装入口 `scripts/setup_env.sh` | 文件齐全；另需 HyperFrames 与运行环境，尚未执行安装 |

## 依赖与安装

Motion的npm依赖见其 `scripts/package.json` 与lockfile；运行需要对应浏览器及ffmpeg/ffprobe。

SGLang的setup会获取 `heygen-com/hyperframes@d0b551d0330d4d2cd932348a911b5457ed1ed3c8`，使用其中的 `skills/pr-to-video`、`skills/media-use`，并固定CLI `hyperframes@0.8.149`。Python依赖包括edge-tts、fonttools、brotli、pillow、jieba、pypinyin，字体采用Noto中文字体。

## Windows适配

Motion的setup、scaffold和build使用shell；SGLang使用Bash与POSIX路径。接通时选择WSL/Linux worker，或为实际步骤补Windows适配，再以短样片验证画面、声音、字幕和输出。

Apple Silicon上的mlx-whisper、模型下载以及可选MFA/Praat音调环境按所需检查配置。

## 项目适配

- Motion的原生TTS面向用户提供稿件；本项目可使用Agent起草、用户确认的稿件，记录实际来源与确认版本。
- SGLang偏完整PR讲解和固定品牌；本项目围绕1–3分钟单知识点，选用适合的机制表达、配音与字幕方法。
- 制作交接通过稿件、工程和结果清单衔接，接口见 [输入输出说明](console-interface.md)。

原始依据见vendor中的SKILL、setup、package和render文件，固定版本见 [来源清单](../vendor/sources.lock.json)。

## 当前状态与注意事项

2026-11-17已核对两份Skill下载完整性。console已独立安装npm依赖，并完成本机预览、Codex单阶段执行和相应行为测试，未运行上游setup、正式TTS、MP4逐帧渲染或平台发布。上游的155个原件不包含传递依赖；console另外提供了示例场景需要的字体子集。

初次整理时的进程PATH未找到ffmpeg/ffprobe；本次console整合环境已能执行ffmpeg 8.1.2。仅有工具不代表完整导出通过；原生PowerShell兼容性、可选ASR和音调环境仍未实测。
