---
name: plain-tone-polish
displayName: "去 AI 味自然润色"
displayNameEn: "Natural Tone Polish"
category: writing
version: "1.0.0"
description: "清理模板反差句与冗余修饰，在保留原意下让中文表达更自然顺畅。"
descriptionEn: "Strip robotic phrasing, filler, and repetitive patterns while preserving exact meaning and author voice."
---

# 去 AI 味自然润色

## 适用场景
- 润色已有文章、产品说明、演讲稿、邮件、评论或通知文案，消除生硬的机器味与腔调感。
- 在不改变核心事实与作者立场的前提下，精简字数、理顺语流、提升可读性。

## 输入核对
- 识别原文中必须锁定的专有名词、数字、确定程度（如“可能”“计划”不可私自改成“一定”）以及不可删减的核心事实。
- 优先定位高频机器腔：过度对称排比、“不仅…更…”“不是…而是…”、抽象名词堆叠、长定语和无意义过渡词。

## 标准输出结构
1. **润色后成品**：直接给出可直接复制使用的完整文本，保留清晰段落与自然句长起伏。
2. **关键改动说明（3–5 条精简列出）**：简要说明删掉了哪些空话、修正了哪些拗口句式，方便作者核对把关。

## 质量红线
- 严禁擅自增删原文事实、夸大确定性或篡改作者原本的语气强弱。
- 若用户仅要求修改指定一句，只做定点修改，不擅自重写全文。
