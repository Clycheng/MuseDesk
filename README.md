<div align="center">

<a href="https://musedesk.cc">
  <img src="assets/logo.svg" alt="MuseDesk" width="76" height="76" />
</a>

<h1>MuseDesk</h1>

<h3>One local workspace for Claude Code &amp; Codex.</h3>

<p>
  Switch mid-task when you hit a 5-hour rate limit, and keep work &amp; personal accounts in separate local databases.
</p>

<p>
  <a href="https://musedesk.cc"><strong>Website</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/demo"><strong>Live Demo (No Login)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Clycheng/MuseDesk/releases/latest"><strong>Releases &amp; Android APK</strong></a>
  &nbsp;·&nbsp;
  <a href="#quick-start"><strong>Quick Start</strong></a>
  &nbsp;·&nbsp;
  <a href="#license"><strong>License (PolyForm NC)</strong></a>
</p>

<p>
  <strong>English</strong> &nbsp;|&nbsp; <a href="./README.zh-CN.md">简体中文</a>
</p>

<p>
  <a href="https://github.com/Clycheng/MuseDesk/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Clycheng/MuseDesk/ci.yml?style=flat-square&logo=githubactions&logoColor=white&label=CI" alt="CI Status" /></a>
  <a href="https://github.com/Clycheng/MuseDesk/releases/latest"><img src="https://img.shields.io/github/v/release/Clycheng/MuseDesk?style=flat-square&color=0071e3&logo=github&label=Release" alt="Latest Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/Source--Available-PolyForm_NC_1.0-6d5ce7?style=flat-square" alt="Source-Available PolyForm NC 1.0" /></a>
  <img src="https://img.shields.io/badge/Platforms-macOS_%C2%B7_Linux_%C2%B7_Windows_%C2%B7_Android-1f2937?style=flat-square" alt="Supported Platforms" />
</p>

<p>
  <sub>Source-available (PolyForm NC 1.0) · Free for personal use (BYO accounts) · Code stays local</sub>
</p>

</div>

---

## 15-Second Walkthrough

<!--
VIDEO_PLACEHOLDER: Replace the linked poster block below with a raw GitHub user-attachments MP4 URL
(drag a 15s silent H.264 MP4 into any GitHub Issue/PR comment, copy the https://github.com/user-attachments/assets/... link,
and paste it on its own line so GitHub renders an inline auto-playable player).
Shot list (15s):
  0-5s: Claude Code hits 5h limit -> switch to Codex in the same thread without re-explaining.
  5-10s: Switch from Work workspace to Personal workspace (showing separate local SQLite DB paths).
  10-15s: Approve a pending tool call from the Android app / mobile browser.
-->

<p align="center">
  <a href="https://musedesk.cc/demo" title="Try the interactive MuseDesk demo in your browser">
    <img src="assets/preview-demo.png" alt="MuseDesk local workspace: mid-task handoff between Claude Code and Codex, separate local databases, and remote approval" width="92%" />
  </a>
  <br />
  <sub>
    Click above to try the interactive browser demo (no login) · <a href="https://www.youtube.com/watch?v=6AN70Ioj3js">Watch the full video walkthrough on YouTube</a>
  </sub>
</p>

---

## Why Developers Use MuseDesk

If you run multiple AI coding CLIs on the same laptop, you usually end up duct-taping separate scripts for switching accounts, copying terminal logs across tools, cleaning bloated caches, and approving commands over SSH. MuseDesk puts those four workflows into one local workspace on your own machine.

### 1. Mid-task handoff when you hit a 5-hour rate limit
- Keep **Claude Code**, **OpenAI Codex**, **Antigravity**, and compatible APIs in the same conversation timeline.
- When Claude hits a 5-hour quota window mid-bug, switch to Codex inside the same thread and continue coding—no copying terminal logs or re-explaining your repo.
- A built-in local SQLite + FTS5 index exposes cross-engine session history over local MCP at **$0 extra API cost**, so the active tool fetches only the 1–3 past turns it actually needs.

### 2. Separate local databases for work and personal accounts
- Run company, personal, and client workspaces on one computer without signing out or maintaining fragile `CLAUDE_CONFIG_DIR` shell aliases.
- Each account/workspace gets its own local SQLite database, directory boundary, credentials, and Git identity—preventing the cross-account memory bleed seen when tools share `~/.claude/projects/`.

### 3. Code stays local, with automatic cache & process cleanup
- Your source code, API keys, CLI logins, and conversation databases stay 100% on your own machine.
- Built-in automatic cache & process cleanup tracks runaway disk growth (such as multi-GB `vm_bundles` or bloated JSON history files) and reclaims orphaned processes before your laptop slows down.

