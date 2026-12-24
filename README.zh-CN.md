<div align="center">

<a href="https://musedesk.cc">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg" />
    <img alt="MuseDesk — 开源全局 AI 会话引擎与远程 Vibecoding 工作台" src="assets/hero-banner-light.svg" width="100%" />
  </picture>
</a>

<br />
<br />

**多端合一，思考不断线**<br />
打通你本机的 **Claude Code**、**OpenAI Codex**、**Antigravity** 及更多 AI 终端——共享会话与记忆，代码与密钥永不出机，随时随地远程协同。

<p>
  <a href="https://musedesk.cc"><strong>🌐 官方网站</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/app"><strong>🚀 进入工作台</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/demo"><strong>✨ 在线演示</strong></a>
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

## ✨ 界面一览

<p align="center">
  <a href="https://musedesk.cc">
    <img src="assets/preview-hero.png" alt="MuseDesk 统一工作台" width="100%" />
  </a>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <a href="https://musedesk.cc/#pain-points">
        <img src="assets/preview-painpoints.png" alt="MuseDesk 使用前后痛点对比动画" width="100%" />
      </a>
      <br />
      <strong>使用前后对比 — 交互式痛点演示</strong>
      <br />
      <sub>直观对比三端上下文孤岛、跨端记忆检索与离开电脑后的远程协同体验。</sub>
    </td>
    <td width="50%" align="center">
      <a href="https://musedesk.cc/demo">
        <img src="assets/preview-demo.png" alt="多 Agent 群聊与远程审批" width="100%" />
      </a>
      <br />
      <strong>多 Agent 群聊协作 &amp; 手机端远程审批</strong>
      <br />
      <sub>在同一个群里 <code>@</code> Claude、Codex、Antigravity 分工干活，实时查看执行日志并远程授权。</sub>
    </td>
  </tr>
</table>

---

## 🎯 解决哪些真实痛点？（使用前 vs. 使用后）

| 真实痛点（按痛感排序） | ❌ 使用 MuseDesk 之前 | ✅ 使用 MuseDesk 之后 |
| --- | --- | --- |
| **1. 换个 AI，又得从头讲？** | 切换引擎就得反复复制粘贴代码背景和报错日志 | **共享会话 + 增量游标** — 单聊热切任意引擎，切走再切回只补发漏掉的增量轮次 |
| **2. 写到一半，额度用完了？** | 突然撞上限流墙，开发节奏被迫中断干等冷却 | **实时余量看板 + 一键切换接力** — 各引擎剩余额度一目了然，直接换有余量的 AI 无缝接着干 |
| **3. 离开电脑，工作就停了？** | 出门后任务卡在授权确认，手机连 SSH / 远程桌面极其难用 | **443 主动外连 + 手机 PWA/App** — 实时干活日志、本机图片零存储直读、一键审批与随时中断 |
| **4. 昨天聊的内容去哪了？** | 在多个终端与不同目录里反复翻找历史记录 | **零额外模型费本地 MCP** — SQLite + FTS5 自动索引全端历史，按需精读最相关 1～3 条 |
| **5. 一个技能，每个终端都要重装？** | 各家 CLI 各自维护一套 `SKILL.md` 配置目录 | **全局 Skill 中心（`~/.agents/skills`）** — 安装一次，全部引擎自动同步与智能按需调用 |
| **6. 项目目录越来越乱？** | 跑出 98+ 失控 Worktree 和满屏临时草稿目录 | **同会话共享目录 + WriteLease** — 过滤伪工作区，写入租约防并发覆盖，干净无冗余 |

---

## 🧭 架构一览

你的源代码、API Key 与 CLI 登录态**永远不出本机**。`musedesk-node` 是仅约 6 MB 的纯 Go 静态守护进程，通过 `:443` 端口主动外连 WSS 中继，无需公网 IP，无需端口映射。

