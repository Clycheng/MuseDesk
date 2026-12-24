<p align="left">
  <img src="assets/logo-wordmark.svg" alt="MuseDesk" width="440" />
</p>

<p align="left">
  <a href="https://musedesk.cc"><strong>🌐 Official Website (musedesk.cc)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/app"><strong>🚀 Launch Workbench</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/demo"><strong>✨ Interactive Demo</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Clycheng/MuseDesk/actions/workflows/ci.yml"><img src="https://github.com/Clycheng/MuseDesk/actions/workflows/ci.yml/badge.svg" alt="CI" align="absmiddle" /></a>
  &nbsp;·&nbsp;
  <a href="./COMMERCIAL.md"><strong>📄 Commercial License</strong></a>
</p>

<p align="left">
  <strong>English</strong> &nbsp;|&nbsp; <a href="./README.zh-CN.md">简体中文</a>
</p>

# MuseDesk

**Open-source Global AI Session Engine & Remote Vibecoding Workbench** — unite your local **Claude Code**, **OpenAI Codex**, and **Antigravity** agents inside one Apple-style web, PWA, and mobile workspace at **[musedesk.cc](https://musedesk.cc)**.

<p align="center">
  <img src="assets/preview-hero.png" alt="MuseDesk Unified Workbench Hero" width="100%" />
</p>

<p align="center">
  <img src="assets/preview-painpoints.png" alt="Before vs After MuseDesk Interactive Showcase" width="49%" />
  &nbsp;
  <img src="assets/preview-demo.png" alt="MuseDesk Live Multi-Agent Group Chat & Remote Approval" width="49%" />
</p>

## Why MuseDesk?

- **Independent Global Session Engine (Zero Context Silos)**: Switch between Claude Code, Codex, and Antigravity mid-conversation in the same DM or group chat. MuseDesk maintains a unified local ledger with **per-engine sync watermarks** — switching away and back injects *only* the missed delta turns.
- **Zero-Extra-LLM-Cost On-Demand Cross-Engine Memory (Local MCP)**: `musedesk-node` non-destructively indexes all existing local Claude Code, Codex, and Antigravity sessions into local SQLite + FTS5, and automatically attaches a local **Memory & Skill MCP server** (`musedesk-node mcp-memory`) to all three engines. The active engine uses its own reasoning to search & read *only* the 1–3 relevant historical sessions on demand — zero extra API cost, zero token bloat, 100% local privacy.
- **Smart Global Skill Hub (Install Once, Auto-Invoked)**: Install a skill once in `~/.agents/skills` — MuseDesk mirrors it across Claude Code, Codex (preserving `.system`), and Antigravity, injects a lightweight global skill catalog, and lets agents autonomously load matching `SKILL.md` instructions via MCP without manual slash commands.
- **Clean Workspaces & Zero Worktree Sprawl**: Automatically filters out synthetic scratch folders (`Claude scratch-workspaces`, `Codex` date folders), supports optional project binding (`~/.musedesk/general` for non-coding work), and shares one workspace directory per thread protected by a write lease — ending 98+ orphaned worktrees.
- **Screenshot Paste (`Cmd+V`), Desktop PWA & Open-Source Mobile App**: Paste screenshots directly into any engine, install `web/` as a standalone mobile PWA, or run the native **Expo React Native** client in `mobile/` sharing `@musedesk/core`.
- **Clean Open-Core Boundary**: This repository ships the complete open-source self-hosted stack (`node/`, `relay/`, `packages/core/`, `web/`, `mobile/`) with **no multi-tenant user accounts and no billing/payment code**. Commercial cloud hosting is available at **[https://musedesk.cc](https://musedesk.cc)**.

## Try Hosted Cloud or Self-Host

- **Fastest way (Official Cloud)**: Visit **[https://musedesk.cc](https://musedesk.cc)**, sign in, copy your 8-character pairing code, and run one command on your Mac/Linux dev machine:
  ```bash
  curl -fsSL https://musedesk.cc/install.sh | sh -s -- --pair YOUR_PAIR_CODE
  ```
- **Self-Host with Docker (3 minutes)**:
  ```bash
  git clone https://github.com/Clycheng/MuseDesk.git
  cd MuseDesk/deploy
  cp .env.example .env
  # Set MUSEDESK_DOMAIN and MUSEDESK_ACCESS_TOKEN in .env
  docker compose up -d
  ```

## Tech Stack

| Layer | Stack |
| --- | --- |
| **Shared Core (`packages/core/`)** | Pure TypeScript · Protocol Types · Cross-Platform WS Relay Client · Quota Math · Pluggable `AuthAdapter` & `BillingAdapter` Slots |
| **Web Console & PWA (`web/`)** | React 19 · TypeScript (Strict) · Vite 6 · Tailwind CSS v4 · Framer Motion · React Router v7 · Zustand · PWA Manifest & Service Worker |
| **Mobile App (`mobile/`)** | Expo SDK 52 · React Native · TypeScript · Zustand · `react-native-svg` · `expo-secure-store` · `expo-notifications` · Haptics |
| **Self-Hosted Relay (`relay/`)** | Go 1.26 · Gin · Gorilla WebSocket (16 MiB frames) · Pure-Go SQLite · Single-User `MUSEDESK_ACCESS_TOKEN` Auth |
| **Host Daemon (`node/`)** | Go 1.26 · Cobra CLI · Pure-Go SQLite + FTS5 · Built-in Local MCP Server (`mcp-memory`) · 3-Engine Harvester · Official ACP / `codex app-server` / Claude `stream-json` Drivers |

## Repository Layout

```text
musedesk/
├── assets/              # Official SVG logo, wordmark, and brand kit
├── protocol/            # Single-source-of-truth JSON Schema
├── packages/core/       # Shared TypeScript protocol, WS client, quota engine & Open-Core plugin contracts
├── web/                 # React 19 + Tailwind v4 Web Console, Official Landing & Mobile PWA
├── mobile/              # Open-source Expo React Native iOS & Android companion app
├── relay/               # Pure self-hosted Go + Gin single-user WSS relay (zero user/billing tables)
├── node/                # Go + Cobra + SQLite host daemon (harvester, local MCP, drivers, orchestrator, skill hub)
└── deploy/              # 4-stage Dockerfile + Docker Compose + Caddy for 3-minute self-hosting
```

## License / 开源与商业许可

MuseDesk is dual-licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** and a **[Commercial License](./COMMERCIAL.md)**.

- **Personal & Noncommercial Use**: Free to use, modify, and self-host under `PolyForm-Noncommercial-1.0.0` (must retain [NOTICE](./NOTICE)).
- **Commercial / Company Internal Use / SaaS / White-Labeling**: Requires a commercial license — see [COMMERCIAL.md](./COMMERCIAL.md) or visit **[https://musedesk.cc](https://musedesk.cc)**.
- **Contributing**: Pull requests are subject to the CLA in [CONTRIBUTING.md](./CONTRIBUTING.md).
