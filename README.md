<p align="left">
  <img src="assets/logo-wordmark.svg" alt="MuseDesk" width="440" />
</p>

# MuseDesk

**Open-source remote vibecoding platform** — command your local **Claude Code**, **OpenAI Codex**, and **Antigravity** agents from any desktop browser, PWA, or iOS/Android phone through one unified, Apple-style workspace.

- **Agent = Contact, Group = Collaboration**: Chat 1-on-1 with named Agents or spin up a multi-engine group chat sharing one Git workspace (protected by a write lease), 4-layer shared memory, and shared Markdown documents.
- **Zero-Disruption Migration for Existing Users**: `musedesk-node` non-destructively indexes your existing local Claude Code, Codex, and Antigravity sessions & artifacts on first boot — preview history and either resume natively (`--resume` / `thread/resume` / `session/load`) or hand off across engines in 1 tap.
- **Desktop PWA + Open-Source Mobile App**: Install `web/` directly to your phone home screen as a standalone PWA, or run the native **Expo React Native** client in `mobile/` sharing `@musedesk/core`.
- **Clean Open-Core Boundary**: This repository ships the complete open-source self-hosted stack (`node/`, `relay/`, `packages/core/`, `web/`, `mobile/`) with **no user accounts, no multi-tenant bloat, and no billing/payment code**. Commercial multi-tenant auth and billing plug in via `@musedesk/core` adapter interfaces from a separate private repository.

## Tech Stack

| Layer | Stack |
| --- | --- |
| **Shared Core (`packages/core/`)** | Pure TypeScript · Protocol Types · Cross-Platform WS Relay Client · Quota Math · Pluggable `AuthAdapter` & `BillingAdapter` Slots |
| **Web Console & PWA (`web/`)** | React 19 · TypeScript (Strict) · Vite 6 · Tailwind CSS v4 · Framer Motion · React Router v7 · Zustand · PWA Manifest & Service Worker |
| **Mobile App (`mobile/`)** | Expo SDK 52 · React Native · TypeScript · Zustand · `react-native-svg` · `expo-secure-store` · `expo-notifications` · Haptics |
| **Self-Hosted Relay (`relay/`)** | Go 1.26 · Gin · Gorilla WebSocket · Pure-Go SQLite · Single-User `MUSEDESK_ACCESS_TOKEN` Auth |
| **Host Daemon (`node/`)** | Go 1.26 · Cobra CLI · Pure-Go SQLite + FTS5 · 3-Engine Session/Doc Harvester · Official ACP / `codex app-server` / Claude `stream-json` Drivers |

## Repository Layout

```text
musedesk/
├── assets/              # Official SVG logo, wordmark, and brand kit
├── protocol/            # Single-source-of-truth JSON Schema
├── packages/core/       # Shared TypeScript protocol, WS client, quota engine & Open-Core plugin contracts
├── web/                 # React 19 + Tailwind v4 Web Console & installable Mobile PWA
├── mobile/              # Open-source Expo React Native iOS & Android companion app
├── relay/               # Pure self-hosted Go + Gin single-user WSS relay (zero user/billing tables)
├── node/                # Go + Cobra + SQLite host daemon (harvester, drivers, orchestrator, shared docs, skill hub)
└── deploy/              # 4-stage Dockerfile + Docker Compose + Caddy for 3-minute self-hosting
```

## Self-Hosting Quickstart

```bash
git clone https://github.com/Clycheng/musedesk.git
cd musedesk/deploy
cp .env.example .env
# Set MUSEDESK_DOMAIN and MUSEDESK_ACCESS_TOKEN in .env
docker compose up -d
```

## License / 开源与商业许可

MuseDesk is dual-licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** and a **[Commercial License](./COMMERCIAL.md)**.

- **Personal & Noncommercial Use**: Free to use, modify, and self-host under `PolyForm-Noncommercial-1.0.0` (must retain [NOTICE](./NOTICE)).
- **Commercial / Company Internal Use / SaaS / White-Labeling**: Requires a commercial license — see [COMMERCIAL.md](./COMMERCIAL.md).
- **Contributing**: Pull requests are subject to the CLA in [CONTRIBUTING.md](./CONTRIBUTING.md).
