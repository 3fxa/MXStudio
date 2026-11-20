# MXStudio 控制台

团队成员可按 [Skill 安装说明](../.agents/skills/mxstudio/INSTALL.md) 安装并使用自己的 Codex 登录。下面的 npm 启动步骤适用于源码开发。

从课程输入、选题到视频制作与材料包的网页工作台。视频制作的四个环节共用仓库固定的 Motion Showreel 编辑器与本机预览服务。

## 启动

需要 Node.js ≥22、npm。在仓库根目录执行：

```bash
cd console
npm ci
npm start
```

打开终端显示的完整本机链接，按 Ctrl+C 停止。端口冲突时可设置 `XIXI_PORT`（例如 `XIXI_PORT=4175 npm start`）。服务仅监听本机，不作为团队服务器。

前端无需构建。`public/` 也能单独用于静态预览，但仓库文件读取与本机导出需要这里的 Node 服务。

## Agent 接入（本地分支）

本机工作台由 Codex CLI 执行单阶段，结果通过事件流回传，网页确认后继续；反馈可停止并返修，任务状态持久化。安装包与API详见 [Agent工作台接口](../docs/agent-workbench-api.md)。点击「查看演示」可在同一界面浏览示例。

真实任务中可在「文字工作台」编辑草稿，在「与 Codex 对话」连续提问或要求修改草稿。回复会逐步显示，同一任务会接续同一个 Codex 对话；生成时页面显示状态。草稿支持自动保存及撤销上次修改。

文字工作台首次使用时从当前候选生成独立副本；直接编辑或通过对话修改副本，不会改动已保存的候选或替你确认流程。如需让制作流程处理草稿，可点击「用于提出修改」填入返修表单，再检查并发送；原有各步骤仍由用户确认。

聊天由本机服务启动 Codex App Server，通过电脑上 Codex CLI 已登录的账号使用，无需在网页填写 API Key。服务仅监听 `127.0.0.1`，登录凭据不会交给前端。聊天连接失败时，检查 `codex --version` 和 `codex login status`；未登录时在本机运行 `codex login`，确保 Codex 可用后重试。现有草稿不会因连接失败而清空。

启动时请使用终端显示的完整链接（含临时令牌）。仅本机可访问，不直接提供公网任务执行。可通过仓库 `.agents/skills/mxstudio/scripts/start.mjs --open` 启动，打包脚本生成包含运行时的可分发Skill。

## 真实任务与材料包

本机 `/index.html` 进入 Codex 创作流程。课程可以粘贴原文或导入 TXT、Markdown、SRT、VTT。提供 B 站视频完整链接时，已安装的 yt-dlp 会尝试读取公开中文字幕。没有字幕时可补充课程原文。课程、选题、研究计划、口播稿依次确认。第 5 步选风格，第 6 步确认本片关键帧，第 7 步按确认稿生成可播放的 Motion 镜头，第 8 步审看整片，第 9 步下载材料包。返修可定位到具体阶段与时间点。每个选定画幅有独立预览和 MP4，每个平台有对应标题与正文。封面及口播稿一并收入 ZIP。真实执行需要已登录的 Codex、Playwright Chromium、ffmpeg 和 ffprobe。新任务止于下载交付。

## 演示与团队交付

示例使用内置内容，风格图、关键帧和 Motion 视频预览用于展示操作。在研究计划示例发送修改意见后，工作台会创建独立的真实任务并调用 Codex；其他示例用于浏览。

正式稿件放 `narration/<视频ID>.md`，视频与最新验收版从 `episodes/README.md` 进入，复用材料放 `resources/`。选题、计划、确认、交接和发布结果仍以对应GitLink Issue为准。工作安排见 [RFC #1](https://www.gitlink.org.cn/p75298136/xixi-ai-infra/issues/1)。

## 预览与导出

本机服务默认使用 `../vendor/skills/motion-showreel/` 固定版本；不读取 `~/.codex`，不自动运行上游setup，不修改vendor。适配代码和编辑器副本在本目录。

实际任务确认风格和关键帧后制作视频，确认整片预览后导出 MP4 和材料包。导出需要可用的 Playwright 浏览器和 ffmpeg/ffprobe。

项目与编辑记录保存在被Git忽略的 `console/.runtime/`。需要交付时，人工将已验收成片放 `episodes/`，将可编辑工程放团队可访问的存储，并在Issue记录版本和入口。这里的临时工程不能成为唯一交付副本。

## 验证

```bash
npm run check
npm test
```

`check`检查控制台JavaScript语法，并核对155个上游文件与 `vendor/sources.lock.json` 的字节数和Git blob SHA。

测试覆盖确定性场景与三种画幅、原生编辑器接口、非审核阶段禁用导出、session保存与CSRF、任务/输入版本隔离，以及仓库原稿的哈希与路径读取范围。接口测试不导出MP4，也不证明真实AI或平台服务可用。

浏览器交互与截图需另做实际检查。没有真实口播稿时，载入列表应明确显示为空，不用示例冒充正式稿。

## 目录

| 位置 | 内容 |
| --- | --- |
| `public/` | 网页、Motion编辑器适配与无声场景 |
| `scripts/serve-workbench.mjs` | 本机服务与原生Motion代理 |
| `scripts/repository-files.mjs` | 仓库文档只读入口 |
| `scripts/check.mjs`、`tests/` | 语法、上游完整性与行为测试 |
| `package.json`、`package-lock.json` | 独立、可复现的依赖 |

第三方来源与许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。接续接口与未实现项见 [控制台接口说明](../docs/console-interface.md)。
