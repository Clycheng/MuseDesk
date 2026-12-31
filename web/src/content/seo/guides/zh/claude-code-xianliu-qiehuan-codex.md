---
slug: claude-code-xianliu-qiehuan-codex
locale: zh-CN
canonicalPath: /zh/guides/claude-code-xianliu-qiehuan-codex
alternatePath: /guides/claude-code-rate-limit-switch-codex
title: "Claude Code 撞上 5 小时限流，怎么切到 Codex 接着写还不丢上下文？"
description: "实测对比 Claude Code 触发 5 小时额度上限后切 Codex 的 4 种做法：零依赖 Git 交接脚本、第三方导出工具、多号轮转与本地工作台同对话切换，附可直接复制执行的命令与适用边界。"
primaryQuery: "claude code 5小时限流 切换 codex 不丢上下文"
schemaTypes: ["TechArticle", "HowTo", "BreadcrumbList"]
painEvidence: ["PAIN-02", "PAIN-03", "PAIN-04", "PAIN-05"]
lastModified: "2026-12-30"
---

# Claude Code 撞上 5 小时限流，怎么切到 Codex 接着写还不丢上下文？

Claude Code 撞上 5 小时限流后，想无缝切到 Codex 接着改代码，核心是把**当前 git diff、报错测试输出、不能破的约束和已排除的死路**整理成结构化现场再喂给 Codex，或用本地跨引擎索引直接续读。直接复制粘贴终端文字会丢失工具调用轨迹，每次切换平均浪费 10–20 分钟重头交代。

---

## 为什么一换工具就像“失忆”？（技术根因）

