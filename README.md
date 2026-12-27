<div align="center">

<a href="https://musedesk.cc">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-banner-light.svg" />
    <img alt="MuseDesk — End AI Agent Amnesia · Open-Source Shared Context Engine" src="assets/hero-banner-light.svg" width="100%" />
  </picture>
</a>

<br />
<br />

<h3>End AI Agent Amnesia — One Shared Context for Claude Code, Codex &amp; Antigravity.</h3>

<p>
  <strong>Open-source, local-first Shared Context Engine &amp; remote workbench.</strong><br />
  Hot-swap AI coding CLIs mid-thread when you hit a rate limit, share cross-engine memory at <strong>$0 extra API cost</strong>, and steer your home machine from any browser or phone.
</p>

<p>
  <a href="https://musedesk.cc"><strong>🌐 Website</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/demo"><strong>✨ Interactive Demo (No Login)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/app"><strong>🚀 Launch Workbench</strong></a>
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

## 🎬 76-Second Product Demo

<p align="center">
  <a href="https://www.youtube.com/watch?v=6AN70Ioj3js" title="Watch the 76s MuseDesk Shared Context Engine Demo on YouTube">
    <img src="assets/demo-video-poster.png" alt="Watch MuseDesk 76-Second Shared Context Demo" width="92%" />
  </a>
  <br />
  <sub>
    ▶ Click above to watch the 76-second English walkthrough on YouTube · Or <a href="https://musedesk.cc/demo"><strong>try the live interactive workbench in your browser →</strong></a>
  </sub>
</p>

---

## 🧠 Why MuseDesk? The Shared Context Engine

Every AI coding CLI traps conversation state inside its own silo. The moment Claude Code hits a 5-hour rate limit—or you switch to Codex for fast test runs or Antigravity for UI verification—**the next AI wakes up with complete amnesia.**

MuseDesk flips the architecture: **sessions and working memory live in one local Shared Context Engine**, and your local CLIs become **hot-swappable brains** plugged into that same unbroken timeline.

| Real Developer Pain Point | ❌ Before MuseDesk | ✅ With MuseDesk (Shared Context) |
| --- | --- | --- |
| **Switching AI Engines Mid-Task** | Re-explaining the repo, bug, and constraints every time you switch from Claude to Codex | **Hot-swap + Delta Watermarks** — per-engine `synced_seq` watermarks + safe-point handoff inject *only* missed delta turns |
| **Cross-Engine Amnesia** | Yesterday's decision in Codex is invisible to Claude; stuffing `CLAUDE.md` bloats tokens | **Anti-Amnesia Working Memory + Local MCP ($0 Extra Cost)** — SQLite FTS5 indexes all 3 CLIs locally; active agent pulls only 1–3 relevant turns on demand |
| **Hit a Rate Limit Mid-Build** | Work stops cold until the 5-hour quota window resets | **Visual Quota Monitor + Instant Relay** — see remaining capacity in the Dynamic Island and hand off mid-thread without starting over |
| **Multi-Agent Worktree Chaos** | 80+ orphaned git worktrees and merge conflicts across parallel terminal windows | **Shared Group Context + `WriteLease`** — Frontend (Claude), Backend (Codex), and QA (Antigravity) share one context & one clean repo directory |
| **Stepping Away From Desk** | Long tasks stall on a single permission prompt; SSH/TTY on a phone is painful | **Outbound `:443` Relay + Mobile Web/PWA** — live work logs, 1-tap approvals, screenshot paste, Git diffs & stop button |
| **Fragmented Agent Skills** | Copying `SKILL.md` into three hidden CLI directories on every machine | **Global Skill Hub (`~/.agents/skills`)** — install once, synced & auto-invoked across all 3 engines |

---

## ⚖️ How MuseDesk Compares

