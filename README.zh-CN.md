<p align="left">
  <img src="assets/logo-wordmark.svg" alt="MuseDesk" width="440" />
</p>

<p align="left">
  <a href="https://musedesk.cc"><strong>🌐 官方网站 (musedesk.cc)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/app"><strong>🚀 进入工作台</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/demo"><strong>✨ 在线演示</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Clycheng/MuseDesk/actions/workflows/ci.yml"><img src="https://github.com/Clycheng/MuseDesk/actions/workflows/ci.yml/badge.svg" alt="CI" align="absmiddle" /></a>
  &nbsp;·&nbsp;
  <a href="./COMMERCIAL.md"><strong>📄 商业授权</strong></a>
</p>

<p align="left">
  <a href="./README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
</p>

# MuseDesk

**开源全局 AI 会话引擎与远程 Vibecoding 工作台** —— 在同一个网页、PWA 或手机客户端里，统一指挥你本机的 **Claude Code**、**OpenAI Codex** 与 **Antigravity**。

<p align="center">
  <img src="assets/preview-hero.png" alt="MuseDesk 统一工作台首页" width="100%" />
</p>

<p align="center">
  <img src="assets/preview-painpoints.png" alt="MuseDesk 使用前后痛点对比动画" width="49%" />
  &nbsp;
  <img src="assets/preview-demo.png" alt="MuseDesk 多 Agent 群聊与远程审批" width="49%" />
</p>

## 解决哪些真实痛点？

- **换个 AI，不用从头讲背景**：单聊随时在 Claude / Codex / Antigravity 之间热切换，MuseDesk 维护独立主账本与分引擎增量游标，切走再切回只补发漏掉的增量轮次。
- **跨端历史记忆，零额外模型费**：`musedesk-node` 纯只读索引本机三端历史会话（SQLite + FTS5）并自动挂载本地 MCP 服务（`musedesk-node mcp-memory`），让当前引擎按需精读最相关的 1～3 条历史记录。
- **离开电脑，手机照样推进开发**：6MB 静态守护进程走 443 端口主动外连，无需公网 IP 或远程桌面；支持实时干活日志、双向图片收发、手机端审批与一键中断生成。
- **全局技能装一次，三端自动同步**：统一放在 `~/.agents/skills`，自动镜像挂载给 Claude Code、Codex（保留 `.system`）和 Antigravity。
- **终结 98+ 失控 Worktree**：同会话共享同一项目目录 + 写入租约（WriteLease）防并发覆盖，干净无冗余。
- **清晰 Open-Core 边界**：本开源仓库包含完整的自建栈（`node/`、`relay/`、`packages/core/`、`web/`、`mobile/`），不含多租户账号与计费代码；官方云托管见 **[https://musedesk.cc](https://musedesk.cc)**。

## 快速开始

- **最快体验（官方托管云）**：访问 **[https://musedesk.cc](https://musedesk.cc)** 登录后获取 8 位配对码，在你的 Mac / Linux 开发机运行一行命令：
  ```bash
  curl -fsSL https://musedesk.cc/install.sh | sh -s -- --pair YOUR_PAIR_CODE
  ```
- **Docker 3 分钟私有自建**：
  ```bash
  git clone https://github.com/Clycheng/MuseDesk.git
  cd MuseDesk/deploy
  cp .env.example .env
  # 在 .env 中配置 MUSEDESK_DOMAIN 与 MUSEDESK_ACCESS_TOKEN
  docker compose up -d
  ```

## 多语言支持

工作台与官网内置多语言切换（**English / 简体中文 / 日本語 / 한국어**），首次访问自动按浏览器语言匹配，顶部随时一键切换。

## 许可协议

MuseDesk 采用 **[PolyForm Noncommercial License 1.0.0](./LICENSE)** 与 **[商业双许可](./COMMERCIAL.md)**：

- **个人学习与非商业自建**：完全免费使用、修改和自建（需保留 [NOTICE](./NOTICE)）。
- **企业内部使用、商业托管 / SaaS / 去 Logo 白标**：需获取商业授权，详见 [COMMERCIAL.md](./COMMERCIAL.md) 或访问 **[https://musedesk.cc](https://musedesk.cc)**。
