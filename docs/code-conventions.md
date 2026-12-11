# 代码与文件约定

## 项目自己的代码

- 采用 UTF-8、LF、末尾换行；JavaScript、JSON、YAML 用2空格，Python用4空格。已加入 `.editorconfig` 和 `.gitattributes`。
- 采用JavaScript时，函数与变量用camelCase，JSON字段用snake_case，目录与文件名优先小写连字符。
- 输入输出协议包含 `schema_version`；路径使用仓库或运行目录相对路径及正斜线。保持跨机器可用。
- 控制台自有代码与依赖配置放 `console/`，在实际开发时补充启动方式和验证方法。
- 工作台用同一套前端组件和样式呈现真实任务、历史任务和演示数据。任务保存标题、说明、正文及附件等内容，字号、行距和组件布局由 `console/public/live.css` 控制。选题标题和说明使用共享阅读字号 `--font-reading` 和行距 `--reading-line-height`，缺少逐条说明的历史选题仍使用同一列表组件，并保留原有正文。
- 调用外部工具时使用明确程序与参数列表，记录实际命令、版本和结果。
- 修改程序时根据范围核对输入版本、重复任务、失败和结果过期等行为。只改文案时无需重跑不相关的渲染或平台验证。

## 动画代码有工具契约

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

## 上游原件

`vendor/motion-showreel/` 保留下载时的原始字节，不批量翻译或格式化；编辑器与 Git 属性已为 vendor 排除相应转换。工作流适配放中文Skill与文档，未来控制台接入代码放 `console/`。新增依赖或安装缓存放隔离的运行环境，避免混入原件快照导致完整性校验失效。

## 当前限制与注意事项

控制台采用原生HTML/CSS/JavaScript与Node.js本机服务。`console/` 内提供语法、上游完整性和行为检查，命令见 [开发入口](../console/README.md#验证)；上游来源、文件大小与Git blob SHA记录在 `vendor/sources.lock.json`。没有设置 ESLint/Prettier或自动格式检查，编辑器规则用于保持基本一致。

SGLang 的 `check_frames.mjs` 包含 SGLang 品牌尾页要求，不能把它直接当成所有 AI Infra 视频的验收标准。改编品牌时，分开适用的技术检查与上游特有要求，并记录仍未验证的部分。

调用工具时不将用户字符串拼接为shell命令。
