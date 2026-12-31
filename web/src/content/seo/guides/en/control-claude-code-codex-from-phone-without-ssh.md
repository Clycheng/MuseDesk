---
slug: control-claude-code-codex-from-phone-without-ssh
locale: en
canonicalPath: /guides/control-claude-code-codex-from-phone-without-ssh
alternatePath: /zh/guides/weixin-yuancheng-kongzhi-claude-code
title: "How to Control Local Claude Code & Codex From Your Phone Without SSH or tmux (2026)"
description: "Compare 4 real ways to approve and steer local Claude Code and Codex sessions from your phone—official Claude Remote Control, amux, Tailscale + tmux + push hooks, and MuseDesk—with honest iOS/Android trade-offs."
primaryQuery: "control claude code codex from phone without ssh tmux"
schemaTypes: ["TechArticle", "HowTo", "BreadcrumbList"]
painEvidence: ["PAIN-12", "PAIN-13", "PAIN-14", "PAIN-15"]
lastModified: "2026-12-30"
---

# How to Control Local Claude Code & Codex From Your Phone Without SSH or `tmux`

To steer local Claude Code or OpenAI Codex sessions from your phone without fighting mobile SSH keyboards, pick based on your phone OS and engine mix: use **Anthropic's official `/rc`** for single-subscription Claude with a native iPhone app, **`amux`** for macOS/Linux + native iOS multi-CLI control, **`Tailscale + tmux + push hooks`** for pure open-source DIY, or **MuseDesk** for Android/Web/WeChat steering with mid-task Codex handoff and separate work/personal local databases.

---

## Why Developers Keep Local Agents on Their Laptop Instead of Moving to the Cloud

