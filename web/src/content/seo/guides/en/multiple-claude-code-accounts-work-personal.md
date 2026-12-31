---
slug: multiple-claude-code-accounts-work-personal
locale: en
canonicalPath: /guides/multiple-claude-code-accounts-work-personal
alternatePath: /zh/guides/yiji-duozhanghao-claude-code-geli
title: "How to Run Work and Personal Claude Code Accounts on One Machine Safely"
description: "Why CLAUDE_CONFIG_DIR alone can still mix project memory across work and personal Claude Code accounts, how to isolate credentials and Git identities with DIY shell rules, and when separate local databases make sense."
primaryQuery: "multiple claude code accounts work personal separate memory"
schemaTypes: ["TechArticle", "HowTo", "BreadcrumbList"]
painEvidence: ["PAIN-07", "PAIN-09", "PAIN-10"]
lastModified: "2026-12-30"
---

# How to Run Work and Personal Claude Code Accounts on One Machine Safely

To safely run work and personal Claude Code accounts on one computer, separate **three** layers—not just login tokens: CLI config (`CLAUDE_CONFIG_DIR`), working-directory paths plus Git identities, and local session/memory storage. Splitting only OAuth tokens leaves you vulnerable to silent cross-account memory reads and accidental wrong-author commits.

---

## Why Dual-Account Developers Leak Context (Technical Root Cause)

