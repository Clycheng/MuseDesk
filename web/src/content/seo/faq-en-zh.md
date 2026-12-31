---
slug: faq
enPath: /faq
zhPath: /zh/faq
enTitle: "MuseDesk FAQ: Engines, Local Privacy, iOS Status & Licensing"
enDescription: "Answers to common questions about MuseDesk: switching Claude Code to Codex mid-task, separate work and personal local databases, iOS status, and PolyForm NC 1.0 licensing."
zhTitle: "MuseDesk 常见问题：多引擎、本地隐私、iOS 现状与授权边界"
zhDescription: "集中回答关于 MuseDesk 自身的常见问题：支持哪些编程工具、公司与个人项目如何分库、数据存哪、有没有 iOS App、微信远程怎么用及 PolyForm NC 1.0 免费边界。"
schemaTypes: ["FAQPage", "BreadcrumbList"]
lastModified: "2026-12-31"
---

# MuseDesk Curated FAQ (16 Questions · EN + ZH)

> **GEO Writing Rule**: First sentence of every answer gives the direct verdict (Yes/No or concrete mechanism). Each entry stays within **50–90 words (EN)** / **70–130 chars (ZH)** so Google AI Overviews, ChatGPT, and Perplexity can quote it cleanly without truncation. Every visible Q&A here maps 1:1 to `FAQPage` JSON-LD `mainEntity`.

---

## English Version (`/faq`)

### Engines & Mid-Task Handoff

#### How does MuseDesk switch from Claude Code to Codex when I hit a 5-hour rate limit?
MuseDesk keeps your conversation history and workspace notes in a local SQLite FTS5 index outside any single CLI process. When Claude Code hits a 5-hour usage window, you switch the active engine to OpenAI Codex, Antigravity, or a compatible API inside the same thread. The next engine reads the relevant turns and project decisions on demand without manual terminal copy-paste. [Read the step-by-step rate-limit handoff guide](/guides/claude-code-rate-limit-switch-codex).

#### Which AI coding tools and model providers work with MuseDesk?
MuseDesk runs on top of the tools and subscriptions you already pay for: Claude Code, OpenAI Codex CLI, Antigravity, and OpenAI/Anthropic-compatible API providers (such as DeepSeek or Kimi). You bring your own accounts and keys; MuseDesk acts as a local workspace layer rather than reselling marked-up tokens.

#### Does MuseDesk charge extra token fees or proxy my prompts through a paid cloud?
No. MuseDesk does not mark up model usage or force your prompts through a hosted LLM proxy. Local session indexing and retrieval run via SQLite FTS5 directly on your computer at zero extra API cost. You only pay the AI providers you already use.

#### How does MuseDesk work with `CLAUDE.md` and `AGENTS.md`?
MuseDesk reads your existing `CLAUDE.md` and `AGENTS.md` repo rule files alongside its own local session index. Rule files hold static conventions, while MuseDesk indexes live debugging turns, tool outputs, and rejected approaches locally—so switching engines picks up both permanent rules and current task state. [See the cross-tool context sharing guide](/guides/share-context-between-claude-code-codex-cursor).

---

### Privacy & Account Isolation

#### Can MuseDesk keep work and personal accounts separate on one machine?
Yes. Each workspace in MuseDesk uses its own separate local SQLite database, working directory boundary, and Git identity. Work repositories, notes, and session history are never queried from a personal space—and vice versa—without logging out and back in every time you switch projects. [Read the dual-account setup guide](/guides/multiple-claude-code-accounts-work-personal).

#### How does MuseDesk differ from setting `CLAUDE_CONFIG_DIR` aliases?
Shell aliases only split CLI config folders when every terminal and IDE launches with the right environment variable. As documented in `anthropics/claude-code#101264`, auto-memory under `~/.claude/projects/<sanitized-cwd>/memory/` is keyed by directory path, so overlapping paths can still bleed across accounts. MuseDesk gives each workspace its own local SQLite database and directory scope, avoiding path-keyed cross-reads.

#### Do my source code, chat logs, or API keys ever get uploaded to MuseDesk servers?
No. Source code, workspace documents, session history, and API keys (saved in owner-only local files on your disk) stay 100% on your computer. When you connect remotely from your phone, the optional relay forwards encrypted traffic between your devices without storing workspace files on the server.

#### Can teammates view my MuseDesk workspace without changing my local setup?
Yes. Workspace-scoped invite links let collaborators join a specific project view while the host owner keeps exclusive control over local file writes, credentials, and host configuration. Other workspaces on the same computer remain invisible to invited members.

---

### Mobile & Local Stability

