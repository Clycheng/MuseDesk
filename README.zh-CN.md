<div align="center">

<a href="https://musedesk.cc">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg" />
    <img alt="MuseDesk — 消除换 AI 失忆 · 开源公有上下文引擎" src="assets/hero-banner-light.svg" width="100%" />
  </picture>
</a>

<br />
<br />

<h3>消除换 AI 失忆 — Claude Code、Codex 与 Antigravity 的公有上下文引擎</h3>

<p>
  <strong>开源、100% 本地优先的公有上下文工作台（Shared Context Engine）。</strong><br />
  限流或卡壳时在同对话无缝热切换 AI 不丢上下文，<strong>零额外模型费</strong>互通三端历史记忆，随时用电脑或手机指挥你的本机 AI 开发团队。
</p>

<p>
  <a href="https://musedesk.cc"><strong>🌐 官方网站</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/demo"><strong>✨ 免登录在线演示</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/app"><strong>🚀 进入工作台</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Clycheng/MuseDesk/releases"><strong>📦 版本下载</strong></a>
  &nbsp;·&nbsp;
  <a href="./COMMERCIAL.md"><strong>📄 商业授权</strong></a>
</p>

<p>
  <a href="./README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
</p>

<p>
  <a href="https://github.com/Clycheng/MuseDesk/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Clycheng/MuseDesk/ci.yml?style=flat-square&logo=githubactions&logoColor=white&label=CI" alt="CI Status" /></a>
  <a href="https://github.com/Clycheng/MuseDesk/releases/latest"><img src="https://img.shields.io/github/v/release/Clycheng/MuseDesk?style=flat-square&color=0071e3&logo=github&label=Release" alt="Latest Release" /></a>
  <a href="https://github.com/Clycheng/MuseDesk/stargazers"><img src="https://img.shields.io/github/stars/Clycheng/MuseDesk?style=flat-square&color=f59e0b&logo=github" alt="GitHub Stars" /></a>
  <img src="https://img.shields.io/badge/Go-1.26-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go 1.26" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=111827" alt="React 19" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-PolyForm_NC_1.0-6d5ce7?style=flat-square" alt="PolyForm Noncommercial 1.0.0" /></a>
</p>

</div>

---

## 🎬 76 秒产品实录演示

<p align="center">
  <a href="https://www.youtube.com/watch?v=6AN70Ioj3js" title="在 YouTube 观看 76 秒 MuseDesk 公有上下文引擎实录演示">
    <img src="assets/demo-video-poster.png" alt="MuseDesk 76 秒英文实录演示" width="92%" />
  </a>
  <br />
  <sub>
    ▶ 点击上方在 YouTube 观看 76 秒实录演示（英文版）· 或 <a href="https://musedesk.cc/demo"><strong>免登录在浏览器直接体验交互工作台 →</strong></a>
  </sub>
</p>

---

## 🧠 为什么做 MuseDesk？核心壁垒：公有上下文机制

传统 AI 编程终端把上下文锁死在各自的工具里——一旦 Claude Code 触发 5 小时限流，或者你想切到 Codex 跑测试、切到 Antigravity 验收界面，**新接手的 AI 瞬间彻底失忆**，只能一遍遍重新复制背景和报错。

MuseDesk 反转了这套架构：**会话与工作记忆归属本地「公有上下文引擎」**，Claude Code、Codex 与 Antigravity 只是插在同一条连续时间线上的**可热插拔大脑**。