### 4. Remote approvals from your phone (without fighting SSH/tmux)
- Step away during long builds and inspect live logs, review Git diffs, or approve pending tool calls from the **native Kotlin Android app**, **mobile Web/PWA (including iPhone Safari)**, or **WeChat voice**.
- The local host daemon (single `~17 MB` Go binary) dials outbound over `:443` TLS—no open inbound ports or public IP required.

---

## Honest Comparison

Every tool below has real strengths. Pick the one that fits your setup:

| Capability | **MuseDesk** | Official `claude remote-control` | `claude-swap` | `amux` |
| :--- | :--- | :--- | :--- | :--- |
| **Core focus** | Multi-engine local workspace + per-account local DBs | Native remote access for Claude Code | Lightweight CLI to rotate Claude accounts | Parallel multi-CLI control plane |
| **Mid-task handoff (Claude ↔ Codex)** | Yes (same thread + local SQLite MCP) | No (Claude only) | No (Claude only) | Parallel sessions; no shared thread handoff |
| **Work & personal local DB separation** | Separate SQLite DB, directory & Git identity per workspace | Single local `~/.claude` tree | Swaps on-disk credentials | Git worktrees (shared runtime/DB layer) |
| **API keys & custom proxies** | Yes (BYO CLI subscriptions or API keys) | No (Pro/Max/Ultra/Team/Enterprise subscriptions only; no API keys, Bedrock, or custom proxies) | Claude subscriptions | Yes |
| **Host OS** | macOS & Linux binaries live (Windows via WSL2 today; Tauri 2 Windows app on `main`) | macOS, Linux, Windows | macOS, Linux, Windows | macOS, Linux (no Windows host) |
| **Mobile access** | **Native Android APK** + Web/PWA (iPhone Safari) + WeChat (**no native iOS app yet**) | **Native iOS & Android Claude app** + `claude.ai/code` | None (CLI / macOS menu bar) | **Native iPhone, iPad & Mac apps** + Web (via Tailscale) |
| **License** | Source-available (`PolyForm NC 1.0`) | Proprietary | `MIT` | Source-available (`MIT + Commons Clause`) |

**When MuseDesk is NOT the right fit:**
- You need a **native iOS app** today (use `amux` or the official Claude app; iPhone users on MuseDesk currently use Safari Web/PWA or WeChat).
- You only run one Claude account, never hit rate limits, and prefer staying strictly inside one terminal.
- Your company requires code and agent state to run inside a hosted cloud sandbox.

---

## Quick Start

> **Current release status:** Prebuilt macOS & Linux host binaries, the native Kotlin Android APK (`~1.6 MB`), Web/PWA, WeChat bridge, and Docker self-hosting are live on GitHub Releases today (Windows works via WSL2). The Tauri 2 macOS/Windows desktop app (`desktop/`) is merged on `main`, and signed `.dmg` / `.exe` installers are rolling out next.

### Option 1 — Connect your Mac or Linux machine (30 seconds)

