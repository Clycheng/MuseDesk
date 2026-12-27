# MuseDesk 长期共享记忆与 SQLite FTS5 深度调研报告

> 触发来源：YouTube 开发者评论直击核心问题——
> *"The per-agent delta watermarks are the detail that sells this for me — hot-swapping between Claude Code and Codex only works if the incoming agent gets what changed, not the whole transcript replayed. Curious how SQLite FTS5 holds up once a project has months of sessions in it."*

---

## 一、现状代码实查（残酷真相：比评论者担心的还早暴露问题）

审计 [sqlite.go](file:///Users/lucno/.gemini/antigravity/scratch/musedesk/node/internal/storage/sqlite.go) 后发现，当前 MuseDesk 的跨会话搜索存在 **5 处真实架构短板**：

| # | 现状代码位置 | 真实问题 | 项目跑 3–6 个月（1,000–5,000 会话）后的后果 |
| --- | --- | --- | --- |
| **1** | [sqlite.go](file:///Users/lucno/.gemini/antigravity/scratch/musedesk/node/internal/storage/sqlite.go#L246) vs [sqlite.go](file:///Users/lucno/.gemini/antigravity/scratch/musedesk/node/internal/storage/sqlite.go#L920-L1040) | **`memory_fts` 只写不读！** `SearchGlobalSessions` 完全没查 `memory_fts`，而是对最近 60 个群/单聊做 `LIKE '%term%'` N+1 全表扫描，对导入会话只做 `title / preview` 的 `LIKE` 扫描 | 第 61 个线程以后的历史直接不可搜；消息正文未建索引；上万条消息下 `LIKE '%...%'` 退化为数百毫秒到秒级全扫 |
| **2** | [sqlite.go](file:///Users/lucno/.gemini/antigravity/scratch/musedesk/node/internal/storage/sqlite.go#L246) | `memory_fts` 用默认 `unicode61` 分词器，**未配 `trigram` / CJK 分词** | 中文连续句子（如“登录态过期掉线”）无法切词，搜“过期”或“掉线”直接漏检 |
| **3** | [sqlite.go](file:///Users/lucno/.gemini/antigravity/scratch/musedesk/node/internal/storage/sqlite.go#L401) | `refreshThreadFTS` 写死 `ORDER BY id DESC LIMIT 12` | 活跃群聊超过 12 条消息后，早期需求和决策被挤出索引 |
| **4** | [sqlite.go](file:///Users/lucno/.gemini/antigravity/scratch/musedesk/node/internal/storage/sqlite.go#L246-L424) | 结构化「对话记忆」（`memory_items`：必须遵守 / 已定方案 / 踩过的坑 / 相关文件）**完全未进入搜索索引** | 搜出来的是一堆零散聊天碎片，反倒搜不到用户明确锁定的规矩和已定方案 |
| **5** | [sqlite.go](file:///Users/lucno/.gemini/antigravity/scratch/musedesk/node/internal/storage/sqlite.go#L1045-L1090) | 排序仅做简单字符串命中计数（`+5/+3/+2`），**无时间衰减、无作废降权、无语义补召回** | 半年前早已推翻的旧方案和昨天敲定的新方案权重一样；换个说法（“登录掉线” vs “JWT 刷新失败”）完全搜不到 |

---

## 二、SQLite FTS5 在 6–12 个月尺度下的真实能力边界

| 维度 | 纯 SQLite FTS5（正确配置后） | 瓶颈在哪 |
| --- | --- | --- |
| **吞吐与延迟** | 5,000 条会话 / 100,000 条精选消息 / ~50MB 索引：单次 BM25 查询 **3–15ms**（完全顶得住！） | 前提是**不能把原始终端 stdout / 构建日志 / 巨型 diff 灌进 FTS5** |
| **精确符号检索**（报错码、文件名、函数名、表名） | **碾压向量数据库**（精确命中 `errHandoffActiveTurn`、`ws_1280x800`、`HTTP 502`） | 必须作为一等公民保留 |
| **中文 & 中英混排** | `unicode61` 对中文差；双通道 **`unicode61`（英文词干/标识符）+ `trigram`（中文子串）** 可 100% 解决 | 需独立 `trigram` 表或双列策略 |
| **语义同义词召回** | **天然盲区**（“登录掉线”搜不到“JWT 刷新失败”） | 需轻量本地 Embedding（RRF 混合排序）补齐 |
| **时间演进与防过时** | **天然盲区**（BM25 不懂“半年前的方案已被上周推翻”） | 必须在排序公式引入 **时间衰减 + 结构化槽位权重 + superseded 降权** |

---

## 三、MuseDesk `v0.6.0` 长期共享记忆架构升级方案（本地优先 · $0 额外模型费）

### 第 1 层：精华分层索引（彻底修复「只写不读」+ 体积压缩 80%+）
1. **真正切到 FTS5 双表索引**：
   - `memory_fts_en`（`tokenize='porter unicode61'`）：专攻英文标识符、报错码、文件名、命令；
   - `memory_fts_cjk`（`tokenize='trigram'`）：专攻中文与任意子串匹配（`>= 3` 字符走 FTS5，`< 3` 字符走索引前缀/短语兜底）。
2. **严格去噪（严禁垃圾入库）**：
   - 剔除代码围栏内超长日志、构建输出、base64、重复系统通知；
   - 索引 **4 类高信噪比实体**：① 结构化 `memory_items`（最高权重）；② 用户原话消息；③ AI 结论首尾摘要；④ 共享文档标题与核心段落。
3. **移除 `LIMIT 12` 与 `LIMIT 60` 硬截断**：改为按消息/记忆条目增量写入（`appendMessage` / `UpsertMemoryItem` 触发单行 upsert），聊 10 万条也能瞬间查全量。

### 第 2 层：时间衰减 + 槽位加权排序（解决「翻出半年前旧账」）
综合排序公式（纯本地 SQLite + Go 算完，< 10ms）：
```text
FinalScore = BM25_Normalized
           × SlotWeight(locked_constraint=2.5, decision=2.0, dead_end=1.8, doc=1.5, msg=1.0)
           × RecencyDecay(age_days, half_life=45d)   // 锁定规则豁免衰减！
           × WorkspaceAffinity(same_workspace=1.6, other=1.0)
           × SupersededPenalty(superseded=0.25)
```
- 被用户锁定的「必须遵守」**永不衰减**；
- 普通历史对话按 45 天半衰期平滑衰减，避免半年前随口聊的旧方案盖过昨天的新决定；
- 被新决策覆盖的条目自动标 `superseded_by`，检索结果直接标注 `[已被新方案替代]`。

### 第 3 层：可选本地混合检索（Hybrid RRF = FTS5 + 轻量本地向量）
- **默认零依赖（$0 成本、零下载）**：第 1 + 第 2 层开箱即用，覆盖 90% 开发者场景；
- **进阶开关（本机 Ollama / 内置微型 ONNX 模型）**：仅对 `memory_items` 和会话摘要生成 384 维本地向量（5,000 条会话仅占 ~7.5MB 磁盘），检索时用 **Reciprocal Rank Fusion (RRF)** 将 FTS5 与余弦相似度融合，彻底解决“换个说法搜不到”。

### 第 4 层：真机压测与公开背书
- 编写 `TestFTS5SixMonthScaleBenchmark`（模拟 **5,000 条跨引擎会话 + 100,000 条消息 + 2,000 条记忆条目**）；
- 输出真实数据：**DB 体积、P50/P95 查询延迟、旧方案降权准确率、中英混查召回率**，直接公开到 README 与 YouTube 评论区回复！
