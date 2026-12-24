<div align="center">

<a href="https://musedesk.cc">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg" />
    <img alt="MuseDesk — Global AI Session Engine & Remote Vibecoding Workbench" src="assets/hero-banner-light.svg" width="100%" />
  </picture>
</a>

<br />
<br />

**Every AI Terminal, One Unbroken Flow**<br />
Unite your local **Claude Code**, **OpenAI Codex**, **Antigravity**, and future AI agents — with shared sessions, zero-cloud-storage privacy, and seamless remote control.

<p>
  <a href="https://musedesk.cc"><strong>🌐 Website</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/app"><strong>🚀 Launch Workbench</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/demo"><strong>✨ Interactive Demo</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Clycheng/MuseDesk/releases"><strong>📦 Releases</strong></a>
  &nbsp;·&nbsp;
  <a href="./COMMERCIAL.md"><strong>📄 Commercial License</strong></a>
</p>

<p>
  <strong>English</strong> &nbsp;|&nbsp; <a href="./README.zh-CN.md">简体中文</a>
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

## ✨ Visual Tour

<p align="center">
  <a href="https://musedesk.cc">
    <img src="assets/preview-hero.png" alt="MuseDesk Unified Workbench" width="100%" />
  </a>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <a href="https://musedesk.cc/#pain-points">
        <img src="assets/preview-painpoints.png" alt="Before vs After MuseDesk Interactive Showcase" width="100%" />
      </a>
      <br />
      <strong>Before vs. After — Interactive Workflow Contrast</strong>
      <br />
      <sub>See how unified sessions, local MCP memory, and remote control eliminate context switching.</sub>
    </td>
    <td width="50%" align="center">
      <a href="https://musedesk.cc/demo">
        <img src="assets/preview-demo.png" alt="Multi-Agent Group Chat & Remote Approval" width="100%" />
      </a>
      <br />
      <strong>Live Multi-Agent Group Chat &amp; Remote Approval</strong>
      <br />
      <sub><code>@mention</code> Claude, Codex, and Antigravity in one thread with live work logs and phone approvals.</sub>
    </td>
  </tr>
</table>

---

## 🎯 Why MuseDesk? (Before vs. After)

| Developer Pain Point | ❌ Before MuseDesk | ✅ With MuseDesk |
| --- | --- | --- |
| **1. Switching AI Engines** | Re-explaining the entire repo & bug every time you switch AIs | **Shared Session + Delta Sync** — hot-swap mid-thread; watermarks inject *only* missed delta turns |
| **2. Hit a Rate Limit Mid-Task** | Work stops cold when one CLI hits quota mid-implementation | **Live Quota Monitor + 1-Click Handoff** — see remaining capacity across engines and switch seamlessly |
| **3. Stepping Away From Desk** | Long tasks stall on a prompt; SSH / remote desktop is painful on mobile | **Outbound `:443` Relay + Mobile PWA/App** — live work logs, zero-storage local image viewer, approvals & stop button |
| **4. Finding Yesterday's Chat** | Digging through separate CLI histories & scattered markdown files | **Zero-Extra-LLM-Cost Local MCP** — SQLite + FTS5 indexes all local tools for on-demand recall |
| **5. Managing Agent Skills** | Installing & updating `SKILL.md` separately in every CLI config folder | **Global Skill Hub (`~/.agents/skills`)** — install once, mirrored & auto-invoked across every engine |
| **6. Worktree & Folder Chaos** | 98+ orphaned git worktrees and polluted scratch directories | **Shared Project Workspace + WriteLease** — clean project list, zero concurrent file collisions |

---

## 🧭 Architecture at a Glance

Your source code, API keys, and CLI sessions **never leave your dev machine**. `musedesk-node` is a single ~6 MB static Go binary that connects outbound over `:443` WSS — zero open inbound ports, zero port forwarding.

