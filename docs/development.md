# 开发与协作

供维护工作台的人和 Codex 查阅。仓库入口和目录速览见[项目首页](../README.md)，日常制作见[制作流程](workflow.md)。

## 工作台内部

网页输入任务后，服务保存状态，Codex 领取当前阶段并在任务工作目录产出候选。用户确认或返修后，服务据此推进或重新执行。

| 文件 | 职责 |
| --- | --- |
| `console/scripts/agent-api.mjs` | 任务接口、网页确认、返修与实时事件 |
| `console/scripts/agent-store.mjs` | 阶段、候选、快照和确认版本，处理返修失效 |
| `console/scripts/host-runner.mjs` | 准备本轮输入，将 Codex 的结果交给工作台校验与渲染 |
| `console/scripts/motion-project.mjs` | 生成预览工程与场景资源，在任务的 `workspace/motion/` 提供可播放版本 |

同一任务复用工作目录，每次执行有独立的 `run_id`，候选附件存入快照。修改接口时核对现有调用方与测试，并在合并请求说明兼容性。涉及破坏性改动时记录受影响模块、迁移和回滚安排。[工作台 API](workbench-api.md) · [Codex 接入](agent-integration.md)

## 提交、验收与交接

1. 每项任务指定负责人，明确目标、修改范围、输入版本、依赖、输出位置和验收标准。使用 `task/short-description` 形式的任务分支。[团队分工](https://www.gitlink.org.cn/p75298136/MXStudio/issues/1) · [任务模板](templates/issue-task.md)
2. 按内容或软件的实际改动范围开展检查。合并请求写明改动、验证、成果入口及未完成项，由整合负责人组织评审、合并并更新进度。[成果审查 Skill](../skills/review-deliverables/SKILL.md) · [合并请求模板](templates/merge-request.md)
3. 交付时检查文件可访问、版本可定位、源工程可继续编辑、验收依据可查。由团队成员确认具体候选，并在对应 Issue 保存获准共享的成果与决定。[成果归档](deliverables.md) · [任务交接模板](templates/handoff.md) · [Agent 交接模板](templates/agent-handoff.md)

整理技术内容、独立制作样片和调查发布方式可以并行。正式配音以确认稿为准。同一任务由负责人统一更新，跨机器交接使用团队可访问的工程入口。共享服务、成员权限和 Issue 同步仍由团队后续安排。

## 代码与文件约定

- 采用 UTF-8、LF、末尾换行；JavaScript、JSON、YAML 用2空格，Python用4空格。已加入 `.editorconfig` 和 `.gitattributes`。
- 采用JavaScript时，函数与变量用camelCase，JSON字段用snake_case，目录与文件名优先小写连字符。
- 输入输出协议包含 `schema_version`；路径使用仓库或运行目录相对路径及正斜线。保持跨机器可用。
- 控制台自有代码与依赖配置放 `console/`，在实际开发时补充启动方式和验证方法。
- 工作台用同一套前端组件和样式呈现真实任务、历史任务和演示数据。任务保存标题、说明、正文及附件等内容，字号、行距和组件布局由 `console/public/live.css` 控制。选题标题和说明使用共享阅读字号 `--font-reading` 和行距 `--reading-line-height`，缺少逐条说明的历史选题仍使用同一列表组件，并保留原有正文。
- 调用外部工具时使用明确程序与参数列表，记录实际命令、版本和结果。
- 修改程序时根据范围核对输入版本、重复任务、失败和结果过期等行为。只改文案时无需重跑不相关的渲染或平台验证。

### 动画场景契约

`mx-studio` 场景导出 `createScene`，工作台播放器将其连接到预览和渲染使用的页面接口。

```js
window.DUR = 12;           // 总秒数，也可由渲染命令明确指定
window.render = (t) => {   // 根据绝对秒数绘制；相同t应得到相同画面
  // 更新DOM、Canvas或WebGL；不依赖之前先渲染了哪些帧
};
window.READY = true;       // 字体、图片等资源真实就绪后才设置
```

`render` 可以返回 Promise。画面与声音共用一条时间轴。根据传入的绝对秒数绘制，每次跳转都应得到对应的同一帧。清单、场景模块和素材的交付方式见[场景接口](../console/scripts/motion-format.md)。

SGLang Explainer 的画面遵循 HyperFrames 的帧契约及其 pr-to-video 工作流。统一的是本项目输入/输出清单，内部工程保留工具原生结构。真实配音时间信息与制作时版本应一起保留。

### 上游原件

`vendor/motion-showreel/` 保留下载时的原始字节，不批量翻译或格式化；编辑器与 Git 属性已为 vendor 排除相应转换。工作流适配放中文Skill与文档，未来控制台接入代码放 `console/`。新增依赖或安装缓存放隔离的运行环境，避免混入原件快照导致完整性校验失效。

### 工具与校验

控制台使用原生 HTML、CSS、JavaScript 和本机 Node.js。编辑器格式约定见 `.editorconfig`，上游来源、文件大小与 Git blob SHA 见 `vendor/sources.lock.json`。

SGLang 的 `check_frames.mjs` 包含 SGLang 品牌尾页要求，不能把它直接当成所有 AI Infra 视频的验收标准。改编品牌时，分开适用的技术检查与上游特有要求，并记录仍未验证的部分。

调用工具时不将用户字符串拼接为shell命令。

## 本地验证与发行包

在仓库根目录运行以下命令。测试使用 Chromium，macOS 上要通过宿主批准的非交互环境或现有 CI 运行浏览器测试。

```sh
npm --prefix console run check
npm --prefix console test
```

打包器把源文件和工作台资源复制到一个新目录。将输出的 `mxstudio/` 整体压缩成 ZIP。以下验收命令从源码根目录运行，假设 ZIP 保存于仓库上一级。

```sh
node console/scripts/package-skill.mjs dist/mxstudio
node console/acceptance/installed-skill-smoke.mjs ../MXStudio-工作台.zip
```

安装验收用固定课程和阶段候选完成安装、动态短段、整片预览、审片返修和材料包下载。更详细的本地运行说明见[控制台开发入口](../console/README.md)。
