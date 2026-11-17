# 上游视频 Skill

这里保留完整上游 Skill 目录，供项目的中文 `script-to-video` 工作流按需调用。它们属于仓库依赖，没有安装到用户全局 Skill 目录，也不由此承诺客户端下一轮自动发现。项目的中文 Skill 仍维护在 `.agents/skills/`。

| 能力 | 本地入口 | 固定来源 | 文件数 |
| --- | --- | --- | --- |
| Motion Showreel | [SKILL.md](skills/motion-showreel/SKILL.md) | [ConardLi/garden-skills@9578a34](https://github.com/ConardLi/garden-skills/tree/9578a34edf3c359da23d8a632b72790834961d11/skills/motion-showreel) | 114 |
| SGLang Explainer Video | [SKILL.md](skills/sglang-explainer-video/SKILL.md) | [BBuf/AI-Infra-Auto-Driven-SKILLS@ecfadca](https://github.com/BBuf/AI-Infra-Auto-Driven-SKILLS/tree/ecfadca7e60a26105c72dfa384b4617c7d26ba44/skills/sglang-explainer-video) | 41 |

下载包括各自的脚本、参考文档、模板、补丁与静态资源。`sources.lock.json` 记录来源提交、每个文件的 Git blob SHA 与大小，更新时据此核对原件完整性。项目顶层的校验命令已移除，上游Skill自带文件保留完整。

Motion 所在仓库的 MIT 许可另存于 [licenses/garden-skills-LICENSE](licenses/garden-skills-LICENSE)。所查 BBuf 仓库树未发现 LICENSE 或 NOTICE 文件；这一观察记录在来源清单中，不为其补造许可。

## 调用与维护

当前由Agent依据任务与真实输入，从这里读取需要的方法和工具；控制台本机预览已接入Motion编辑器，详情见 [接口说明](../docs/console-interface.md)；主页面已接入 Codex 当前阶段执行与 Motion 只读进度窗口，完整视频导出和平台发布仍未接通。上游的桌面输出路径、固定品牌、无时长上限等默认值，需要按本项目要求适配。

上游目录不直接改中文、不自动格式化。中文解释与流程差异放项目自己的docs和Skill，控制台接入代码放console。更新上游时选择具体提交、比对变更后重新生成来源清单并验证；不要在当前快照里混入另一版本的几个文件。

## 下载与运行状态

已验证上游文件下载完整性；控制台包含真实 Codex 单阶段工作流、Motion 只读进度、原型演示和文档只读接口。没有运行上游setup、正式TTS、MP4逐帧渲染或平台发布。传递依赖的代码、npm包、浏览器、字体与模型不包含在这155个上游文件中。详细依赖与平台差异见 [运行环境](../docs/video-runtime.md)。