Running an employer-paid Claude account alongside a personal Pro/Max subscription on the same laptop is one of the highest-voted pain points in the Claude ecosystem—see [anthropics/claude-code#18435](https://github.com/anthropics/claude-code/issues/18435) (+1,754 upvotes, 300 comments) and [#36151](https://github.com/anthropics/claude-code/issues/36151) (+1,098 upvotes).

Developers usually discover two traps only after something leaks:

1. **Single default `~/.claude/` directory**: Out of the box, Claude Code stores credentials, MCP settings, permissions, and history under one global home folder. Switching accounts manually means `/logout`, re-authenticating via SSO/email, and losing your active flow.
2. **Directory-keyed auto-memory leaks across accounts**: Even if you switch accounts cleanly, [anthropics/claude-code#101264](https://github.com/anthropics/claude-code/issues/101264) documented a subtle failure mode: `~/.claude/projects/<sanitized-cwd>/memory/` is keyed by working-directory path rather than account identity. If two accounts ever touch overlapping folders or share the same home config path, auto-memory from a work repo can quietly surface in a personal session.
3. **Global disk-credential swaps break adjacent tools**: Third-party switchers that overwrite active credentials on disk can disconnect active Remote Control sessions ([claude-swap#198](https://github.com/realiti4/claude-swap/issues/198)) or leave IDE/browser extensions pinned to the previous account ([claude-swap#256](https://github.com/realiti4/claude-swap/issues/256)).

---

## Objective Comparison: 4 Ways to Isolate Work and Personal Accounts

| Method | Splits Login Tokens? | Prevents Cross-Account Memory Bleed? | Protects Git Author Identity? | Friction Level | Main Failure Mode |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **1. `CLAUDE_CONFIG_DIR` + `includeIf` Git Rules (DIY)** | Yes | Only if every shell & IDE uses the exact alias | Yes (when configured) | Medium | Opening one plain terminal or VS Code extension falls back to `~/.claude` |
| **2. Separate OS User Accounts (macOS / Windows)** | Yes | Yes (strict OS boundary) | Yes | High | Painful fast-user switching; breaks shared clipboard/browser flow |
| **3. `claude-swap` (CLI Account Switcher)** | Yes | No — swaps global credentials on disk | No | Low | Intended for quota rotation, not work/personal compliance separation |
| **4. Separate Local Databases per Workspace (MuseDesk)** | Yes | Yes — distinct local SQLite DB & directory scope per space | Yes — workspace-level identity boundaries | Low | Adds a local workspace layer over raw terminal CLI |

---

## Free DIY Setup: Strict Shell + Git Isolation Without Extra Tools

If you work exclusively in the terminal and want zero third-party tools, apply **all three** pieces below—do not stop at Step 1.

### Step 1: Split `CLAUDE_CONFIG_DIR` Into Dedicated Directories
Create separate config folders and bind explicit shell functions in `~/.zshrc` or `~/.bashrc`:

```bash
mkdir -p ~/.claude-work ~/.claude-personal
chmod 700 ~/.claude-work ~/.claude-personal

# Add to ~/.zshrc
claude-work() {
  if [[ "$PWD" != "$HOME/work"* ]]; then
    echo "Refusing to run claude-work outside ~/work" >&2
    return 1
  fi
  CLAUDE_CONFIG_DIR="$HOME/.claude-work" command claude "$@"
}

claude-personal() {
  if [[ "$PWD" != "$HOME/personal"* ]]; then
    echo "Refusing to run claude-personal outside ~/personal" >&2
    return 1
  fi
  CLAUDE_CONFIG_DIR="$HOME/.claude-personal" command claude "$@"
}
```

That directory guard (`$PWD != "$HOME/work"*`) is critical: it stops you from accidentally launching your work Claude profile inside a side-project directory.

### Step 2: Lock Git Author Identity by Directory (`includeIf`)
Never rely on remembering `git config user.email`. Add conditional includes to `~/.gitconfig`:

```ini
[includeIf "gitdir:~/work/"]
  path = ~/.gitconfig-work

[includeIf "gitdir:~/personal/"]
  path = ~/.gitconfig-personal
```

Then put your corporate identity in `~/.gitconfig-work` and your personal noreply address in `~/.gitconfig-personal`.

### Step 3: Verify Before Running Any Agent
Before starting a session in a sensitive repo, sanity-check both variables in one line:

```bash
echo "CONFIG=$CLAUDE_CONFIG_DIR | GIT=$(git config user.email)"
```

### Where the DIY Approach Still Leaks
- **IDE extensions & desktop tabs** often ignore shell functions in `~/.zshrc` and default right back to `~/.claude`.
- **MCP servers and permissions** must be duplicated and updated twice across `~/.claude-work` and `~/.claude-personal` ([HN discussion](https://news.ycombinator.com/item?id=47385549)).
- **Shared Codex/Antigravity history** still sits outside `CLAUDE_CONFIG_DIR`, so switching engines inside a work project introduces a second leak surface.

---

## How MuseDesk Isolates Work and Personal Spaces (3-Minute Setup)

MuseDesk separates work, personal, and client projects into **independent local workspaces** on the same computer:

1. **Create separate spaces** (e.g., `Work` and `Personal`) inside your local MuseDesk host—each space writes to its own separate local SQLite database, document index, and directory boundary.
2. **Bind accounts per space**: Connect your work Claude/Codex setup to the `Work` space and your personal subscriptions or API keys to the `Personal` space.
3. **Zero cross-space search or notifications**: Local session search (`FTS5`), shared docs, and remote mobile approvals are scoped strictly to the active space. Switching between work and personal takes one click without `/logout` or worrying which shell alias you opened.

---

## When NOT to Use MuseDesk

- **Skip MuseDesk if you have only one account and one set of personal projects.** Standard CLI setup with a single `~/.claude` folder is simpler.
- **Skip MuseDesk if company IT policy requires hardware-level or VM-level separation.** Use a separate laptop, VM, or dedicated OS user account if compliance forbids personal files on the same disk partition altogether.
- **Skip MuseDesk if you only want automatic quota failover across two personal Claude accounts.** `claude-swap` (MIT) is lighter for pure Claude-to-Claude quota rotation when work/personal separation is not a concern.

---

## Related Guides & Comparisons
- [Claude Code 5-Hour Rate Limit? How to Switch to Codex Without Losing Context](/guides/claude-code-rate-limit-switch-codex)
- [MuseDesk vs claude-swap: Multi-Account Rotation vs. Separate Local Databases](/vs/claude-swap)
- [MuseDesk vs amux: Local Multi-Account Isolation & Windows Support](/vs/amux)
