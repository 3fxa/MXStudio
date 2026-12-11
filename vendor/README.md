# 上游视频组件

工作台使用 Motion Showreel 的预览服务、编辑器、镜头时间线和音轨读取模块。15 个固定版本的上游文件保留原始字节，工作台的编辑器适配位于 `console/public/motion/editor/`。[预览服务](motion-showreel/scripts/editor.mjs) · [固定版本](https://github.com/ConardLi/garden-skills/tree/9578a34edf3c359da23d8a632b72790834961d11/skills/motion-showreel) · [MIT 许可](motion-showreel/LICENSE)

更新组件后，在 `console/` 运行 `npm run check`，核对来源清单中的文件大小和 Git blob SHA。[来源清单](sources.lock.json)

项目曾参考 SGLang Explainer Video 的技术讲解流程。独立使用该工具时，请查阅固定版本中的使用说明和授权信息。该版本仓库树中未发现 LICENSE 或 NOTICE 文件。[SGLang Explainer Video @ ecfadca](https://github.com/BBuf/AI-Infra-Auto-Driven-SKILLS/tree/ecfadca7e60a26105c72dfa384b4617c7d26ba44/skills/sglang-explainer-video)
