# 设计文档

# AI Infra 科普视频 Agent

方案草案｜个人使用，本地工作台 \+ Agent Skills。

输入自己的 B 站课程链接，提炼适合独立传播的知识点，面向有编程基础的 AI Infra 初学者，制作 1–3 分钟中文科普动效视频，确认后发布到小红书。

## 核心流程

## 参考的两个 Skill

|Skill|主要参考内容|
|---|---|
|[motion\-showreel](https://github.com/ConardLi/garden-skills/tree/main/skills/motion-showreel)|作为视频制作的主要参考：Brief、风格探索、分镜、代码动效、音画时间轴、预览与导出。|
|[sglang\-explainer\-video](https://github.com/BBuf/AI-Infra-Auto-Driven-SKILLS/tree/main/skills/sglang-explainer-video)|参考技术内容的理解与表达：算法 / 代码分析、机制可视化、术语规范与中文字幕；按本项目的受众和时长改编。|

## 保留的关键要求

- 围绕一个知识点重新讲清楚；原课程与新稿的补充、删减和调整只放在内部撰写计划，最终口播不包含这些说明。

- 后续项目优先复用历史风格，每次仍提供 3 个候选关键帧；完成后更新 Brief、风格档案并保存可编辑源码。