| 真实痛点 | ❌ 使用 MuseDesk 之前 | ✅ 使用 MuseDesk（公有上下文） |
| --- | --- | --- |
| **换 AI Agent 就失忆** | Claude 切到 Codex，得重新粘贴半个项目背景和报错日志 | **同对话热切换 + 增量游标** — 分引擎 `synced_seq` 游标与安全交接点，切走再切回**只补发漏掉的增量轮次** |
| **跨端历史记忆割裂** | 昨天在 Codex 定好的方案，今天 Claude 完全不知道；全塞 `CLAUDE.md` 又费 Token 又降智 | **防失忆工作记忆 + 本地 MCP（0 额外模型费）** — SQLite + FTS5 本地全量索引三端历史，按需精读最相关 1～3 条 |
| **写到一半触发限流** | 触发 5 小时配额限制，任务被迫中断 | **灵动岛实时额度 + 无缝接力** — 一眼看清三端余量，同对话直接切另一个引擎接着干 |
| **多 Agent 把目录搞炸** | 跑出 80+ 失控 Git Worktree，分支冲突清理不完 | **共享群聊上下文 + `WriteLease`** — 前端（Claude）、后端（Codex）、测试（Antigravity）共享同一上下文与代码目录 |
| **离开电脑任务就停** | 出门后卡在一条命令授权，手机连 SSH / 远程桌面极其难用 | **443 主动外连 + 手机网页/PWA** — 实时干活日志、一键审批、查看 Git Diff、双向发图与随时中断 |
| **技能要装三遍** | Claude、Codex、Antigravity 各自维护一套 `SKILL.md` | **全局技能中心（`~/.agents/skills`）** — 装一次，三端自动同步与智能按需触发 |

---

## ⚖️ 与同类方案对比

| 核心能力 | **MuseDesk** | 官方 `claude remote-control` | VibeTunnel / Happy Coder | Conductor / Orca |
| --- | :---: | :---: | :---: | :---: |
| **Claude + Codex + Antigravity 公有上下文** | ✅ 统一账本 + 增量游标 | ❌ 仅限 Claude | ❌ 仅终端串流 | ⚠️ 各 Agent 独立会话 |
| **限流同对话热切换不失忆** | ✅ 零重复解释 | ❌ Claude 限流即卡死 | ❌ 需手动复制 | ❌ 需新开会话 |
| **跨端本地 MCP 记忆（0 额外 API 费）** | ✅ 内置 SQLite FTS5 + 工作记忆 | ❌ 无 | ❌ 无 | ❌ 无 |
| **手机结构化界面（审批 / Diff / 日志 / 中断）** | ✅ Web / PWA / Expo App | ✅ 官方 App | ⚠️ 手机看终端黑框 | ❌ 仅桌面端 |
| **零 Worktree 爆炸** | ✅ 共享目录 + `WriteLease` | ✅ 单会话 | ✅ 单终端 | ❌ 大量孤儿 Worktree |
| **代码与 Key 100% 留本机 + 支持开源自建** | ✅ 6MB Go 进程 + Docker | ⚠️ 依赖官方云中继 | ✅ 本地 / Tailscale | ✅ 本地桌面 |

---

## ✨ 界面一览

<table>
  <tr>
    <td width="50%" align="center">
      <a href="https://musedesk.cc/#pain-points">
        <img src="assets/preview-painpoints.png" alt="MuseDesk 使用前后痛点对比动画" width="100%" />
      </a>
      <br />
      <strong>使用前后对比 — 彻底告别换 AI 失忆</strong>
      <br />
      <sub>直观对比三端上下文孤岛、跨端记忆检索与离开电脑后的远程协同体验。</sub>
    </td>
    <td width="50%" align="center">
      <a href="https://musedesk.cc/demo">
        <img src="assets/preview-demo.png" alt="多 Agent 群聊与远程审批" width="100%" />
      </a>
      <br />
      <strong>共享上下文群聊 &amp; 手机端一键审批</strong>
      <br />
      <sub>在同一个群里 <code>@</code> Claude、Codex、Antigravity 分工干活，实时看额度、审 Diff 并远程授权。</sub>
    </td>
  </tr>
</table>

---

## 🧭 架构一览

你的源代码、API Key、CLI 登录态与完整公有上下文数据库**永远不出本机**。`musedesk-node` 是仅约 6 MB 的纯 Go 静态守护进程，通过 `:443` 主动外连 WSS 中继，无需公网 IP，无需开放入站端口。

