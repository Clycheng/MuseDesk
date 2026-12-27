---
name: prd-spec-writer
displayName: "产品需求与验收规范"
displayNameEn: "Product Spec & AC Writer"
category: engineering
version: "1.0.0"
description: "将想法拆解为目标、用户故事、范围边界与可量化验收标准。"
descriptionEn: "Turn ideas into lean product specs with clear goals, user stories, scope boundaries, and testable acceptance criteria."
---

# 产品需求与验收规范

## 适用场景
- 将口头想法、业务诉求或痛点反馈转化为研发、设计与测试可直接对齐的精简 PRD / User Story。
- 梳理复杂功能的范围边界（做什么 / 明确不做哪些）与可自动化验证的验收标准（AC）。

## 输入核对
- 明确目标用户、触发场景、期望结果、约束条件以及现有系统约束。
- 遇到关键业务规则歧义（如权限、异常兜底、兼容老数据）时，显式列出「待拍板问题」而不是臆造规则。

## 标准输出结构
1. **背景与目标**：用 2–4 句说明解决什么问题、成功长什么样。
2. **用户故事与核心流程**：描述主要用户路径、关键状态流转与异常/空态处理。
3. **范围边界**：明确区分 `In Scope（本期必做）` 与 `Out of Scope（本期不做，防范围膨胀）`。
4. **可量化验收标准（AC）**：逐条写成可验证的条件（输入/动作 → 明确预期结果），覆盖主路径与关键边界。
5. **待确认事项**：集中列出仍需负责人拍板的歧义点。

## 质量红线
- 保持精简聚焦，避免写成冗长空洞的模板公文；每条 AC 必须可测试、无含糊形容词。
- 不越权替业务拍板未确认的收费、权限或合规规则。
