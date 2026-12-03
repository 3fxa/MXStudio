---
name: script-to-video
description: 根据已确认的中文口播制作本项目的1–3分钟AI Infra动效视频，包括三个候选关键帧、分镜、配音字幕、可编辑工程与成片检查。用于正式制作或指定的技术动画样片，不负责重新选择选题或公开发布。
---

# 将口播制作成视频

负责05视觉风格、06视频制作及07返修，交付1–3分钟中文动效视频和可继续修改的工程。

口播与文字分镜按 [topic-to-script](../topic-to-script/SKILL.md) 的统一规范交接，制作时引用对应确认版本。

## 输入与工具

从Issue读取目标、确认记录和已有工程，从 `narration/<视频ID>.md` 读取已确认稿件。制作目标可用 `docs/templates/episode-brief.md` 补充到Issue或工具工作目录。

核对实际工具与依赖，按任务选用 `vendor/skills/motion-showreel/SKILL.md` 或 `vendor/skills/sglang-explainer-video/SKILL.md`。前者适合通用代码动效，后者面向技术文章或PR；品牌、输入要求和时长按本项目适配。

画面设计和返修使用 [mX Studio](../mx-studio/SKILL.md)，按本次口播独立设计图解与运动。需要角色时参考 [曦曦动作](../xixi-motion/SKILL.md)，有字幕或录音时参考 [配音匹配](../voice-sync/SKILL.md)。Transformer v3 是画面与节奏参考，实际时序以本片稿件和确认音轨为准。

## 本机工作台任务

按 [制作流程](../../../docs/workflow.md#mxstudio-本机-skill) 的本机编号执行。确认口播后第 6 步按 mx-studio Skill 交付可播放的动态短段，确认后第 7 步沿用短段工程扩展完整视频。按照 [分镜格式](../../../console/scripts/motion-format.md) 为已选画幅提交 `mx-studio` v2 清单、`createScene` 场景模块与依赖；沿连续时间轴绘制对象变化，用注入的新版 `headLibrary` 编排曦曦，字幕用 `captions`，有实际配音时附本任务的 WAV。第 8 步检查整片预览，按反馈定位到具体版本和时间。工作台生成预览，在用户确认后由第 9 步导出 MP4 和材料包。按提示写入任务 workspace。

## 直接制作与团队交付

1. 从 `resources/` 查找可复用画面、模板和经验，对正式视频提供三个可比较关键帧，在Issue记录选择。
2. 在制作工具的工作目录组织分镜与工程，写清每镜头的问题、对象变化及口播对应关系。
3. 保存本次稿件版本、实际音频、字幕、素材、依赖与时间轴，按真实配音组织画面。
4. 先看关键帧和局部预览，再导出视频到 `episodes/<视频ID>-v1.mp4`；大视频可在视频索引登记共享链接。
5. 实际观看试听导出文件，检查可读性、技术内容、术语读音、音画同步，修正后复看。

需要处理时间轴和复用时读取 [音画与复用](references/timeline-and-reuse.md)。

## 预览与交付

在Issue提供视频与工程入口、输入版本、检查结果和下一步。修改意见绑定候选版本、镜头或时间点；内容问题回到计划或口播，视觉与同步问题修改工具工程。新导出使用新版本，核对迟到的异步结果属于哪版输入。

用户验收后更新 `episodes/README.md` 的视频入口与最新验收版。工程在Issue提供可访问入口并保留继续修改所需的文件。挑选真正有用的动画模板、素材、风格和发音经验放 `resources/`，注明来源和用法。

## 注意事项

episodes只放视频与导航README，不创建source、content、design、runs、project或publication等每期目录。独立样片按用户范围交付，无口播样片不强制增加配音字幕。正式成片需要实际观看试听与用户验收。输入变化后复核受影响决定，旧验收版保留；公开发布按明确授权执行。
