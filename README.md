<p align="left">
  <img src="assets/logo-wordmark.svg" alt="MuseDesk" width="440" />
</p>

# MuseDesk

**Open-source remote vibecoding workbench** — command your local **Claude Code**, **OpenAI Codex**, and **Antigravity** agents from any browser through one unified, Apple-style interface.

- **Agent = Contact, Group = Collaboration**: Create named Agents, chat 1-on-1, or spin up a group chat where Claude, Codex, and Antigravity share one workspace (protected by a write lease) and one conversation context.
- **Zero-Exposure Remote Access**: Your host runs `musedesk-node` and connects outbound over port `443` WSS — no open ports, no Tailscale/VPN required on client devices, and your code/credentials never leave your machine.
- **Install Skills Once, Run Everywhere**: Manage standard `SKILL.md` skills from the web UI once; `musedesk-node` syncs them into `~/.agents/skills` and mounts them across Claude Code, Codex, and Antigravity automatically.
- **Same Code, Two Ways to Run**: Connect to a hosted platform, or `git clone` and self-host your own `musedesk-server` in 3 minutes with Docker Compose.

## Tech Stack

| Layer | Stack |
| --- | --- |
| **Web Console (`web/`)** | React 19 · TypeScript (Strict) · Vite 6 · Tailwind CSS v4 · Framer Motion · React Router v7 · Zustand · Lucide |
| **Cloud Relay & API (`cloud/`)** | Go 1.26 · Gin · GORM (pure-Go SQLite default / PostgreSQL 17 via `DATABASE_URL`) · Argon2id · HS256 JWT · Gorilla WebSocket · `slog` |
| **Host Daemon (`node/`)** | Go 1.26 · Cobra CLI · pure-Go SQLite persistence · Official ACP / `codex app-server` / Claude `stream-json` drivers |
| **Deployment (`deploy/`)** | 4-stage parallel Docker build (`node:22-alpine` + `golang:1.26` → `alpine:3.22`) · Docker Compose + Caddy / OpenResty |

## Repository Layout

```text
musedesk/
├── assets/              # Official SVG logo, wordmark, and brand kit
├── protocol/            # Single-source-of-truth JSON Schema
├── web/                 # React 19 + TypeScript + Vite + Tailwind v4 + Framer Motion SPA
├── cloud/               # Go + Gin + GORM control plane & encrypted WSS relay (config/model/repo/middleware/handler/relay)
├── node/                # Go + Cobra + SQLite host daemon (drivers, orchestrator, write lease, unified skill hub)
├── desktop/             # Tauri 2 menu-bar wrapper bundling signed musedesk-node sidecar (planned)
└── deploy/              # Multi-stage Dockerfile + Docker Compose + Caddy for 3-minute self-hosting
```

## Self-Hosting Quickstart

```bash
git clone https://github.com/Clycheng/musedesk.git
cd musedesk/deploy
cp .env.example .env
# Set MUSEDESK_DOMAIN and MUSEDESK_JWT_SECRET in .env
docker compose up -d
```

## License / 开源与商业许可

MuseDesk is dual-licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** and a **[Commercial License](./COMMERCIAL.md)**.

- **Personal & Noncommercial Use**: Free to use, modify, and self-host under `PolyForm-Noncommercial-1.0.0` (must retain [NOTICE](./NOTICE)).
- **Commercial / Company Internal Use / SaaS / White-Labeling**: Requires a commercial license — see [COMMERCIAL.md](./COMMERCIAL.md).
- **Contributing**: Pull requests are subject to the CLA in [CONTRIBUTING.md](./CONTRIBUTING.md).
