---
slug: share-context-between-claude-code-codex-cursor
locale: en
canonicalPath: /guides/share-context-between-claude-code-codex-cursor
# Set to /zh/guides/duoge-ai-cli-shangxiawen-tongbu once the Wave 2 Chinese pair ships
alternatePath: /zh/guides/duoge-ai-cli-shangxiawen-tongbu
title: "How to Share Context Between Claude Code, Codex & Cursor (CLAUDE.md vs AGENTS.md)"
description: "Stop maintaining duplicate CLAUDE.md, AGENTS.md, and Cursor rule files—and bridge live session context across Claude Code, OpenAI Codex, and Cursor using symlinks, decision logs, and local FTS5 indexing."
primaryQuery: "share context between claude code codex cursor agents.md"
schemaTypes: ["TechArticle", "HowTo", "BreadcrumbList"]
painEvidence: ["PAIN-01", "PAIN-06"]
lastModified: "2026-12-30"
---

# How to Share Context Between Claude Code, Codex & Cursor (`CLAUDE.md` vs `AGENTS.md`)

To share context across Claude Code, OpenAI Codex, and Cursor without maintaining duplicate instructions, separate **static rules** from **live session memory**. Keep static repo conventions in one canonical `AGENTS.md` (referenced by `CLAUDE.md` and `.cursor/rules/`), then share live debugging state via a lightweight handoff log or a local cross-engine SQLite session index.

---

## Why Multi-Tool Developers Constantly Repeat Themselves (Technical Root Cause)

Modern coding tools each invented their own memory silo, creating two separate fragmentation layers:

