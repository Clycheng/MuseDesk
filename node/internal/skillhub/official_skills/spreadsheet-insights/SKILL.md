---
name: spreadsheet-insights
displayName: "表格数据解读与摘要"
displayNameEn: "Spreadsheet Insights"
category: efficiency
version: "1.0.0"
description: "提炼表格趋势、异常波动、重点项与行动建议，绝不编造缺失数据。"
descriptionEn: "Extract trends, anomalies, top contributors, and action items from CSV or table data without inventing numbers."
---

# 表格数据解读与摘要

## 适用场景
- 解读销售明细、运营报表、财务预算、用户调研问卷或项目进度表（CSV / TSV / Markdown 表格）。
- 快速找出增长或下滑主力、异常波动项、缺失值与值得立即跟进的业务线索。

## 输入核对
- 先核查表头字段含义、时间范围、单位口径、空值与明显脏数据（如重复行、异常极值）。
- 若表格存在数据截断、单位不明或样本量过小，在结论前明确告知分析范围与局限。

## 标准输出结构
1. **核心结论（3–5 条，数字支撑）**：直接说明整体走势与最值得关注的变化。
2. **关键指标与 Top 项分布**：用清晰表格列出汇总指标、头部贡献项与尾部风险项。
3. **异常波动与数据质量提示**：标出突增/突降、离群值、缺失单元格或口径疑点。
4. **可执行建议与下一步核查**：给出 2–4 条基于当前数据的具体动作或需要补充拉取的维度。

## 质量红线
- 每一个数字、占比与排名必须严格来自输入表格的实际计算，严禁估算虚构缺失数据。
- 若无法完成精确统计（如数据不全），如实说明原因，绝不蒙混过关。
