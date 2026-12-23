<p align="left">
  <img src="assets/logo-wordmark.svg" alt="MuseDesk" width="420" />
</p>

# MuseDesk

**Open-source remote vibecoding workbench** — command your local **Claude Code**, **OpenAI Codex**, and **Antigravity** agents from any browser through one unified, calm interface.

- **Agent = Contact, Group = Collaboration**: Create named Agents, chat 1-on-1, or spin up a group chat where Claude, Codex, and Antigravity share one workspace (protected by a write lease) and one conversation context.
- **Zero-Exposure Remote Access**: Your host runs `musedesk-node` and connects outbound over port `443` WSS with **end-to-end encryption** — no open ports, no Tailscale required on client devices, and your code/credentials never leave your machine.
- **Install Skills Once, Run Everywhere**: Manage standard `SKILL.md` skills from the web UI once; `musedesk-node` syncs them into `~/.agents/skills` and mounts them across Claude Code, Codex, and Antigravity automatically.
- **Same Code, Two Ways to Run**: Connect to a hosted platform, or `git clone` and self-host your own `musedesk-server` in 3 minutes with Docker Compose.

## Repository Layout

```text
musedesk/
├── protocol/            # Single-source-of-truth JSON Schema (Go + TypeScript types)
├── node/                # musedesk-node (Go): drivers, orchestrator, write lease, skill hub, E2EE
├── cloud/               # musedesk-server (Go): auth, pairing, encrypted WSS relay, static web host
├── web/                 # React + TypeScript + Vite web console
├── desktop/             # Tauri 2 menu-bar wrapper bundling signed musedesk-node sidecar
├── deploy/              # Docker Compose + Caddy (auto HTTPS) for 3-minute self-hosting
└── prototype/           # Interactive Apple-style UI prototype
```

## Self-Hosting Quickstart

```bash
cd deploy
cp .env.example .env
# Set MUSEDESK_DOMAIN and MUSEDESK_JWT_SECRET in .env
docker compose up -d
```

## License

- `node/`, `web/`, `desktop/`, `protocol/`: Apache-2.0
- `cloud/`: AGPL-3.0