```mermaid
flowchart LR
    subgraph Clients["📱 多端客户端（Web · PWA · Expo 手机 App）"]
        UI["React 19 / Expo 工作台<br/>English · 简体中文 · 日本語 · 한국어"]
    end

    subgraph Relay["☁️ 无状态 WSS 中继（:443 TLS）"]
        WS["musedesk-relay<br/>严格 Origin 校验 WebSocket"]
    end

    subgraph Host["💻 你的 Mac / Linux 开发机（数据 100% 本地）"]
        Node["musedesk-node (~6 MB Go)<br/>统一会话账本 · 增量游标 · WriteLease"]
        DB[("SQLite + FTS5<br/>历史会话与文档索引")]
        MCP["本地 Memory & Skill MCP<br/>零额外大模型费用"]
        Node --- DB
        Node --- MCP
    end

    subgraph Engines["🤖 本机三端 AI 终端"]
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

## 🛡️ 零数据留存 · 隐私与安全承诺

**MuseDesk 云端绝不存储你的任何源代码、聊天记录、图片附件或 AI 密钥。**

| 数据类型 | 云端是否存储？ | 真实存放位置 |
| --- | --- | --- |
| **源代码、Git 仓库与 Diff** | **❌ 绝不存储** | 100% 留在你自己的 Mac / Linux 硬盘 |
| **聊天记录与历史 FTS5 索引** | **❌ 绝不落盘** | 100% 本地存于 `~/.musedesk/data/node.db` |
| **截图附件与项目共享文档** | **❌ 绝不存储** | 100% 本地存于 `~/.musedesk/data/attachments` |
| **Claude / Codex / Antigravity 密钥与登录态** | **❌ 绝不触碰** | 永远留在你本机终端，MuseDesk 从不索要大模型 Key |
| **中继转发消息帧** | **❌ 零正文留存** | 无状态 `:443` TLS 加密透传，严格 CSWSH 来源校验 |

- **本机图片零存储实时直读**：无论是聊天中 AI 提到的本机图片路径，还是在顶部「本机图片」Finder 抽屉翻看桌面/下载/项目目录，`musedesk-node` 仅在点开时从硬盘加密直传到浏览器内存，关掉即释放（云端与本地均 0 复制）。
- **零入站端口**：`musedesk-node` 仅通过 `:443` 主动外连，无需公网 IP 或路由器映射，企业/家庭内网直通。
- **代码开源可审计**：`node/` 与 `relay/` 全量开源透明，也可 3 分钟 Docker 私有自建，彻底掌控全部链路。

---

## ⚡ 30 秒快速开始

### 方式一：官方托管云（最快体验）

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
<summary><strong>🏗️ 核心工程亮点</strong></summary>

<br />

1. **独立全局会话账本 & 分引擎增量游标**：对话归属 MuseDesk 而非绑定单一终端；切走再切回只补发漏掉的轮次，既不断层也不重复塞历史。
2. **零额外模型费的跨端历史记忆**：`musedesk-node` 纯只读汇总三端历史到 SQLite + FTS5，并自动挂载 `musedesk-node mcp-memory`，由当前引擎按需精读最相关的 1～3 条历史会话。
3. **实时干活日志 & 双向图片收发**：实时流式展示工具执行步骤与思考流，支持 `Cmd+V` 贴图派活，也支持 AI 生成的图表/截图直接回传聊天窗并持久化。
4. **全站 4 语言国际化**：官网与工作台内置 **English / 简体中文 / 日本語 / 한국어**，首次访问自动匹配浏览器语言，顶部一键切换。

</details>

<details>
<summary><strong>🧱 技术栈与仓库结构</strong></summary>

<br />

| 层级 | 技术栈 |
| --- | --- |
| **跨端核心 (`packages/core/`)** | Pure TypeScript · 统一协议类型 · 跨端 WSS 客户端 · 额度引擎 · 可插拔 `AuthAdapter` / `BillingAdapter` |
| **Web 工作台 & PWA (`web/`)** | React 19 · TypeScript (Strict) · Vite 6 · Tailwind CSS v4 · Framer Motion · React Router v7 · Zustand · 4 语言 i18n |
| **开源手机 App (`mobile/`)** | Expo SDK 52 · React Native · TypeScript · Zustand · `expo-secure-store` · `expo-notifications` · 触觉反馈 |
| **自建中继 (`relay/`)** | Go 1.26 · Gin · Gorilla WebSocket（16 MiB 帧）· 纯 Go SQLite · 单用户 Token 鉴权 |
| **主机守护进程 (`node/`)** | Go 1.26 · Cobra CLI · 纯 Go SQLite + FTS5 · 内置本地 MCP · 三端历史汇总 · 官方 ACP / `codex app-server` / Claude `stream-json` 驱动 |

```text
MuseDesk/
├── assets/              # 深浅双色动态 SVG Banner、品牌 Logo 与高清预览图
├── protocol/            # 唯一协议真相源 JSON Schema
├── packages/core/       # 跨端共享 TypeScript 协议、WS 客户端、额度引擎与插件接口
├── web/                 # React 19 + Tailwind v4 Web 工作台、官方网站与移动 PWA
├── mobile/              # 开源 Expo React Native iOS / Android 客户端
├── relay/               # 纯净自建 Go + Gin 单用户 WSS 中继（零账号与计费表）
├── node/                # Go + Cobra + SQLite 主机守护进程（汇总器、本地 MCP、三端驱动与编排器）
└── deploy/              # 多阶段 Dockerfile + Docker Compose + Caddy 3 分钟自建模板
```

</details>

<details>
<summary><strong>🛡️ 安全、隐私与 Open-Core 边界</strong></summary>

<br />

- **代码与凭证 100% 留在本机**：代码仓库、Git 状态、本地 SQLite 索引以及各 CLI 的登录凭证均只保存在你的开发机上。
- **仅 `:443` 主动外连**：`musedesk-node` 走标准 TLS（`wss://`）外连，无需在路由器或防火墙暴露入站端口。
- **严格 WebSocket 来源校验**：基于 `url.Parse` 的精确 Host/Origin 校验，防止跨站 WebSocket 劫持（CSWSH）。
- **清晰 Open-Core 边界**：开源仓库包含完整可运行的自建栈，无商业账号与计费锁定；浏览器到主机的应用层端到端加密（E2EE）已列入路线图。

</details>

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

## 📄 许可协议与商业授权

MuseDesk 采用 **[PolyForm Noncommercial License 1.0.0](./LICENSE)** 与 **[商业双许可](./COMMERCIAL.md)**：

- **个人学习与非商业自建**：完全免费使用、修改和自建（需保留 [NOTICE](./NOTICE)）。
- **企业内部使用、商业托管 / SaaS / 去 Logo 白标**：需获取商业授权，详见 [COMMERCIAL.md](./COMMERCIAL.md) 或访问 **[musedesk.cc](https://musedesk.cc)**。
- **参与贡献**：欢迎提交 PR，贡献前请查阅 [CONTRIBUTING.md](./CONTRIBUTING.md)。

<div align="center">
  <br />
  <strong>如果 MuseDesk 帮你省去了反复切窗口和丢上下文的烦恼，欢迎点一颗 ⭐ 支持！</strong>
</div>
