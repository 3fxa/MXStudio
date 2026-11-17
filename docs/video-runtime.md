# 视频运行环境：已下载与待接通部分

检查日期：2026-11-17。已下载两份完整Skill文件夹并逐文件验证；没有执行上游安装、TTS、渲染或发布。项目自有接口原型已移除，控制台仅预留目录；下述运行环境要求属于上游视频Skill，不代表控制台已选型或已安装这些依赖。

| 能力 | 运行依赖与入口 | 当前状态 |
| --- | --- | --- |
| Motion Showreel | Node≥18、Playwright、Tone.js、Chromium/Chrome/Edge、ffmpeg/ffprobe；安装入口 `scripts/setup.sh`，模板入口 `scripts/scaffold.sh`，预览 `scripts/editor.mjs`，渲染 `scripts/render.mjs` | 文件齐全；依赖与实际渲染尚未接通验证 |
| SGLang Explainer Video | Node≥22、Bash、Python venv、Chrome/Chromium、ffmpeg/ffprobe、在线 edge-tts、字体；安装入口 `scripts/setup_env.sh` | 文件齐全；另需 HyperFrames 与运行环境，尚未执行安装 |

Motion 的 npm 依赖在其 `scripts/package.json` 和 lockfile 中；已有 Node 不意味着已具备 Playwright 浏览器和ffmpeg。本次当前 PATH 未找到 ffmpeg/ffprobe，这只是当前进程的环境观察，不代表电脑上没有其他安装。

SGLang 的 setup 另取 `heygen-com/hyperframes@d0b551d0330d4d2cd932348a911b5457ed1ed3c8`，调用其中 `skills/pr-to-video` 与 `skills/media-use`，并固定 CLI `hyperframes@0.8.149`。这些传递依赖不在本次下载的 Skill 目录中。其 Python 依赖包括 edge-tts、fonttools、brotli、pillow、jieba、pypinyin，还会下载 Noto 中文字体。

## Windows 适配

Motion 的核心工具是 Node，但 setup、scaffold 和完整 build 使用 shell。SGLang 使用 Bash、`venv/bin/python` 等 POSIX 路径；其可选音调环境脚本只列出 Darwin/Linux 架构。不能声称两者在原生 PowerShell 中已经即装即用。

正式接通时，选定并验证一个运行环境，例如准备好依赖的 WSL/Linux worker，或为实际使用的步骤补 Windows 适配。仍通过相同的请求、工程与结果清单连接控制台，控制台无需了解具体 shell。

Apple Silicon 的 mlx-whisper ASR 依赖及首次模型下载、可选 MFA/Praat 音调环境都是额外步骤，文件下载不代表这些能力已具备。按确实需要的检查配置，未运行的检查明确标注。

## 与项目流程的差异

- Motion 的原生 TTS 规则面向用户提供的稿件。本项目存在 Agent 起草并经用户确认的稿件，要如实记录来源，在项目适配中定义使用方式，不伪称用户原稿。
- SGLang 原生偏完整PR讲解、固定品牌与较长视频。本项目采用已确认的1–3分钟单知识点目标；必要时只复用机制表达与语音/字幕工具，不强行执行不适用的上游整套流程。
- 当前仅保留接口设计，制作交接与文件核对由执行者完成。未来控制台接入实际工具后，应制作真实短样片，检查画面、声音、字幕和实际输出，再判断制作管线是否接通。

原始依据保存在 `vendor/skills/` 的 SKILL.md、setup、package与render脚本中，来源版本见 `vendor/sources.lock.json`。