```mermaid
flowchart LR
    subgraph Clients["📱 Anywhere Clients (Web · PWA · Expo Mobile)"]
        UI["React 19 / Expo UI<br/>EN · 中文 · 日本語 · 한국어"]
    end

    subgraph Relay["☁️ Stateless WSS Relay (:443 TLS)"]
        WS["musedesk-relay<br/>Origin-Checked WebSocket"]
    end

    subgraph Host["💻 Your Mac / Linux Dev Machine (100% Local Data)"]
        Node["musedesk-node (~6 MB Go)<br/>Unified Ledger · Delta Sync · WriteLease"]
        DB[("SQLite + FTS5<br/>History & Docs")]
        MCP["Local Memory & Skill MCP<br/>$0 Extra LLM Cost"]
        Node --- DB
        Node --- MCP
    end

    subgraph Engines["🤖 Local AI Terminals"]
        CC["Claude Code<br/>(stream-json)"]
        CX["OpenAI Codex<br/>(app-server)"]
        AG["Antigravity<br/>(ACP native)"]
    end

    UI <-->|"WSS / TLS"| WS
    WS <-->|"Outbound :443"| Node
    Node <--> CC
    Node <--> CX
    Node <--> AG
```

---

## 🛡️ Zero-Data-Retention Privacy & Security

**MuseDesk never stores your code, chats, attachments, or AI API keys in the cloud.**

| Data Category | Stored on Cloud? | Where It Actually Lives |
| --- | --- | --- |
| **Source code, Git repos & diffs** | **❌ Never** | 100% on your own Mac/Linux disk |
| **Chat history & FTS5 search index** | **❌ Never** | 100% local in `~/.musedesk/data/node.db` |
| **Screenshots, images & shared docs** | **❌ Never** | 100% local in `~/.musedesk/data/attachments` |
| **Claude / Codex / Antigravity keys & logins** | **❌ Never** | Stay strictly inside your local CLI terminals |
| **Relay network frames** | **❌ Zero payload retention** | Stateless TLS 1.3 (`wss://:443`) pass-through, strict CSWSH origin checks |

- **Zero-Storage On-Demand Local Image Viewer**: Click any local image path in chat or browse Desktop, Downloads, and project folders in the Finder-style drawer — `musedesk-node` streams original images straight from disk over TLS into browser memory and frees them on close (`0` cloud copies).
- **Zero Inbound Firewall Ports**: `musedesk-node` dials outbound over `:443` only — works behind office or home NAT without public IPs.
- **100% Auditable Open Source**: Inspect every line of `node/` and `relay/`, or self-host the entire stack in 3 minutes with zero external dependencies.

---

## ⚡ 30-Second Quick Start

### Option A — Official Managed Cloud (Fastest)

