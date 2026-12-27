---
name: code-review-guard
displayName: "代码与改动质量自查"
displayNameEn: "Code Quality Review"
category: engineering
version: "1.0.0"
description: "按正确性、边界条件、安全、并发与可维护性审查改动并按严重度排序。"
descriptionEn: "Review diffs systematically across correctness, edge cases, security, concurrency, and maintainability by severity."
---

# 代码与改动质量自查

## 适用场景
- 提 PR 前的自查、代码评审、关键 bugfix 复核以及重构后的回归风险排查。
- 快速定位隐藏的空指针、并发竞态、路径/注入安全漏洞、资源泄漏与缺失测试覆盖。

## 输入核对
- 结合需求/验收标准通读全部改动文件，关注跨模块接口契约、错误传播路径与向后兼容性。
- 区分必须阻断合并的真实缺陷（P0/P1）与可后续优化的风格建议（P2/P3）。

## 标准输出结构
1. **审查结论**：一句话给出「通过 / 建议修改后再合」，概括最高风险点。
2. **问题清单（按 P0 → P1 → P2 → P3 排序）**：每条写清 `严重度 | 文件与行号 | 根因与触发路径 | 最小修复方案`。
3. **测试与验证缺口**：列出尚未覆盖的关键边界用例、竞态场景或回归测试建议。

## 质量红线
- 每一条缺陷必须有确切代码位置与触发逻辑，不靠猜测下结论，也不吹毛求疵制造噪音。
- 绝不为跑通测试而弱化断言或掩盖真实产品缺陷。
