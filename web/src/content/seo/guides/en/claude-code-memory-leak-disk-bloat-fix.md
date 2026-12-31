---
slug: claude-code-memory-leak-disk-bloat-fix
locale: en
canonicalPath: /guides/claude-code-memory-leak-disk-bloat-fix
# No Chinese pair live yet; prerender.mjs must skip alternate hreflang when null
alternatePath: /zh/guides/claude-code-neicun-xielou-cipan-baozha
title: "How to Fix Claude Code Memory Leaks, 10GB vm_bundles Bloat & Slow Startup"
description: "Diagnose and reclaim 10GB+ Claude Code vm_bundles caches, oversized .claude.json files, and runaway RAM usage with safe terminal commands, memory caps, and automated local cleanup."
primaryQuery: "claude code memory leak 10gb vm_bundles cleanup"
schemaTypes: ["TechArticle", "HowTo", "BreadcrumbList"]
painEvidence: ["PAIN-17", "PAIN-18", "PAIN-19"]
lastModified: "2026-12-30"
---

# How to Fix Claude Code Memory Leaks, 10GB `vm_bundles` Bloat & Slow Startup

To stop Claude Code from eating disk space or freezing your machine, first measure which of three culprits is growing—`vm_bundles` cache images (often 10 GB+), a bloated `~/.claude.json` history file, or an unbounded Node.js heap—then prune cache folders safely, cap memory with `NODE_OPTIONS`, and recycle long-running sessions before OOM hits.

---

## Why Claude Code Slows Down or Freezes Your Machine (Technical Root Cause)

Three distinct resource issues have been documented repeatedly in public GitHub reports from daily Claude Code users:

