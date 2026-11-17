# 科普曦曦控制台

从课程输入到发布交接的九步本机工作台。首页由 Codex CLI 真实执行当前阶段 Skill，返回候选后等待网页确认；视频阶段使用固定版本 Motion Showreel 实时预览。

## 启动

需要 Node.js ≥22、npm 和已安装登录的 Codex CLI。在仓库根目录首次安装依赖：

```bash
cd console
npm ci
```

回到仓库根目录启动：

```sh
cd ..
node .agents/skills/xixi-workbench/scripts/start.mjs --check
node .agents/skills/xixi-workbench/scripts/start.mjs --open
```

启动器自动打开浏览器，也可使用终端显示的完整本机链接，按 Ctrl+C 停止。端口冲突时加 `--port 4175`。服务仅监听本机。

前端无需构建，真实任务页需要 Node 服务；单独打开静态文件不能执行任务。

## macOS 与 Windows 启动权限

从仓库根目录启动，权限在启动服务时选择：

```sh
node .agents/skills/xixi-workbench/scripts/start.mjs --check
node .agents/skills/xixi-workbench/scripts/start.mjs --open --permissions workspace
```

| 系统 | 工作目录模式 `workspace`（默认） | 启动要求 |
| --- | --- | --- |
| macOS | Codex 使用 Seatbelt 沙箱 | 安装并登录 Codex；系统文件隐私权限在 macOS 设置中处理 |
| Windows / PowerShell | Codex 使用本机 Windows 沙箱 | 先在终端完成 Codex 沙箱初始化；后台无法处理 UAC 和交互审批。优先使用原生 exe，npm 安装则通过 Node 启动 CLI |
| WSL | 使用 Linux 沙箱 | 在 WSL 内安装 Linux 版 Node.js 和 Codex，不混用 Windows 可执行文件 |

已授权以当前系统账号完整权限执行时，两种系统都可显式启动：

```sh
node .agents/skills/xixi-workbench/scripts/start.mjs --open --permissions full-access
```

页面顶部、启动日志和 `--check` 都显示实际系统与权限模式。模式在服务启动时固定，修改后重启；`--check` 只检查 CLI 和参数，不代表文件写入已通过。网页“确认并继续”仍只确认当前内容版本。

直接使用 `npm start` 时，以 `XIXI_CODEX_PERMISSIONS=workspace` 或 `full-access` 选择模式：macOS 可在命令前设置环境变量；PowerShell 使用 `$env:XIXI_CODEX_PERMISSIONS = 'full-access'` 后再运行 `npm start`。启动器的 `--permissions` 优先于环境变量。

## Agent 接入

本机首页由 Codex CLI 执行单阶段，结果通过事件流回传，网页确认后继续；反馈可停止并返修，任务状态持久化。后台按阶段传入 `.agents/skills/` 中对应 Skill，具体交付与文件位置见 [九步流程](../docs/workflow.md)。安装包与API详见 [Agent工作台接口](../docs/agent-workbench-api.md)。原型仍可从 `/index.html` 打开，下方演示功能说明仅适用于该页面。

启动时请使用终端显示的完整链接（含临时令牌）。仅本机可访问，不直接提供公网任务执行。可通过仓库 `.agents/skills/xixi-workbench/scripts/start.mjs --open` 启动，打包脚本生成包含运行时的可分发Skill。

## 原型已实现

- 九步阶段导航、口播编辑、时间点反馈、浏览器进度恢复、发布包与任务记录下载。
- 选题页多选小红书、B站、抖音、视频号，以及竖屏9:16、横屏16:9、方形1:1；默认小红书与竖屏。
- 第5–7步共用 Motion Showreel 编辑器：真实场景播放、逐帧、关键帧定位、时间线缩放、循环选区与画幅切换。示例画面为无声、72秒、确定性代码动画，未嵌入形象。
- 从 `narration/` 只读载入Markdown原稿，显示相对路径与SHA-256。页面修改不覆盖原文件；修改后标记为页面草稿。
- 从“项目资料”查看仓库说明、流程、视频索引与复用材料。
- 每个任务和输入版本使用不同的本机工作目录；风格、口播、画幅变化后，下游演示状态失效。反馈与下载记录包含任务、输入版本及画幅。