| Capability | **MuseDesk** | Official `claude remote-control` | VibeTunnel / Happy Coder | Conductor / Orca |
| --- | :---: | :---: | :---: | :---: |
| **Shared Context across Claude + Codex + Antigravity** | ✅ Live ledger + delta sync | ❌ Claude-only | ❌ Raw TTY stream | ⚠️ Separate agent chats |
| **Hot-Swap AI Mid-Thread on Rate Limits** | ✅ Same thread, zero amnesia | ❌ Stalls on Claude quota | ❌ Manual copy-paste | ❌ Separate sessions |
| **Cross-Engine Local Memory MCP ($0 Extra API Cost)** | ✅ Built-in SQLite + FTS5 + Working Memory | ❌ None | ❌ None | ❌ None |
| **Structured Mobile UI (Approvals, Diffs, Logs, Stop)** | ✅ Web, PWA & Expo Mobile | ✅ Official Claude App | ⚠️ Terminal viewport | ❌ Desktop only |
| **Zero Worktree Explosion** | ✅ Shared repo + `WriteLease` | ✅ Single session | ✅ Single terminal | ❌ Spawns many worktrees |
| **100% Local Code & Keys + Self-Hostable** | ✅ 6MB Go daemon + Docker | ⚠️ Anthropic cloud relay | ✅ Local / Tailscale | ✅ Desktop local |

---

## ✨ Visual Tour

<table>
  <tr>
    <td width="50%" align="center">
      <a href="https://musedesk.cc/#pain-points">
        <img src="assets/preview-painpoints.png" alt="Before vs After MuseDesk Shared Context Contrast" width="100%" />
      </a>
      <br />
      <strong>Before vs. After — Ending AI Agent Amnesia</strong>
      <br />
      <sub>Interactive contrast of mid-thread engine handoff, local MCP recall, and remote control.</sub>
    </td>
    <td width="50%" align="center">
      <a href="https://musedesk.cc/demo">
        <img src="assets/preview-demo.png" alt="Multi-Agent Group Chat & Remote Approval" width="100%" />
      </a>
      <br />
      <strong>Shared-Context Group Chat &amp; 1-Tap Approvals</strong>
      <br />
      <sub><code>@mention</code> Claude, Codex, and Antigravity in one thread with live quota, Git diffs, and phone approvals.</sub>
    </td>
  </tr>
</table>

---

## 🧭 Architecture at a Glance

Your source code, API keys, CLI logins, and the entire Shared Context SQLite vault **never leave your dev machine**. `musedesk-node` is a single ~6 MB static Go binary that connects outbound over `:443` WSS — zero open inbound ports, zero cloud database storage for prompts or code.

