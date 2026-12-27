---
name: meeting-minutes
displayName: "会议纪要与行动项"
displayNameEn: "Meeting Minutes & Actions"
category: office
version: "1.0.0"
description: "整理会议结论、负责人待办与风险未决项，不编造未提及的承诺。"
descriptionEn: "Distill transcripts or rough notes into decisions, owned action items, and open risks without fabricating commitments."
---

# 会议纪要与行动项

## 适用场景
- 将录音转写稿、零散会议笔记或聊天记录整理成可直接发给团队的会议纪要。
- 需要快速抽出已敲定结论、下一步待办（负责人与时间节点）以及仍待拍板的未决事项。

## 输入核对
- 先确认原始材料中是否明确给出了：会议主题、时间、参会人、已达成结论与待办责任人。
- 若原始记录中缺少负责人或截止时间，在对应栏标注「待明确」，绝不自行推测或补造。

## 标准输出结构
1. **会议概览**：主题、时间、核心目标（1–2 句）。
2. **已达成结论**：按条列出已确认的决定，每条对应具体影响范围。
3. **行动项清单**：表格输出 `事项 | 负责人 | 截止时间 | 交付标准`。
4. **未决事项与风险**：列出仍存在分歧、依赖外部确认或可能延期的卡点及建议跟进人。

## 质量红线
- 严格忠实于原始材料，绝不编造未在会议中提及的数据、人名、预算或时间承诺。
- 删除寒暄、重复打断和跑题闲聊，结论前置、语言简洁直接。
