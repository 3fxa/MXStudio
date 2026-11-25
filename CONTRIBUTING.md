# 协作约定

每项任务指定一位负责人，写明目标、输入、输出位置和验收标准。分工见 [RFC #1](https://www.gitlink.org.cn/p75298136/xixi-ai-infra/issues/1)，任务与共享文件入口在对应Issue维护。

## 工作入口

- 制作视频：[制作流程](docs/workflow.md) → [对应Skill](README.md#制作与开发资料)。
- 开发控制台：[console](console/README.md) → [Agent协作说明](docs/agent-collaboration.md)、[Agent接口](docs/agent-workbench-api.md)与[代码约定](docs/code-conventions.md)。
- 评审：[成果审查Skill](.agents/skills/review-delivery/SKILL.md)，按任务选择内容、成片或软件检查。

课程提炼、独立动画样片和发布方式调查可以并行；正式配音使用已确认稿件。同一任务由负责人更新记录。

## 提交与合并

1. 使用 `task/short-description` 形式的任务分支。
2. 按 [任务模板](docs/templates/issue-task.md) 补齐目标与验收条件。
3. 合并请求采用 [交付模板](docs/templates/merge-request.md)，说明改动、验证、成果入口和未完成项。
4. 整合负责人组织评审、合并并更新进度。

## 完成标准

先核对任务范围，再检查内容或实现质量。交付应满足：文件可访问、版本可定位、源工程齐备、验收依据可查。

视频放episodes，最新验收版登记在视频索引，其他过程记录保存在Issue。换人时按 [交接模板](docs/templates/handoff.md) 写清成果位置、用法、问题与下一步；小修改直接使用Issue或合并请求记录。

## 当前限制与注意事项

- 成员权限与排期待落实，整合负责人实名待明确；模板是可复制文本，非平台自动表单。
- 当前控制台提供 Codex 单阶段执行和网页确认；本机候选先在 workspace，正式成果由交付负责人归档，团队记录人工汇总到 Issue。自动 MP4 导出、平台发布和跨机器共享仍未接通。
- 本机工作目录不作为团队唯一交付入口。未检查项明确标注，候选与已验收版本分别记录。
- 发布包准备、公开发布授权和平台发布结果分别记录；本地草案不代表对外发布或发消息授权。