## 原型演示说明

仅 /index.html 中的课程解析、AI选题/撰稿、制作进度、草稿箱、平台发布和统计数据是演示。口播编辑尚未驱动示例动画或合成配音；点击“审核通过”仅改变浏览器中的演示状态，不会写入GitLink的正式确认。

正式稿件放 `narration/<视频ID>.md`，视频与最新验收版从 `episodes/README.md` 进入，复用材料放 `resources/`。选题、计划、确认、交接和发布结果仍以对应GitLink Issue为准。工作安排见 [RFC #1](https://www.gitlink.org.cn/p75298136/xixi-ai-infra/issues/1)。

本地演示进度与意见保存在当前浏览器，不能在团队间同步。可下载JSON后人工交接；项目自有JSON使用 `schema_version` 与snake_case。Motion Showreel原生API和session保留其上游字段，不改写契约。

## 原型预览与导出

本机服务默认使用 `../vendor/skills/motion-showreel/` 固定版本；不读取 `~/.codex`，不自动运行上游setup，不修改vendor。适配代码和编辑器副本在本目录。

前两步视频工作区禁用导出，第7步由用户观看确认后点击“导出视频”，才调用原生MP4管线。导出还需要可用的Playwright浏览器和ffmpeg/ffprobe；本次迁移没有执行MP4渲染、配音或实际平台发布，不能据此认定完整视频管线已验收。

项目与编辑记录保存在被Git忽略的 `console/.runtime/`。需要交付时，人工将已验收成片放 `episodes/`，将可编辑工程放团队可访问的存储，并在Issue记录版本和入口。这里的临时工程不能成为唯一交付副本。

## 验证

```bash
npm run check
npm test
```

`check`检查控制台JavaScript语法，并核对155个上游文件与 `vendor/sources.lock.json` 的字节数和Git blob SHA。

测试覆盖真实任务的阶段确认、版本、附件快照、SSE、进程执行与权限参数、阶段 Skill 打包，以及原型场景、三种画幅、编辑器接口和仓库只读文件。接口测试不导出MP4，也不证明真实AI或平台服务可用。

浏览器交互与截图需另做实际检查。没有真实口播稿时，载入列表应明确显示为空，不用示例冒充正式稿。

## 目录

| 位置 | 内容 |
| --- | --- |
| `public/` | 网页、Motion编辑器适配与无声场景 |
| `scripts/serve-workbench.mjs` | 本机服务与原型 Motion 代理 |
| `scripts/agent-api.mjs`、`agent-store.mjs` | 真实任务接口、状态与候选快照 |
| `scripts/codex-runner.mjs` | 阶段 Skill 路由、CLI 执行与结果回传 |
| `scripts/repository-files.mjs` | 仓库文档只读入口 |
| `scripts/check.mjs`、`tests/` | 语法、上游完整性与行为测试 |
| `package.json`、`package-lock.json` | 独立、可复现的依赖 |

第三方来源与许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。接续接口与未实现项见 [控制台接口说明](../docs/console-interface.md)。

权限说明：`full-access` 取消 Codex 文件沙箱限制，但不会获得管理员/root 权限，不会修改系统 ACL 或隐私设置，也不覆盖组织管理策略。后台统一使用非交互命令审批 `never`，不存在等待用户点击的系统权限框；权限不足会失败，不自动切换模式。当前桌面聊天的授权不会自动传给独立 CLI。系统差异参考 [官方沙箱说明](https://learn.chatgpt.com/docs/sandboxing) 与 [Windows 沙箱](https://learn.chatgpt.com/docs/windows/windows-sandbox)。
