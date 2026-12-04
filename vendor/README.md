# 上游视频组件

| 组件 | 仓库中的入口 | 固定来源 |
| --- | --- | --- |
| Motion Showreel 只读预览 | [预览服务](skills/motion-showreel/scripts/editor.mjs) | [ConardLi/garden-skills@9578a34](https://github.com/ConardLi/garden-skills/tree/9578a34edf3c359da23d8a632b72790834961d11/skills/motion-showreel) |
| SGLang Explainer Video | [SKILL.md](skills/sglang-explainer-video/SKILL.md) | [BBuf/AI-Infra-Auto-Driven-SKILLS@ecfadca](https://github.com/BBuf/AI-Infra-Auto-Driven-SKILLS/tree/ecfadca7e60a26105c72dfa384b4617c7d26ba44/skills/sglang-explainer-video) |

工作台使用项目内的 `mx-studio` 制作镜头并渲染视频。Motion Showreel 提供预览界面、时间线、已有音轨读取和版本进度服务。目录中的 15 个上游文件随工作台分发，其中包括读取原音轨所需的配音模块及其导入依赖。[视频制作 Skill](../.agents/skills/mx-studio/SKILL.md) · [工作台接口](../docs/agent-workbench-api.md)

SGLang Explainer Video 的 41 个上游文件供独立的 SGLang 技术讲解任务使用。[运行环境](../docs/video-runtime.md)

## 版本与许可

上游文件保留原始字节。更新时选择上游提交，核对预览服务和独立 SGLang Skill 所需的文件，更新来源清单中的 Git blob SHA 和字节数，再在 `console/` 运行 `npm run check`。预览适配维护在 `console/`。[来源清单](sources.lock.json)

Motion Showreel 按 MIT 许可分发。固定版本的 BBuf 仓库树未发现 LICENSE 或 NOTICE 文件，记录见来源清单。[Motion Showreel 许可证](licenses/garden-skills-LICENSE)