2026 年以来，哪怕买了 $100–$200/月的 Claude Max，在密集重构或跑子代理时依然经常 1–2 小时就撞上 5 小时滚动上限（详见 [anthropics/claude-code#16157](https://github.com/anthropics/claude-code/issues/16157) 的 1,504 条评论，以及 [#38335](https://github.com/anthropics/claude-code/issues/38335) 的 888 条评论）。

切工具卡壳的根源在于**上下文被锁死在各自的工具里**：

1. **会话存储格式互不互通**：Claude Code 把对话轨迹存在 `~/.claude/projects/<目录名>/` 的 JSONL 里，Codex 走自己独立的会话存储，两边默认互相看不见。
2. **`CLAUDE.md` / `AGENTS.md` 救不了实时现场**：就算你在仓库里同时维护了两份规范文件（[anthropics/claude-code#6235](https://github.com/anthropics/claude-code/issues/6235) 获 +6,695 赞），它们存的是长期代码规范，记不住你刚排查完的报错堆栈和半截改动。
3. **子代理被限流直接掐断**：复杂任务跑着好几个子代理，一旦额度耗尽全部中断，盘里留下一堆改了一半的文件，新工具根本不知道哪几步已经验证通过。

正如 Hacker News 开发者在 [item?id=47075089](https://news.ycombinator.com/item?id=47075089) 里的吐槽：换工具本身不难，难的是复制终端文本带不过去工具调用记录，每次都要花 10 分钟重新讲一遍刚才试过什么。

---

## 市面 4 种解法客观横评

| 方案 | 配置成本 | 保留代码改动与踩坑记录？ | 额外 Token 成本 | 日常维护成本 | 适合谁 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. 手工 Git + 交接 Markdown 脚本（免费 DIY）** | 2 分钟 | 部分保留（看是否记得提前记踩坑点） | 极低（1 份简短摘要） | 中——突发限流来不及总结就抓瞎 | 每周偶尔撞一两次限流的开发者 |
| **2. CLI 导出桥接工具（如 `npx continues`）** | 5–10 分钟 | 保留对话文本，但原始日志偏冗长 | 中–高（整段历史灌入新窗口） | 中——上游日志结构一改就可能失效 | 只用纯终端、不装桌面界面的极客 |
| **3. 多 Claude 账号轮转（如 `claude-swap`）** | 5 分钟 | 不离开 Claude 生态 | 需买 2 个以上 Claude 付费号 | 低（但高频轮询用量可能撞 429） | 不想换 Codex、愿意多开几个 Claude 号的人 |
| **4. 本地多引擎工作台（MuseDesk）** | 3 分钟 | 完整保留——本地 SQLite 索引跨引擎共享 | 本地检索 0 费用，按需读关键轮次 | 低——同对话直接切模型 | 天天同时用 Claude Code + Codex + 国产 API 的人 |

---

## 零依赖免费实操：不装任何工具的 60 秒无损交接脚本

如果你只是偶尔撞限流，完全不需要多装一层软件。下面这套脚本直接放进项目里就能把切换损耗压到 1 分钟以内。

### 第一步：用脚本自动导出仓库真实进度
在项目根目录保存并运行 `handoff.sh`（记得把 `.ai-handoff.md` 写入 `.git/info/exclude`，避免误提交）：

```bash
#!/usr/bin/env bash
set -euo pipefail

OUT=".ai-handoff.md"
{
  echo "# 当前任务现场 ($(date '+%Y-%m-%d %H:%M'))"
  echo ""
  echo "## 分支与未提交状态"
  git status -sb
  echo ""
  echo "## 最近 5 次提交"
  git log -n 5 --oneline
  echo ""
  echo "## 改动文件概览"
  git diff --stat
  echo ""
  echo "## 当前未提交补丁（前 400 行）"
  git diff | head -n 400
} > "$OUT"

echo "已生成 $OUT，补上 3 条约束后再启动 Codex。"
```

### 第二步：在文件顶部手补 3 句 `git diff` 看不出来的关键信息
Codex 自己能读懂代码改动，但读不懂你脑子里的禁区和已经证伪的方案。花 20 秒补在 `.ai-handoff.md` 最前面：

```markdown
## 当前目标
修复登录态刷新时的并发竞态，不改动对外 Cookie 名称。

## 绝对不能碰的约束
- 必须兼容旧版 Android 客户端请求头。
- 不引入新的 Redis 外部依赖。

## 已经试过且失败的路线（别重复试）
- 在 `refreshHandler` 加全局互斥锁会导致并发 `/me` 接口死锁。
```

### 第三步：一行命令让 Codex 精准接手
```bash
codex "先读 .ai-handoff.md，核对当前 git diff 并重跑失败单测，避开已证伪的互斥锁方案继续修复。"
```

### 这套免费脚本在什么地方会开始吃力？
- Claude 在半轮输出中突然撞限流，你还没来得及让它吐出排查结论；
- 你需要翻两小时前甚至昨天聊过的架构决定，`git diff` 里根本没有；
- 一天在 Claude、Codex、DeepSeek 之间切四五次，窗口开满屏，自己变成“人肉复制粘贴机”。

---

## 用 MuseDesk 3 分钟实现同对话换模型接着写

如果你每天都在多个工具间来回切，可以把 MuseDesk 当作装在自己电脑上的统一调度层（直接调用你本机已登录的 Claude Code、Codex、Antigravity 和兼容 API，代码和记录全留本地）：

1. **启动本机工作台**：在 macOS 或 Linux 上运行 `musedesk-node`（Windows 目前支持 WSL2，Tauri 2 签名桌面安装包即将上架；配 Web 工作台与原生 Android 端），把项目目录绑定到一个独立空间。
2. **正常用 Claude Code 写代码**：对话过程中的每轮结论、文件引用与文档修改都会实时写入本机 SQLite FTS5 索引，不消耗额外模型额度。
3. **撞上 5 小时限流时，直接在当前对话把引擎切到 Codex**（或 DeepSeek / Kimi / Antigravity）：新模型直接检索本空间的历史轮次和已确认约束，接着改同一份本地仓库代码，省去手工复制日志与重头交代背景的 15 分钟。

---

## 诚实适用边界：什么情况别装 MuseDesk？

- **几乎不撞限流、只用单一 CLI**：直接用官方终端最省事，不必多加一层本地工作台。
- **只想在两个付费 Claude 账号间来回切，完全不碰 Codex**：用纯 MIT 开源的 `claude-swap` 更轻量。
- **没买第二家模型额度或 API Key**：MuseDesk 不赠送也不转卖模型额度，切过去需要你自带 Codex 或其他兼容 API 账号。
- **公司合规要求代码只能在云端沙盒运行**：MuseDesk 坚持代码与历史记录留在本机，不适合纯云端托管采购。

---

## 延伸阅读与对比
- [一台电脑同时跑公司项目和个人副业：如何防止 Claude Code 串记忆与混 Git 身份？](/zh/guides/yiji-duozhanghao-claude-code-geli)
- [MuseDesk vs claude-swap：纯切号工具和跨引擎本地工作台怎么选？（英文对比）](/vs/claude-swap)
- [MuseDesk 常见问题（隐私、协议、iOS 现状与安装）](/zh/faq)