1. **10 GB+ `vm_bundles` and cache growth**: In [anthropics/claude-code#22543](https://github.com/anthropics/claude-code/issues/22543) (+280 upvotes, 89 comments), developers traced sudden slowdowns and disk alerts to `vm_bundles/.../rootfs.img` growing to **10 GB** with no automatic pruning. Clearing `vm_bundles`, `Cache`, and `Code Cache` dropped disk usage from **11 GB to 639 MB** and made startup roughly 75% faster—though the bundle regenerates again over time.
2. **Runaway RAM growth during long sessions**: In [anthropics/claude-code#4953](https://github.com/anthropics/claude-code/issues/4953) (+80 upvotes, 98 comments), users reported extended 30–60 minute coding loops leaking memory until processes crossed **120 GB of RAM** and were terminated by the OS OOM killer.
3. **Unbounded `.claude.json` accumulation**: In [anthropics/claude-code#5024](https://github.com/anthropics/claude-code/issues/5024) (+50 upvotes, 55 comments), `~/.claude.json` continuously appended per-project conversation state until it reached hundreds of megabytes, dragging down every CLI launch with zero built-in compaction.

---

## Objective Comparison: 4 Ways to Control Disk & Memory Bloat

| Approach | Stops 10 GB Cache Growth? | Prevents Runaway RAM Freezes? | Keeps Session Context Across Restarts? | Maintenance Effort | Best For |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **1. Manual Shell Inspection & Cleanup (DIY)** | Temporary (grows back) | Only when you spot & kill processes | No — restarting CLI loses active thread flow | High (manual checks) | One-off emergency disk recovery |
| **2. `NODE_OPTIONS` Cap + Weekly Cron Script (DIY)** | Yes (scheduled pruning) | Caps single Node heap before full OS freeze | Partial — hitting cap still restarts the session | Medium (maintain your own script) | Terminal purists comfortable maintaining cron jobs |
| **3. Short Sessions + Manual `/clear` Discipline** | No (`vm_bundles` still grows) | Reduces leak buildup per session | No — you re-explain context after each reset | Medium (constant habit) | Light daily coding tasks |
| **4. Local Workspace With Automatic Cleanup (MuseDesk)** | Yes — scheduled local cache checks | Yes — reclaims stuck/orphaned agent processes | Yes — local SQLite FTS5 session store survives process restarts | Low — runs locally in background | Heavy multi-hour coding & multi-engine workflows |

---

## Free DIY Fix: Safe Diagnostic & Cleanup Commands (Zero Extra Tools Required)

Always **inspect first, back up config second, delete caches third**. Never blindly run `rm -rf ~/.claude`, or you will wipe credentials, MCP configs, and project notes.

### Step 1: Measure Where the Disk Space Actually Went
Run these read-only checks on macOS or Linux before deleting anything:

```bash
# Check Claude CLI config & single-file JSON size
ls -lh ~/.claude.json 2>/dev/null || true
du -sh ~/.claude ~/.claude/projects ~/.claude/debug ~/.claude/file-history 2>/dev/null || true

# macOS Desktop app caches & vm_bundles
du -sh ~/Library/Application\ Support/Claude/vm_bundles \
       ~/Library/Application\ Support/Claude/Cache \
       ~/Library/Application\ Support/Claude/Code\ Cache 2>/dev/null || true

# Linux cache paths
du -sh ~/.config/Claude/Cache ~/.cache/claude* 2>/dev/null || true
```

### Step 2: Reclaim Bloated Caches Without Touching Credentials or Code
Quit the Claude desktop app and close active Claude Code terminals first, then remove only regenerable cache directories:

```bash
# macOS: clear regenerable VM bundles & Electron caches (safe; regenerated on demand)
rm -rf ~/Library/Application\ Support/Claude/vm_bundles \
       ~/Library/Application\ Support/Claude/Cache \
       ~/Library/Application\ Support/Claude/Code\ Cache

# Clear old CLI debug logs older than 7 days (keeps recent logs for troubleshooting)
find ~/.claude/debug -type f -mtime +7 -delete 2>/dev/null || true
```

If `~/.claude.json` has ballooned past 20–50 MB, back it up before trimming stale project entries with `jq`:

```bash
cp ~/.claude.json ~/.claude.json.bak.$(date +%Y%m%d)
# Inspect top-level keys and largest project sections before pruning
jq 'keys' ~/.claude.json
```

### Step 3: Cap Node.js Memory & Spot Orphaned Processes
Add a sane heap ceiling in `~/.zshrc` or `~/.bashrc` so a leaking agent crashes gracefully instead of locking up your entire laptop:

```bash
# Cap Node heap at 4 GB (adjust to 6144 on 32 GB+ machines)
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=4096"
```

When fans spin up during a long run, list live agent processes sorted by RSS memory:

```bash
ps aux | grep -iE "claude|codex" | grep -v grep | sort -k4 -nr | head -n 15
```

### Step 4: Automate Weekly Cache Hygiene (Optional Cron)
If `vm_bundles` or debug logs keep coming back every few days, schedule a safe cleanup script (`~/bin/claude-clean.sh`) to prune logs older than 7 days and warn you when caches cross 2 GB:

```bash
#!/usr/bin/env bash
set -euo pipefail
find "$HOME/.claude/debug" -type f -mtime +7 -delete 2>/dev/null || true
CACHE_KB=$(du -sk "$HOME/Library/Application Support/Claude/vm_bundles" 2>/dev/null | awk '{print $1}' || echo 0)
if [ "${CACHE_KB:-0}" -gt 2097152 ]; then
  echo "Warning: Claude vm_bundles exceeds 2 GB ($((CACHE_KB / 1024)) MB). Quit Claude Desktop and clear it."
fi
```

### Where DIY Cleanup Hits a Wall
Capping RAM with `NODE_OPTIONS` protects your OS, **but when a process hits that cap and dies, your live conversation dies with it**. If you are two hours into debugging, restarting a fresh CLI forces you to reconstruct context—or switch to Codex manually.

---

## How MuseDesk Prevents Bloat Without Losing Your Thread (3-Minute Setup)

MuseDesk runs as a lightweight **~17 MB** Go host binary on macOS and Linux (Windows runs via WSL2 today while signed `.dmg`/`.exe` Tauri 2 desktop installers roll out) and addresses both sides of the problem:

1. **Structured local SQLite storage per workspace**: Instead of piling every project into one monolithic JSON file, MuseDesk stores conversation history in separate local SQLite FTS5 databases scoped to each workspace—keeping lookup fast even after hundreds of sessions.
2. **Automatic cache & process cleanup**: Built-in background disk and memory checks prune stale temporary caches and reclaim orphaned agent processes without touching your Git repositories or local conversation databases.
3. **Recycle processes without losing context**: Because session memory lives in the local workspace store outside the individual CLI process, restarting a bloated Claude Code process—or handing off mid-task to OpenAI Codex—lets the next run pick up right where you left off.

---

## When NOT to Use MuseDesk

- **Skip MuseDesk if you only hit disk bloat once every few months.** Running the two `du`/`rm` commands above takes 30 seconds and keeps your setup minimal.
- **Skip MuseDesk if you prefer writing and owning a 10-line cron script for a single terminal CLI.** If you never switch between Claude Code and Codex and don't separate work/personal accounts, DIY shell hygiene is plenty.
- **Skip MuseDesk if you need a signed native Windows `.exe` installer today.** Current prebuilt `musedesk-node` releases cover macOS and Linux (Windows runs via WSL2 until signed desktop installers ship). Also note MuseDesk is source-available under **PolyForm Noncommercial 1.0.0** (free for personal & noncommercial use; commercial license for companies).

---

## Related Guides & Comparisons
- [Claude Code 5-Hour Rate Limit? How to Switch to Codex Without Losing Context](/guides/claude-code-rate-limit-switch-codex)
- [How to Run Work and Personal Claude Code Accounts on One Machine Safely](/guides/multiple-claude-code-accounts-work-personal)
- [MuseDesk FAQ: Local Privacy, Platform Support & Licensing](/faq)
