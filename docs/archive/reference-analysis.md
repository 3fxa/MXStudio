# 参考仓库与取舍

查阅日期：2026-11-17。以下区分参考仓库已有做法和本项目选择的应用方式。

## 工作台页面的流程参考

2026-11-17实际浏览 [科普曦曦工作台](https://xixi-ai-infra-workbench.jazzy-tulip-7112.chatgpt.site/) 的九个阶段及数据复盘页面。它将课程输入、选题、研究与计划、口播稿、视觉风格、视频制作、预览与修改、发布包、发布与沉淀分开；预览意见对应关键帧，发布后可记录结果并复用风格开始下一期。

本仓库采用这条创作顺序，将每步输入输出、五个制作 Skill 和现有文件位置对应起来。九个页面不扩展为九个目录或独立插件；本机状态与确认由工作台保存，团队记录由负责人汇总到对应 Issue，视频放episodes，复用材料放resources。发布后的真实数据回流到下一期候选，不增设独立数据系统。

## 其他参考：各吸收一项有用做法

| 参考来源 | 已观察到的做法 | 本项目采用 | 保持轻量的取舍 |
| --- | --- | --- | --- |
| [agentsmd/agents.md](https://github.com/agentsmd/agents.md/blob/main/README.md) | 用独立文件给 Agent 提供环境、检查、提交指引 | 根 AGENTS.md 提供读取顺序、目录职责和真实操作入口 | 保持短入口；没有不同局部规则时不逐目录添加 AGENTS.md |
| [anthropics/skills](https://github.com/anthropics/skills/blob/main/README.md) | Skill 是独立目录，包含说明、脚本与资源 | 五个业务 Skill 独立维护，详细检查按需引用 | 每个 Skill 只创建实际需要的资源，不引入插件市场或强制凑齐目录 |
| [github/spec-kit 任务模板](https://github.com/github/spec-kit/blob/main/templates/tasks-template.md) | 任务写明路径、依赖与独立验收；并行要求无文件冲突和依赖 | 现有 Issue 模板补工作安排、验收方法和具体例子 | 小任务只用一张任务卡，不复制整套 spec、plan、research、contracts 文件链 |
| [obra/superpowers 执行模板](https://github.com/obra/superpowers/blob/main/skills/subagent-driven-development/implementer-prompt.md)、[审查模板](https://github.com/obra/superpowers/blob/main/skills/subagent-driven-development/task-reviewer-prompt.md) | 执行者拿到必要上下文并报告结果；审查先核对需求，再检查质量 | 简短交接模板，成果审查采用同样顺序 | 同一评审者和一份记录即可，不引入控制器、ledger 或强制多 Agent 工作流 |
| [motion-showreel](https://github.com/ConardLi/garden-skills/blob/main/skills/motion-showreel/SKILL.md) | Brief、风格帧、声音与画面共用时间轴，交付可编辑工程并检查成片 | Brief 与风格档案模板，音画时间基准只维护一份，预览后修正 | 制作工具按现有工程选择；不一次接入全部渲染技术，不额外复制其所有确认步骤 |
| [sglang-explainer-video](https://github.com/BBuf/AI-Infra-Auto-Driven-SKILLS/tree/ecfadca7e60a26105c72dfa384b4617c7d26ba44/skills/sglang-explainer-video) | 先理解技术资料，保留实际语音时间信息，积累发音修正与案例 | 研究留在现有撰写计划，增加轻量复用资料入口，发音修正注明适用条件 | 不继承无限时长、固定品牌或完整 PR 覆盖要求；仍围绕1–3分钟单知识点 |

这些做法大部分已在先前方案中体现。本次将缺少的部分补到现有任务卡、协作说明与 Skill，并增加 Brief、交接、风格三个短模板及一个复用资料入口。保留五个制作 Skill，另用一个启动 Skill 打开本地工作台。

## vllm-rlt 的实际结构

核实其默认分支 main 的提交为 `c338aaa32f24b485576fafef069e00dd35627b0e`。

该快照包含三个 Skill，均在 `.agents/skills/`。完整树未发现 `AGENTS.md` 或 `CLAUDE.md`。主要接入链是 README → CONTRIBUTING → 开发指南 → 对应 Skill；PR 模板再次引用审查要求。

| 文件 | 实际特点 | 本草案吸收方式 |
| --- | --- | --- |
| [review-pr/SKILL.md](https://github.com/InferMatrixLab/vllm-rlt/blob/c338aaa32f24b485576fafef069e00dd35627b0e/.agents/skills/vllm-rlt-review-pr/SKILL.md) | 明确审查范围，固定版本，按变更选择参考，有依据地报告问题；允许零问题 | 成果审查按内容/成片/软件分流，检查绑定具体文件，未检查项不当作缺陷 |
| [rlt-perf-opt/SKILL.md](https://github.com/InferMatrixLab/vllm-rlt/blob/c338aaa32f24b485576fafef069e00dd35627b0e/.agents/skills/rlt-perf-opt/SKILL.md) | 先理解实际执行路径，固定输入环境，保留原始证据，分清测量与推断 | 先理解技术内容；动画记录口播、配音、时间轴与输出的对应版本；制作结果可追溯 |
| [rlt-refactor/SKILL.md](https://github.com/InferMatrixLab/vllm-rlt/blob/c338aaa32f24b485576fafef069e00dd35627b0e/.agents/skills/rlt-refactor/SKILL.md) | R01–R25 稳定规则编号，逐条给出具体约束与例子 | 在需要讨论和复用的审查规则中保留稳定编号，并给视频任务例子 |
| [开发指南](https://github.com/InferMatrixLab/vllm-rlt/blob/c338aaa32f24b485576fafef069e00dd35627b0e/docs/developer-guide.md) | 开发步骤接入相关 Skill，按影响范围验证，形成有依据的经验 | README、贡献指南明确每阶段调用的能力，不靠 Agent 猜目录 |
| [openai.yaml](https://github.com/InferMatrixLab/vllm-rlt/blob/c338aaa32f24b485576fafef069e00dd35627b0e/.agents/skills/vllm-rlt-review-pr/agents/openai.yaml) | 审查 Skill 单独提供显示名、简述与默认提示词 | 可以后续添加中文客户端展示元数据；它不是新的 Agent 角色或执行器 |

## 保留我们自己的需求

本草案的根 AGENTS.md、视频、交接记录、人工选题与风格确认均来自我们的项目设计，不是 vllm-rlt 已有功能。

vllm-rlt 的人类贡献意图四问和“是否需要 PR”是其贡献政策。本项目复用现有明确目标与制作流程中的版本确认，不复制额外的统一询问环节。GPU A/B、BF16、KV 等专属要求也不移植到普通视频任务。

其重构和性能 Skill 正文较长，不能据此得出所有 Skill 都应写成大手册。这里将复杂的成片与软件审查拆到 references，简单阶段保持短正文。没有稳定脚本就不预建空 scripts；没有模板需求就不凑 assets。

GitHub 配置不能假定在 GitLink 自动生效。本草案只提供可复制的中文任务与交付文本。`.agents/skills/` 采用同一维护位置，但具体客户端的加载与自动发现仍需实际验证。

## 中文化方式

`SKILL.md`、`name`、`description`、`references/` 等规范标识保持稳定；标题、描述、步骤、检查要点和示例用中文。业务名称采用本项目语义，不仅替换英文单词。本文与所附 Skill 为按项目需求重新编写的草案，来源方法保留上面的固定版本链接。

## 参考范围说明

查阅仅用于框架与方法比较，未执行参考仓库程序或安装框架。

页面明确标记演示模式，制作进度含模拟配音和渲染，复盘含示例数据。制作与预览中可见Motion Showreel编辑器容器，但这不足以证明后台已连接真实渲染或发布服务。本次据此调整本地流程与接口草案，未修改在线站点，也未将示例课程、数据或已完成状态导入正式工程。