1. **Fragmented repo instruction files**: OpenAI Codex, Amp, and many open agent runners standardize around `AGENTS.md`, Cursor uses `.cursor/rules/*.mdc`, and Claude Code looks for `CLAUDE.md`. Requesting native `AGENTS.md` support in Claude Code became one of the highest-voted issues in the repository ([anthropics/claude-code#6235](https://github.com/anthropics/claude-code/issues/6235), **+6,695 upvotes / 410 comments**). Teams routinely edit one file and forget the other two.
2. **Siloed conversational memory**: Even when every tool offers built-in "memory," none of them share it. As a developer wrote on Hacker News ([item?id=47794883](https://news.ycombinator.com/item?id=47794883)): *"I use Claude Desktop, Claude Code, and Cursor daily. They all have memory now, but none of them share it. Something I explained in Claude Desktop doesn't exist when I open Cursor."*
3. **Rule files go stale during live debugging**: Static files record coding style and test commands—they never capture the stack trace you investigated 20 minutes ago or the three migration attempts that already failed ([HN item?id=47075089](https://news.ycombinator.com/item?id=47075089)).

---

## Objective Comparison: 4 Ways to Share Context Across AI Coding Tools

| Approach | Syncs Static Repo Rules? | Shares Live Session & Debugging History? | Extra Token Overhead | Setup & Maintenance | Best For |
| :--- | :---: | :---: | :--- | :--- | :--- |
| **1. Single `AGENTS.md` + Thin Imports / Symlinks (DIY)** | Yes (1 source of truth) | No | $0 | 2 min once per repo | Teams aligning Claude Code, Codex & Cursor on static rules |
| **2. Repo Decision Log (`docs/ai-notes.md`) + Git Hooks (DIY)** | Yes | Partial (only what you remember to write down) | Low | Medium — drifts if you skip summaries | Small teams who want plain Git-tracked Markdown |
| **3. Self-Hosted Memory MCP Server** | Partial | Good for facts; noisy for raw tool diffs | Medium (extra MCP tool calls every turn) | High — must configure MCP identically in every CLI & IDE | Power users comfortable managing local MCP daemons |
| **4. Local Multi-Engine Workspace (MuseDesk)** | Yes (reads repo rules natively) | Yes — shared local SQLite FTS5 session store across Claude, Codex & Antigravity | $0 indexing cost; reads selected turns on demand | Low — one local workspace across CLIs | Developers bouncing between Claude Code, Codex & APIs daily |

---

## Free DIY Setup: Unify `AGENTS.md`, `CLAUDE.md`, and Cursor Rules in 3 Minutes

Start by eliminating duplicate static rule files inside your repository—zero third-party tools required.

### Step 1: Make `AGENTS.md` Your Single Source of Truth
Put build commands, test commands, architectural constraints, and forbidden patterns into `AGENTS.md` at the repo root:

```markdown
# AGENTS.md

## Build & Verify
- Backend tests: `go test -race ./...`
- Frontend checks: `cd web && npm run typecheck && npm test`

## Non-Negotiable Constraints
- Never bypass pre-commit hooks or relax failing test assertions.
- Keep API request/response schemas backward compatible with v1 mobile clients.
```

### Step 2: Point `CLAUDE.md` and Cursor to `AGENTS.md` Without Duplicating Text
On macOS and Linux, avoid fragile symlinks if teammates use Windows without `core.symlinks=true`. Claude Code supports `@file` imports directly inside `CLAUDE.md`:

```markdown
<!-- CLAUDE.md -->
@AGENTS.md

<!-- Optional Claude-Code-only overrides go below -->
```

For Cursor, create `.cursor/rules/agents-bridge.mdc` with `alwaysApply: true` so Cursor pulls the same ground rules automatically:

```markdown
---
description: Core repository rules shared with CLI coding agents
alwaysApply: true
---
Follow all build, verification, and architectural rules defined in `@AGENTS.md` at the repository root before proposing or applying edits.
```

If everyone on your team runs macOS or Linux and prefers strict filesystem linking:

```bash
ln -sf AGENTS.md CLAUDE.md
```

### Step 3: Add a Lightweight Scratchpad for Active Debugging State
Static rules solve 50% of the problem. For live work that spans Claude Code and Codex in the same afternoon, keep a git-ignored scratch file (add `.ai-session-state.md` to `.git/info/exclude`):

```bash
SHA=$(git rev-parse --short HEAD)
cat <<EOF > .ai-session-state.md
## Active Task
Refactor webhook retry backoff without changing queue payload schema.

## Verified Facts
- retry_test.go passes locally on commit ${SHA}.
- Dead end ruled out: exponential jitter inside SQL transaction caused lock timeouts.

## Next Step
Move retry scheduling outside the DB transaction and add race tests.
EOF
```

### Where Plain Markdown Files Hit Their Limit
- You still have to stop and manually write `.ai-session-state.md` before hitting a 5-hour rate limit;
- Looking up *"how did we fix the OAuth cookie race two weeks ago?"* across 40 past Claude Code and Codex terminals turns into grepping raw JSONL directories;
- If you run work and personal repos on the same laptop, a shared global MCP memory server can quietly leak facts between projects unless you split databases manually.

---

## How MuseDesk Shares Live Session Context Across Engines (3-Minute Setup)

MuseDesk sits locally on your machine (**~17 MB** Go host binary for macOS and Linux; Windows runs via WSL2 today while signed `.dmg`/`.exe` Tauri 2 desktop installers roll out) and complements your existing `AGENTS.md` / `CLAUDE.md` files:

1. **Index every CLI session locally**: MuseDesk writes conversations across Claude Code, OpenAI Codex, Antigravity, and compatible APIs into a local SQLite FTS5 index at $0 extra token cost.
2. **Search and resume across engines on demand**: When you switch from Claude Code to Codex mid-thread—or ask a new session what another engine tried yesterday—the active agent retrieves only the relevant prior turns and workspace notes instead of dumping megabytes of raw logs.
3. **Keep boundaries strict per workspace**: Context is shared *inside* a project space, while work and personal spaces remain in **separate local SQLite databases** so cross-engine sharing never turns into cross-account leakage.

---

## When NOT to Use MuseDesk

- **Skip MuseDesk if you spend 95% of your time inside Cursor IDE and rarely touch terminal CLIs.** Unifying `AGENTS.md` + `.cursor/rules/` above solves your static-rule drift with zero extra software.
- **Skip MuseDesk if you only ever run a single CLI tool on one account.** Official Claude Code or Codex alone has nothing to bridge across.
- **Skip MuseDesk if you need a signed native Windows `.exe` desktop installer today.** Prebuilt `musedesk-node` releases currently target macOS and Linux (Windows runs via WSL2 until signed desktop installers ship). Note also that MuseDesk is source-available under **PolyForm Noncommercial 1.0.0** (free for personal & noncommercial use; commercial license for teams).

---

## Related Guides & Comparisons
- [Claude Code 5-Hour Rate Limit? How to Switch to Codex Without Losing Context](/guides/claude-code-rate-limit-switch-codex)
- [How to Run Work and Personal Claude Code Accounts on One Machine Safely](/guides/multiple-claude-code-accounts-work-personal)
- [MuseDesk FAQ: Multi-Engine Continuity, Local Privacy & Licensing](/faq)