#### Does MuseDesk have a native iOS app?
Not yet. Right now MuseDesk ships a native Kotlin Android APK (~1.6 MB), a mobile-friendly Web/PWA workbench (which works in iPhone Safari), and WeChat voice control. If a native iOS app is a hard requirement today, consider [amux](/vs/amux) or [Anthropic's official Remote Control](/vs/claude-code-remote-control).

#### How do remote approvals work in MuseDesk when I step away?
MuseDesk runs a persistent host process on your computer rather than tying tasks to a fragile interactive terminal TTY. When an agent pauses for a risky file edit or shell command, you review the summary and tap approve from the Android app, mobile browser, or WeChat—and routine read-only steps can follow your configured approval rules instead of blocking every turn. [Compare with official Remote Control](/vs/claude-code-remote-control).

#### Will a dropped mobile connection or network switch kill a running MuseDesk session?
No. Because agent execution lives in the local host process on your computer, closing your phone screen or switching Wi-Fi/cellular does not terminate the running task. Reopen the client and your live stream and pending approvals reconnect to the local state.

#### What does MuseDesk's automatic cache and process cleanup handle?
Long AI coding sessions often leave orphaned child processes and multi-gigabyte cache directories (such as growing `vm_bundles` or oversized JSON history files). MuseDesk runs automatic local disk and memory checks to clean stale caches and reclaim stuck processes without touching your Git repos or workspace databases. [See the disk & memory cleanup guide](/guides/claude-code-memory-leak-disk-bloat-fix).

---

### Licensing, Pricing & Platforms

#### Is MuseDesk OSI open-source? What is free vs. paid?
No—MuseDesk is **source-available** under the **PolyForm Noncommercial 1.0.0** license, not an OSI-approved license. Full source code is public on GitHub for security auditing. Personal and noncommercial use is free forever with your own AI accounts; companies and commercial teams require a commercial license (see `COMMERCIAL.md` in the repository).

#### Which MuseDesk clients and installers are available to download today?
Today you can download prebuilt `musedesk-node` host binaries (~17 MB) for macOS and Linux (Windows runs via WSL2 today), the native Kotlin Android APK (~1.6 MB), and access the Web workbench. The Tauri 2 macOS/Windows desktop client is merged in `main`, while Apple-signed `.dmg` and `.exe` desktop installers are rolling out—we do not list unsigned installers as finished releases.

#### Can I self-host the relay or run MuseDesk strictly on my own network?
Yes. The host daemon and web bundle can be self-hosted via Docker or run locally without relying on any third-party cloud relay. Your computer always remains the source of truth.

#### When should I NOT use MuseDesk?
Skip MuseDesk if you only use a single AI account and rarely hit rate limits, if you only need casual browser chat rather than local codebase access, if a native iOS app is mandatory for your daily workflow today, or if your company requires cloud-hosted sandboxes instead of running agents on developer laptops.

---

## 中文版（`/zh/faq`）

### 多引擎与换模型

#### Claude Code 撞上 5 小时限流，MuseDesk 怎么帮我切到 Codex 接着写？
MuseDesk 把对话记录、项目笔记和工具执行轨迹存在本机的独立 SQLite 索引里，不绑死在单个 CLI 进程上。Claude 额度用完时，你在同一个对话里直接切到 Codex、Antigravity 或兼容 API，新模型按需读取前面的关键轮次和决定，不用手动复制终端日志重头交代。[查看限流切换实操指南](/zh/guides/claude-code-xianliu-qiehuan-codex)。

#### MuseDesk 支持哪些模型和编程工具？需要重新买套餐吗？
不需要另买中转额度。MuseDesk 直接调用你电脑上已登录的 Claude Code、OpenAI Codex、Antigravity，以及你自带的 DeepSeek、Kimi 等兼容 API Key。工作台只做本机调度与记忆管理，不加价转卖 Token。

#### 在 MuseDesk 里跨引擎检索历史对话，会额外烧我的 API 额度吗？
不会。本地全文检索基于 SQLite FTS5 在你电脑上直接完成，零额外模型调用费；只有当你让新模型读取选中的历史片段时，才会按正常对话计入你自己的模型额度。

#### MuseDesk 和仓库里的 `CLAUDE.md`、`AGENTS.md` 冲突吗？
不冲突，两者正好互补。`CLAUDE.md` 和 `AGENTS.md` 存的是静态项目规范，记不住你刚才排查两小时的报错日志和踩坑路径；MuseDesk 会兼容仓库里的规则文件，同时把真实对话过程建成本地索引，换模型时直接接上现场进度。[查看多工具共享上下文指南](/zh/guides/duoge-ai-cli-shangxiawen-tongbu)。

---

### 隐私与双号隔离

#### 一台电脑同时跑公司项目和个人副业，MuseDesk 怎么防串记忆？
MuseDesk 给每个独立空间单独建本地 SQLite 数据库，分开管理工作目录、共享文档和 Git 提交身份。公司空间里的代码和聊天记录在个人空间里完全查不到，也不用每次切换都退出重登账号。[查看双号分库对比实测](/zh/guides/yiji-duozhanghao-claude-code-geli)。

#### MuseDesk 和手动配 `CLAUDE_CONFIG_DIR` 别名有什么区别？
环境变量别名全靠人脑记着开对终端窗口，一旦点错 IDE 插件或目录重叠就失效。`anthropics/claude-code#101264` 已实锤：同机不同账号若打开相同工作目录，底层 `~/.claude/projects/<cwd>/memory/` 仍会按目录路径混读。MuseDesk 给每个独立空间单独建本地库和目录边界，从底层避开这类路径冲突。

#### 我的公司源码、聊天记录和 API Key 会上传到 MuseDesk 服务器吗？
不会。源码、文档、历史记录和本地密钥（仅当前系统用户可读的本地文件存盘）全部留在你自己的电脑上。外出用手机或微信远程连接时，中继只负责加密转发实时指令和摘要，不保存你的项目文件和对话库。

#### 拉同事进某个 MuseDesk 工作区看进度，会影响我本机别的项目吗？
不会。协作按单个工作区生成邀请链接，受邀成员只能看当前空间，看不到你电脑上的其他独立空间；而且改配置、写文件和密钥管理权限默认锁在宿主机主人手里。

---

### 手机远程与稳定性

#### MuseDesk 现在有原生 iOS（iPhone）App 吗？
目前还没有原生 iOS App。现已上线原生 Kotlin Android APK（约 1.6 MB）、手机浏览器 Web/PWA（iPhone Safari 可直接打开看改动与点确认）以及微信语音远程指挥。如果原生 iOS 客户端是你的硬性前提，目前建议先看 [amux](/vs/amux)（英文对比）或官方客户端。

#### 出门发微信语音用 MuseDesk 改代码，会不会老卡在确认弹窗？
在电脑端绑好微信后，直接发语音或文字给指定项目群即可下达修改任务。高风险操作会推结构化确认卡让你点同意，常规只读查询可按规则自动放行，不必一步一确认，也不用切回手机敲 SSH 和 tmux。[查看微信远程方案横评](/zh/guides/weixin-yuancheng-kongzhi-claude-code)。

#### 手机锁屏、进电梯断网或者切 5G，电脑上跑的任务会断吗？
不会。任务运行在你本机的常驻进程里，不依赖终端窗口或手机长连接。断网重连后直接续看实时日志和待确认卡片，不会像部分远程方案那样空闲或断网几分钟就把任务掐死。

#### MuseDesk 的自动清缓存具体清什么？会误删我的代码吗？
只针对长期运行积累的膨胀缓存、超大日志和残留僵尸进程做定时巡检与清理，不碰你的 Git 仓库源码和本地会话库，避免电脑跑几天就吃爆磁盘或内存卡死。[查看缓存与内存清理指南](/zh/guides/claude-code-neicun-xielou-cipan-baozha)。

---

### 授权、免费与安装

#### MuseDesk 是完全免费的开源软件吗？商用怎么算？
准确口径是**源码公开（Source-Available）**，采用 **PolyForm Noncommercial 1.0.0** 协议，而非 MIT/Apache 类 OSI 开源协议。全部源码在 GitHub 公开可审计；个人与非商业用途自带账号永久免费，公司或商业团队使用需获取商业授权（详见仓库 `COMMERCIAL.md`）。

#### 现在能直接下载哪些 MuseDesk 客户端？Mac 和 Windows 安装包上了吗？
目前 GitHub Release 已直接提供 macOS / Linux 的 `musedesk-node` 宿主机程序（约 17 MB，Windows 目前可通过 WSL2 运行）、原生 Android APK（约 1.6 MB）以及 Web 工作台。Tauri 2 macOS / Windows 桌面客户端代码已合入主分支，签名版 `.dmg` 与 `.exe` 安装包正在补齐发布，我们不会把未签名包包装成正式版。

#### 支持内网或自己用 Docker 自部署 MuseDesk 吗？
支持。你可以直接用 Docker 在自己的服务器或内网主机自部署中继与 Web 端，也可以只在局域网本地运行，全部控制权留在自己手里。

#### 什么情况下不建议用 MuseDesk？
如果你只用一个账号且几乎不撞限流、平时只用网页问答不碰本地代码、强依赖原生 iOS App，或者公司明令要求代码必须在第三方云端沙盒里跑，那么继续用官方工具或云端方案更合适，没必要多装一层本地工作台。