Sign in at **[musedesk.cc](https://musedesk.cc)**, copy your 8-character pairing code, and run:

```bash
curl -fsSL https://musedesk.cc/install.sh | sh -s -- --pair YOUR_PAIR_CODE
```

### Option 2 — Native Android App

Download the latest `MuseDesk-v*-android.apk` (with `SHA256SUMS.txt`) directly from **[GitHub Releases](https://github.com/Clycheng/MuseDesk/releases/latest)**.

### Option 3 — Self-Host Locally with Docker (No `musedesk.cc` Account Required)

Run the full self-hosted stack (`relay` + `web` + automatic HTTPS via Caddy) on your own machine or VPS in 3 minutes:

```bash
git clone https://github.com/Clycheng/MuseDesk.git
cd MuseDesk/deploy
cp .env.example .env
# Set MUSEDESK_DOMAIN and MUSEDESK_ACCESS_TOKEN in .env
docker compose up -d
```

### Option 4 — Prebuilt Static Binaries

Download checksum-verified `musedesk-node` binaries (`darwin/arm64`, `darwin/amd64`, `linux/amd64`, `linux/arm64`) from **[GitHub Releases](https://github.com/Clycheng/MuseDesk/releases/latest)**.

---

## Architecture & Repository Details

<details>
<summary><strong>Architecture diagram (100% local code, keys & SQLite databases)</strong></summary>

<br />

```mermaid
flowchart LR
    subgraph Clients["Clients (Web · Safari PWA · Native Android · Tauri Desktop · WeChat)"]
        UI["Workspace UI<br/>Approvals · Live Logs · Git Diffs · Memory Drawer"]
    end

    subgraph Relay["Stateless WSS Relay (:443 TLS)"]
        WS["musedesk-relay<br/>Zero Prompt Storage · Strict Origin Check"]
    end

    subgraph Host["Your Machine (100% Local Data)"]
        Node["musedesk-node (~17 MB Go)<br/>Session Orchestrator · Cleanup · Single-Writer Lock"]
        DB[("Per-Workspace SQLite + FTS5<br/>Separate Local Databases")]
        MCP["Local Memory & Skill MCP<br/>$0 Extra API Cost"]
        Node --- DB
        Node --- MCP
    end

    subgraph Engines["Local AI CLIs & APIs"]
        CC["Claude Code<br/>(stream-json)"]
        CX["OpenAI Codex<br/>(app-server)"]
        AG["Antigravity / APIs<br/>(ACP native)"]
    end

    UI <-->|"WSS / TLS"| WS
    WS <-->|"Outbound :443"| Node
    Node <--> CC
    Node <--> CX
    Node <--> AG
```

</details>

<details>
<summary><strong>Repository layout &amp; tech stack</strong></summary>

<br />

| Directory | Stack &amp; Purpose |
| :--- | :--- |
| `node/` | Go 1.26 · Cobra CLI · Pure-Go SQLite + FTS5 · Per-workspace local DBs · Local MCP · Automatic cache &amp; process cleanup · Claude / Codex / Antigravity drivers |
| `desktop/` | Tauri 2 · Rust + React · macOS &amp; Windows desktop app (merged on `main`; signed installers rolling out) |
| `android/` | Native Kotlin Android companion app (APK published on GitHub Releases) |
| `web/` | React 19 · TypeScript · Vite 6 · Tailwind CSS v4 · Web console, landing site &amp; mobile PWA |
| `relay/` | Go 1.26 · Gin · Gorilla WebSocket · Self-hosted single-user WSS relay |
| `packages/core/` | Shared TypeScript protocol types, WS client, quota tracker &amp; plugin interfaces |
| `protocol/` | Single-source-of-truth JSON Schema |
| `deploy/` | Multi-stage Dockerfile + Docker Compose + Caddy for self-hosting |

</details>

<details>
<summary><strong>Security &amp; privacy boundaries</strong></summary>

<br />

- **Local-only storage**: Repositories, Git state, SQLite workspace databases, and CLI OAuth/API keys stay on your own machine.
- **Outbound-only `:443` transport**: `musedesk-node` dials out over TLS (`wss://`) with no inbound firewall ports required.
- **Strict origin validation**: WebSocket handshakes enforce `url.Parse` host/origin checks to prevent Cross-Site WebSocket Hijacking (CSWSH).
- **Auditable source code**: The full host daemon, self-hosted relay, desktop shell, web console, and Android client are readable in this repository.

</details>

---

## Guides & Comparisons

- [FAQ: Privacy, Multi-Account Databases &amp; Platform Support](https://musedesk.cc/faq)
- [Guide: Switch from Claude Code to Codex Mid-Task on Rate Limits](https://musedesk.cc/guides/claude-code-rate-limit-switch-codex)
- [Guide: Run Work &amp; Personal Claude Code Accounts on One Machine Safely](https://musedesk.cc/guides/multiple-claude-code-accounts-work-personal)
- [MuseDesk vs Claude Code Remote Control](https://musedesk.cc/vs/claude-code-remote-control) · [vs `claude-swap`](https://musedesk.cc/vs/claude-swap) · [vs `amux`](https://musedesk.cc/vs/amux)

---

## License

MuseDesk is **source-available** (not an OSI-approved license), dual-licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** and a **[Commercial License](./COMMERCIAL.md)**.

- **Personal &amp; noncommercial use**: Free to use, inspect, modify, and self-host under `PolyForm-Noncommercial-1.0.0` (retain [NOTICE](./NOTICE)). Bring your own AI subscriptions or API keys.
- **Company internal use, commercial teams, hosted services &amp; white-labeling**: Requires a commercial license—see [COMMERCIAL.md](./COMMERCIAL.md), visit **[musedesk.cc](https://musedesk.cc)**, or email **[support@musedesk.cc](mailto:support@musedesk.cc)**.
- **Contributing**: Pull requests are welcome under the CLA in [CONTRIBUTING.md](./CONTRIBUTING.md). Questions or feature requests? Open a thread in **[GitHub Discussions](https://github.com/Clycheng/MuseDesk/discussions)**.