```mermaid
flowchart LR
    subgraph Clients["📱 多端客户端（Web · PWA · Expo 手机 App）"]
        UI["React 19 / Expo 工作台<br/>白盒记忆抽屉 · 上下文健康度胶囊"]
    end

    subgraph Relay["☁️ 无状态 WSS 中继（:443 TLS）"]
        WS["musedesk-relay<br/>零对话落盘 · 严格 Origin 校验"]
    end

    subgraph Host["💻 你的 Mac / Linux 开发机（数据 100% 本地）"]
        Node["musedesk-node (~6 MB Go)<br/>公有上下文引擎 · 增量游标 · WriteLease"]
        DB[("SQLite + FTS5<br/>工作记忆与历史索引")]
        MCP["本地虚拟记忆 &amp; Skill MCP<br/>零额外大模型费用"]
        Node --- DB
        Node --- MCP
    end

    subgraph Engines["🤖 本机三端 AI 终端（可热插拔大脑）"]
        CC["Claude Code<br/>(stream-json)"]
        CX["OpenAI Codex<br/>(app-server)"]
        AG["Antigravity<br/>(ACP native)"]
    end

    UI <-->|"WSS / TLS"| WS
    WS <-->|"443 主动外连"| Node
    Node <--> CC
    Node <--> CX
    Node <--> AG
```

---

## ⚡ 30 秒快速开始

### 方式一：官方托管中继（最快体验）

