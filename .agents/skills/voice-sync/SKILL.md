---
name: voice-sync
description: 为确认口播生成预设或参考声音克隆配音，按实际音频提供字幕与动作锚点，接入 MXStudio 工作台的确认稿和 Motion 工程。支持旁白与角色分声、换声和已有录音对齐。
---

# 配音与画面对齐

读取 [配音 Skill](../../../production/voice-sync/SKILL.md)。工作台任务先读 [确认稿与 Motion 接入](../../../production/voice-sync/references/workbench.md)。脚本与可分发清禾参考音频在同一模块内。

只读取本任务已确认稿与本轮声音要求，不使用历史样片台词替代。无配音要求时继续无声预演；要求声音却缺模型或对齐数据时返回具体阻塞，不把临时时间轴当实录。当前目录的 sample-script.json、timing.js 和 voices.json 是历史资料，不参与通用生成。