```mermaid
flowchart LR
    subgraph Clients["📱 Anywhere Clients (Web · PWA · Expo Mobile)"]
        UI["React 19 / Expo UI<br/>White-Box Memory Drawer · Context Health Pill"]
    end

    subgraph Relay["☁️ Stateless WSS Relay (:443 TLS)"]
        WS["musedesk-relay<br/>Zero Prompt Storage · Strict Origin Check"]
    end

    subgraph Host["💻 Your Mac / Linux Dev Machine (100% Local Data)"]
        Node["musedesk-node (~6 MB Go)<br/>Shared Context Engine · Delta Watermarks · WriteLease"]
        DB[("SQLite + FTS5<br/>Working Memory & History")]
        MCP["Local Virtual Memory & Skill MCP<br/>$0 Extra LLM Cost"]
        Node --- DB
        Node --- MCP
    end

    subgraph Engines["🤖 Local AI Terminals (Hot-Swappable Brains)"]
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

## ⚡ 30-Second Quick Start

### Option A — Official Managed Relay (Fastest)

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
<summary><strong>🧠 Anti-Amnesia Working Memory &amp; Core Engineering Highlights</strong></summary>

<br />

1. **Shared Context Ledger &amp; Delta Watermarks** — MuseDesk owns the conversation timeline instead of locking threads to a single CLI. Each engine tracks a `synced_seq` watermark + safe-point handoff so switching `Claude → Codex → Claude` injects *only* the delta turns missed while away.
2. **Anti-Amnesia Working Memory &amp; White-Box UI (`v0.5.7+`)** — Inspect context health live via `ContextHealthPill` and edit/audit pinned decisions in `MemoryDrawer`. Virtual memory MCP lets the active agent query exact past sessions without bloating the prompt window.
3. **Zero-Extra-LLM-Cost Cross-Engine History** — `musedesk-node` non-destructively indexes existing local Claude Code, Codex, and Antigravity sessions into SQLite + FTS5 and registers a local MCP server (`musedesk-node mcp-memory`).
4. **Live Agent Work Logs &amp; Bidirectional Images** — Stream live reasoning/tool steps into a collapsible timeline, paste screenshots (`Cmd+V`) directly to any engine, and view local project images on demand with zero cloud copies.
5. **Global Multi-Language UI** — Built-in **English, 简体中文, 日本語, and 한국어** across Web, PWA, and Demo.

</details>

<details>
<summary><strong>🧱 Tech Stack &amp; Repository Layout</strong></summary>

<br />

| Layer | Technologies |
| --- | --- |
| **Shared Core (`packages/core/`)** | Pure TypeScript · Protocol Types · Cross-Platform WS Client · Quota Engine · Pluggable `AuthAdapter` &amp; `BillingAdapter` |
| **Web Console &amp; PWA (`web/`)** | React 19 · TypeScript (Strict) · Vite 6 · Tailwind CSS v4 · Framer Motion · React Router v7 · Zustand · 4-Language i18n |
| **Mobile App (`mobile/`)** | Expo SDK 52 · React Native · TypeScript · Zustand · `expo-secure-store` · `expo-notifications` · Haptics |
| **Self-Hosted Relay (`relay/`)** | Go 1.26 · Gin · Gorilla WebSocket (16 MiB frames) · Pure-Go SQLite · Single-User Token Auth |
| **Host Daemon (`node/`)** | Go 1.26 · Cobra CLI · Pure-Go SQLite + FTS5 · Anti-Amnesia Memory Engine · Local MCP · 3-Engine Harvester · Official ACP / `codex app-server` / Claude `stream-json` Drivers |

```text
MuseDesk/
├── assets/              # Dark/light SVG banners, video poster & HD previews
├── protocol/            # Single-source-of-truth JSON Schema
├── packages/core/       # Shared TypeScript protocol, WS client, quota engine & plugin slots
├── web/                 # React 19 + Tailwind v4 Web Console, Official Landing & Mobile PWA
├── mobile/              # Open-source Expo React Native iOS & Android companion app
├── relay/               # Pure self-hosted Go + Gin single-user WSS relay (zero billing/user tables)
├── node/                # Go + Cobra + SQLite host daemon (memory engine, local MCP, drivers, orchestrator)
└── deploy/              # Multi-stage Dockerfile + Docker Compose + Caddy for 3-minute self-hosting
```

</details>

<details>
<summary><strong>🛡️ Security, Privacy &amp; Open-Core Boundary</strong></summary>

<br />

- **100% Local Code, Memory &amp; Credentials**: Repositories, git state, local SQLite working-memory indexes, and CLI OAuth/API keys stay strictly on your own machine.
- **Outbound-Only `:443` Transport**: `musedesk-node` dials out over TLS (`wss://`) — no inbound firewall holes, no public IP required.
- **Hardened WebSocket Origin Checks**: Strict `url.Parse` host/origin validation prevents Cross-Site WebSocket Hijacking (CSWSH).
- **Clean Open-Core Architecture**: This repository contains the complete, functional self-hosted stack with zero multi-tenant billing or telemetry lock-in. Optional browser-to-host application-layer E2EE is on the roadmap.

</details>

---

## 🧩 Ecosystem &amp; Integrations

- **Global Skills (`~/.agents/skills`)**: Install any open-source `SKILL.md` repo once (e.g. `coreyhaines31/marketingskills`, `content-designer/ux-writing-skill`) or distill custom Chinese domain skills with **[CNskill](https://cnskill.org)** — synced automatically across Claude Code, Codex, and Antigravity.
- **Always-On Cloud Host**: Don't have a 24/7 Mac mini at home? Run `musedesk-node` on any Linux VPS or dedicated cloud Mac mini (such as **[KeepBuild](https://keepbuild.net)**) to keep your AI dev team reachable from your phone 24/7.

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

## 📄 License &amp; Commercial Use

MuseDesk is dual-licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** and a **[Commercial License](./COMMERCIAL.md)**.

- **Personal &amp; Noncommercial Self-Hosting**: Free to use, modify, and self-host under `PolyForm-Noncommercial-1.0.0` (must retain [NOTICE](./NOTICE)).
- **Commercial / Company Internal Use / Hosted SaaS / White-Labeling**: Requires a commercial license — see [COMMERCIAL.md](./COMMERCIAL.md), visit **[musedesk.cc](https://musedesk.cc)**, or email **[support@musedesk.cc](mailto:support@musedesk.cc)**.
- **Contributing**: Pull requests are welcome and subject to the CLA in [CONTRIBUTING.md](./CONTRIBUTING.md).

<div align="center">
  <br />
  <strong>If MuseDesk ends your AI agent amnesia, consider giving it a ⭐ on GitHub!</strong>
</div>