访问 **[musedesk.cc](https://musedesk.cc)** 登录并复制 8 位配对码，在你的 Mac / Linux 开发机运行一行命令即可上线：

```bash
curl -fsSL https://musedesk.cc/install.sh | sh -s -- --pair YOUR_PAIR_CODE
```

### 方式二：Docker 3 分钟私有自建

在自己的服务器上运行完整开源栈（`relay` + `web` + Caddy 自动 HTTPS）：

```bash
git clone https://github.com/Clycheng/MuseDesk.git
cd MuseDesk/deploy
cp .env.example .env
# 在 .env 中配置 MUSEDESK_DOMAIN 与 MUSEDESK_ACCESS_TOKEN
docker compose up -d
```

### 方式三：下载预编译静态二进制

直接从 **[GitHub Releases](https://github.com/Clycheng/MuseDesk/releases/latest)** 下载带 SHA256 校验的各平台二进制（`darwin/arm64`、`darwin/amd64`、`linux/amd64`、`linux/arm64`）。

---

## 🔍 展开查看更多技术细节

<details>
<summary><strong>🧠 防失忆工作记忆与核心工程亮点</strong></summary>

<br />

1. **公有上下文账本 &amp; 分引擎增量游标**：对话归属 MuseDesk 而非绑定单一终端；切走再切回只补发漏掉的轮次，既不断层也不重复塞历史。
2. **Anti-Amnesia 工作记忆与白盒 UI（`v0.5.7+`）**：顶部 `ContextHealthPill` 实时可视化上下文健康度，`MemoryDrawer` 支持人工审阅和编辑工作记忆，安全交接点确保引擎切换不丢失关键决策。
3. **零额外模型费的跨端历史记忆**：`musedesk-node` 纯只读汇总三端历史到 SQLite + FTS5，并自动挂载本地 MCP 服务，按需精读最相关的 1～3 条历史会话。
4. **实时干活日志 &amp; 双向图片收发**：实时流式展示工具执行步骤，支持 `Cmd+V` 贴图派活，也支持按需零云存储浏览本机图片。
5. **全站 4 语言国际化**：内置 **English / 简体中文 / 日本語 / 한국어**。

</details>

<details>
<summary><strong>🧱 技术栈与仓库结构</strong></summary>

<br />

| 层级 | 技术栈 |
| --- | --- |
| **跨端核心 (`packages/core/`)** | Pure TypeScript · 统一协议类型 · 跨端 WSS 客户端 · 额度引擎 · 可插拔 `AuthAdapter` / `BillingAdapter` |
| **Web 工作台 &amp; PWA (`web/`)** | React 19 · TypeScript (Strict) · Vite 6 · Tailwind CSS v4 · Framer Motion · React Router v7 · Zustand · 4 语言 i18n |
| **开源手机 App (`mobile/`)** | Expo SDK 52 · React Native · TypeScript · Zustand · `expo-secure-store` · `expo-notifications` · 触觉反馈 |
| **自建中继 (`relay/`)** | Go 1.26 · Gin · Gorilla WebSocket（16 MiB 帧）· 纯 Go SQLite · 单用户 Token 鉴权 |
| **主机守护进程 (`node/`)** | Go 1.26 · Cobra CLI · 纯 Go SQLite + FTS5 · 防失忆记忆引擎 · 本地 MCP · 三端原生驱动与编排器 |

```text
MuseDesk/
├── assets/              # 深浅双色 SVG Banner、演示视频封面与高清预览图
├── protocol/            # 唯一协议真相源 JSON Schema
├── packages/core/       # 跨端共享 TypeScript 协议、WS 客户端、额度引擎与插件接口
├── web/                 # React 19 + Tailwind v4 Web 工作台、官方网站与移动 PWA
├── mobile/              # 开源 Expo React Native iOS / Android 客户端
├── relay/               # 纯净自建 Go + Gin 单用户 WSS 中继（零账号与计费表）
├── node/                # Go + Cobra + SQLite 主机守护进程（记忆引擎、本地 MCP、三端驱动与编排器）
└── deploy/              # 多阶段 Dockerfile + Docker Compose + Caddy 3 分钟自建模板
```

</details>

<details>
<summary><strong>🛡️ 安全、隐私与 Open-Core 边界</strong></summary>

<br />

- **代码、记忆与凭证 100% 留在本机**：代码库、Git 状态、本地 SQLite 记忆索引与 CLI OAuth/API Key 严格保留在你的电脑上。
- **仅 443 主动外连**：`musedesk-node` 通过 TLS 主动外连中继，无需开放防火墙端口或公网 IP。
- **严格 WebSocket Origin 校验**：防范跨站 WebSocket 劫持（CSWSH）。
- **纯净 Open-Core 边界**：本开源仓包含完整可用的私有自建栈，无多租户计费或遥测锁定；端到端应用层加密（E2EE）正在路线图中。

</details>

---

## 🧩 生态联动

- **全局技能生态（`~/.agents/skills`）**：支持一键安装开源 `SKILL.md` 仓库（如 `coreyhaines31/marketingskills`、`content-designer/ux-writing-skill`），也可配合 **[CNskill](https://cnskill.org)** 将书籍与文档蒸馏为中文技能，一次安装三端自动同步。
- **7×24 云端真机底座**：如果家里没有常开 Mac mini 或需要稳定的海外网络，可将 `musedesk-node` 部署在 Linux VPS 或 **[KeepBuild](https://keepbuild.net)** 独享云端 Mac mini 上，随时用手机指挥全天候在线的 AI 团队。

---

## ⭐ Star 趋势

<div align="center">
  <a href="https://star-history.com/#Clycheng/MuseDesk&Date">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Clycheng/MuseDesk&type=Date&theme=dark" />
      <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=Clycheng/MuseDesk&type=Date" />
      <img alt="MuseDesk Star History Chart" src="https://api.star-history.com/svg?repos=Clycheng/MuseDesk&type=Date" width="100%" />
    </picture>
  </a>
</div>

---

## 📄 开源许可与商业授权

MuseDesk 采用 **[PolyForm Noncommercial 1.0.0](./LICENSE)** 与 **[商业授权](./COMMERCIAL.md)** 双重许可模式：

- **个人及非商业自建**：可在 `PolyForm-Noncommercial-1.0.0` 下免费使用、修改和私有部署（需保留 [NOTICE](./NOTICE)）。
- **商业用途 / 企业内部部署 / 托管 SaaS / 白标合作**：需获取商业授权，详见 [COMMERCIAL.md](./COMMERCIAL.md)、访问 **[musedesk.cc](https://musedesk.cc)** 或联系 **[support@musedesk.cc](mailto:support@musedesk.cc)**。
- **贡献代码**：欢迎提交 PR，贡献受 [CONTRIBUTING.md](./CONTRIBUTING.md) 中的 CLA 协议约束。

<div align="center">
  <br />
  <strong>如果 MuseDesk 帮你告别了换 AI 失忆，欢迎在 GitHub 点一颗 ⭐！</strong>
</div>