Sign in at **[musedesk.cc](https://musedesk.cc)**, copy your 8-character pairing code, and run one command on your Mac or Linux dev machine:

```bash
curl -fsSL https://musedesk.cc/install.sh | sh -s -- --pair YOUR_PAIR_CODE
```

### Option B — Self-Host with Docker (3 Minutes)

Run the complete open-source stack (`relay` + `web` + automatic HTTPS via Caddy) on your own server:

```bash
git clone https://github.com/Clycheng/MuseDesk.git
cd MuseDesk/deploy
cp .env.example .env
# Edit .env to set MUSEDESK_DOMAIN and MUSEDESK_ACCESS_TOKEN
docker compose up -d
```

### Option C — Prebuilt Static Binaries

Download signed-checksum release binaries (`darwin/arm64`, `darwin/amd64`, `linux/amd64`, `linux/arm64`) directly from **[GitHub Releases](https://github.com/Clycheng/MuseDesk/releases/latest)**.

---

## 🔍 Deep Dive

<details>
<summary><strong>🏗️ Core Engineering Highlights</strong></summary>

<br />

1. **Global Session Ledger & Delta Watermarks** — MuseDesk owns the conversation timeline instead of locking threads to a single CLI. Each engine tracks a `synced_seq` watermark so switching `Claude → Codex → Claude` injects *only* the delta turns missed while away.
2. **Zero-Extra-LLM-Cost Cross-Engine Memory** — `musedesk-node` non-destructively harvests existing local Claude Code, Codex, and Antigravity sessions into local SQLite + FTS5 and registers a local MCP server (`musedesk-node mcp-memory`). The active agent searches and reads *only* the 1–3 relevant sessions on demand — zero extra API calls and zero context bloat.
3. **Live Agent Work Logs & Bidirectional Images** — Stream live reasoning/tool steps into a compact collapsible timeline, paste screenshots (`Cmd+V`) directly to any engine, and receive AI-generated diagrams/screenshots inline with refresh persistence.
4. **Remote Turn Control** — Interrupt runaway generations mid-turn, approve tool permissions from mobile, edit agent/group profiles inline, and switch between **English, 简体中文, 日本語, and 한국어** globally.

</details>

<details>
<summary><strong>🧱 Tech Stack &amp; Repository Layout</strong></summary>

<br />

| Layer | Technologies |
| --- | --- |
| **Shared Core (`packages/core/`)** | Pure TypeScript · Protocol Types · Cross-Platform WS Client · Quota Engine · Pluggable `AuthAdapter` & `BillingAdapter` |
| **Web Console & PWA (`web/`)** | React 19 · TypeScript (Strict) · Vite 6 · Tailwind CSS v4 · Framer Motion · React Router v7 · Zustand · 4-Language i18n |
| **Mobile App (`mobile/`)** | Expo SDK 52 · React Native · TypeScript · Zustand · `expo-secure-store` · `expo-notifications` · Haptics |
| **Self-Hosted Relay (`relay/`)** | Go 1.26 · Gin · Gorilla WebSocket (16 MiB frames) · Pure-Go SQLite · Single-User Token Auth |
| **Host Daemon (`node/`)** | Go 1.26 · Cobra CLI · Pure-Go SQLite + FTS5 · Built-in Local MCP · 3-Engine Harvester · Official ACP / `codex app-server` / Claude `stream-json` Drivers |

```text
MuseDesk/
├── assets/              # Dark/light animated SVG banners, logo kit & HD previews
├── protocol/            # Single-source-of-truth JSON Schema
├── packages/core/       # Shared TypeScript protocol, WS client, quota engine & plugin slots
├── web/                 # React 19 + Tailwind v4 Web Console, Official Landing & Mobile PWA
├── mobile/              # Open-source Expo React Native iOS & Android companion app
├── relay/               # Pure self-hosted Go + Gin single-user WSS relay (zero billing/user tables)
├── node/                # Go + Cobra + SQLite host daemon (harvester, local MCP, drivers, orchestrator)
└── deploy/              # Multi-stage Dockerfile + Docker Compose + Caddy for 3-minute self-hosting
```

</details>

<details>
<summary><strong>🛡️ Security, Privacy &amp; Open-Core Boundary</strong></summary>

<br />

- **100% Local Code & Credentials**: Repositories, git state, local SQLite indexes, and CLI OAuth/API keys stay strictly on your own machine.
- **Outbound-Only `:443` Transport**: `musedesk-node` dials out over TLS (`wss://`) — no inbound firewall holes, no public IP required.
- **Hardened WebSocket Origin Checks**: Strict `url.Parse` host/origin validation prevents Cross-Site WebSocket Hijacking (CSWSH).
- **Clean Open-Core Architecture**: This repository contains the complete, functional self-hosted stack with zero multi-tenant billing or telemetry lock-in. Optional browser-to-host application-layer E2EE is on the roadmap.

</details>

---

## ⭐ Star History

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

## 📄 License & Commercial Use

MuseDesk is dual-licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** and a **[Commercial License](./COMMERCIAL.md)**.

- **Personal & Noncommercial Self-Hosting**: Free to use, modify, and self-host under `PolyForm-Noncommercial-1.0.0` (must retain [NOTICE](./NOTICE)).
- **Commercial / Company Internal Use / Hosted SaaS / White-Labeling**: Requires a commercial license — see [COMMERCIAL.md](./COMMERCIAL.md) or visit **[musedesk.cc](https://musedesk.cc)**.
- **Contributing**: Pull requests are welcome and subject to the CLA in [CONTRIBUTING.md](./CONTRIBUTING.md).

<div align="center">
  <br />
  <strong>If MuseDesk saves you context switching, consider giving it a ⭐ on GitHub!</strong>
</div>