Moving your dev environment to a cloud sandbox rarely works for real projects. As one developer put it on Hacker News ([item?id=47414328](https://news.ycombinator.com/item?id=47414328)): *"My laptop has accumulated a lot of state. It's logged into everything. GitHub CLI, Slack, email. Repos are already cloned... I can't really move this into the cloud without losing something. So I stopped trying. I just wanted to reach it from my phone."*

Yet trying to reach local coding agents from a phone runs into three well-documented blockers:

1. **Mobile SSH + `tmux` breaks down one-handed**: In [openai/codex#9224](https://github.com/openai/codex/issues/9224) (+543 upvotes, 59 comments), developers highlighted the friction of running Tailscale + Termius just to read diffs and hit confirm on a 6-inch screen without physical `Ctrl/Esc/Tab` keys.
2. **Official Claude Remote Control (`/rc`) has strict account & reliability limits**: While official `/rc` covers **Pro, Max, Ultra, Team, and Enterprise** subscriptions, Anthropic's docs explicitly state **no API keys, no Bedrock/Vertex/Foundry, and no custom `ANTHROPIC_BASE_URL` proxies** ([official docs](https://code.claude.com/docs/en/remote-control)). Open issues also document ~10-minute network-drop exits, ~20-minute idle TTL disconnects ([#32982](https://github.com/anthropics/claude-code/issues/32982), +89), silent drops without reconnect ([#34255](https://github.com/anthropics/claude-code/issues/34255), +112), permission prompts failing to render on mobile ([#35637](https://github.com/anthropics/claude-code/issues/35637), +36), and no voice mode ([#42700](https://github.com/anthropics/claude-code/issues/42700), +121).
3. **Zero escape hatch when Claude hits a 5-hour cap away from your desk**: If you are commuting when your Claude window closes, single-vendor remote tools leave the task stuck until you get back to your keyboard.

---

## Objective Comparison: 4 Ways to Drive Local Coding Agents From a Phone (Verified 2026-12-30)

| Option | Native Mobile App | Works With Codex & API Keys? | Survives Network Drops / Idle Time? | Work & Personal Separate Local DBs? | Biggest Verified Trade-Off |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **1. Anthropic Official `/rc`** | **Native iOS & Android** (`claude.ai/code`) | No (Claude subscription only; no API keys/Bedrock) | 10-min offline exit; ~20-min idle TTL bug (`#32982`) | No | Single vendor; frozen/repeated mobile prompts (`#35637`, `#29214`) |
| **2. `mixpeek/amux` (★605)** | **Native iPhone, iPad & Mac** + Web | Yes (Claude, Codex, Gemini) | Yes (Rust + SQLite daemon) | No (`#501`: worktrees don't isolate runtime/DB/creds) | macOS/Linux host only; recommends Tailscale; source-available (`MIT + Commons Clause`) |
| **3. Tailscale + `tmux` + Push Hook (DIY)** | Termius / Blink / Termux (**iOS & Android**) | Yes (any terminal CLI) | Yes (`tmux` survives disconnects) | Manual shell aliases only | Painful small-screen `tmux` scrolling & key chords (`codex#9224`) |
| **4. MuseDesk** | **~1.6 MB native Kotlin Android APK** + mobile Web/PWA + WeChat voice (**no native iOS app yet**) | **Yes** (Claude, Codex, Antigravity & compatible APIs) | Yes (persistent local host process) | **Yes** (separate local SQLite DB & directory per space) | **No native iOS app yet** (iPhone uses Safari Web/PWA); prebuilt host binaries for macOS/Linux (Windows via WSL2 today) |

---

## Free DIY Upgrade: Fix the Worst Part of `Tailscale + tmux` With Push Alerts (5 Minutes)

If you prefer pure open-source networking tools and already use Tailscale + SSH, the single biggest quality-of-life fix is getting an instant phone push notification the moment Claude Code blocks on a confirmation prompt—so you stop obsessively checking SSH.

### Step 1: Always Launch Agents Inside a Named `tmux` Session
```bash
tmux new-session -A -s coding
claude
```

Keep a one-tap bookmark in Termius or Blink running:

```bash
ssh your-user@your-tailscale-host -t "tmux attach -t coding"
```

### Step 2: Add a Free Phone Push Hook on Permission Prompts
Add a `Notification` hook to `~/.claude/settings.json` using [ntfy.sh](https://ntfy.sh) (free iOS/Android app, or self-hosted; always pick a long random topic name on public `ntfy.sh` so others cannot guess it) so your phone pings whenever the agent needs approval:

```json
{
  "hooks": {
    "Notification": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "curl -s -H 'Title: Claude Code Needs Approval' -d 'Waiting on your terminal in tmux session: coding' https://ntfy.sh/your-private-topic-name >/dev/null 2>&1 || true"
          }
        ]
      }
    ]
  }
}
```

### Step 3: Force Compact Output When Prompting From a Phone
Because raw diffs wrap terribly on mobile terminals, start away-from-desk tasks with a constraint that keeps responses readable:

> *"Before editing files, reply with a 5-line plan and exact file list. Wait for my OK, then run tests and print only the final pass/fail summary."*

### Where DIY SSH Still Breaks Down
- Reading a 200-line diff or selecting text inside `tmux` copy-mode on a train with one thumb is still slow;
- If Claude hits its 5-hour rate limit mid-task, exporting context into Codex from a mobile terminal takes way more typing than anyone wants to do away from a desk.

---

## How MuseDesk Handles Mobile Approvals & Mid-Task Handoff (3-Minute Setup)

MuseDesk replaces mobile terminal wrangling with a chat-style local workspace while keeping 100% of your code, keys, and session history on your computer:

1. **Run the ~17 MB local host binary** on macOS or Linux (Windows runs via WSL2 today while signed `.dmg`/`.exe` installers roll out; download from [GitHub Releases](https://github.com/Clycheng/MuseDesk/releases)).
2. **Connect from your phone**: Install the **~1.6 MB native Kotlin Android APK**, open the mobile Web/PWA workbench in **iPhone Safari**, or pair WeChat for voice commands—no inbound firewall ports or Tailscale setup required (or self-host the relay via Docker).
3. **Read summaries first, tap to approve, switch engines on rate limits**: Long outputs fold into a 3-line summary by default, risky shell/write actions surface clean tap-to-approve cards, and if Claude hits a 5-hour limit while you are out, you switch the thread to Codex inside the same conversation without re-explaining your codebase.

---

## When NOT to Use MuseDesk

- **Choose `amux` or Anthropic's official `/rc` if a native iOS App Store client is mandatory today.** MuseDesk works in iPhone Safari (Web/PWA) and WeChat, but does not ship a native iOS app yet.
- **Stick with Tailscale + `tmux` + SSH if you also manage general Linux servers, Docker, or arbitrary interactive TUIs from your phone.** MuseDesk focuses specifically on AI coding workflows.
- **Skip MuseDesk if you only run one personal Claude subscription and never need Codex handoff, API keys, or work/personal separation.** Official `/rc` needs zero third-party installation.
- **Check licensing for company deployment.** MuseDesk is source-available under **PolyForm Noncommercial 1.0.0**—free for personal and noncommercial use with your own AI accounts, while commercial team usage requires a commercial license.

---

## Related Guides & Comparisons
- [MuseDesk vs Claude Code Remote Control (/rc): Honest Comparison](/vs/claude-code-remote-control)
- [MuseDesk vs Tailscale + tmux + SSH](/vs/tailscale-tmux-ssh)
- [MuseDesk vs amux: Native iOS vs. Multi-Account Local Isolation](/vs/amux)
- [MuseDesk FAQ: Mobile Support, Privacy & Licensing](/faq)
