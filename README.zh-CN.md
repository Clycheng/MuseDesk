<div align="center">

<a href="https://musedesk.cc/zh">
  <img src="assets/logo.svg" alt="MuseDesk" width="76" height="76" />
</a>

<h1>MuseDesk</h1>

<h3>出门发微信改代码，公司私活不串号</h3>

<p>
  装在自己电脑上，Claude 撞限流随时切 Codex 接着写。
</p>

<p>
  <a href="https://musedesk.cc/zh"><strong>中文官网</strong></a>
  &nbsp;·&nbsp;
  <a href="https://musedesk.cc/demo"><strong>在线体验（免登录）</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Clycheng/MuseDesk/releases/latest"><strong>版本与安卓 APK 下载</strong></a>
  &nbsp;·&nbsp;
  <a href="#30-秒快速开始"><strong>快速开始</strong></a>
  &nbsp;·&nbsp;
  <a href="#许可与商业授权"><strong>许可说明</strong></a>
</p>

<p>
  <a href="./README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
</p>

<p>
  <a href="https://github.com/Clycheng/MuseDesk/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Clycheng/MuseDesk/ci.yml?style=flat-square&logo=githubactions&logoColor=white&label=CI" alt="CI Status" /></a>
  <a href="https://github.com/Clycheng/MuseDesk/releases/latest"><img src="https://img.shields.io/github/v/release/Clycheng/MuseDesk?style=flat-square&color=0071e3&logo=github&label=Release" alt="Latest Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/源码公开-PolyForm_NC_1.0-6d5ce7?style=flat-square" alt="源码公开 PolyForm NC 1.0" /></a>
  <img src="https://img.shields.io/badge/支持平台-macOS_%C2%B7_Linux_%C2%B7_Windows_%C2%B7_Android-1f2937?style=flat-square" alt="支持平台" />
</p>

<p>
  <sub>源码公开 · 个人免费（自带模型账号）· 代码和记录不上传</sub>
</p>

</div>

---

## 15 秒实录演示

<!--
VIDEO_PLACEHOLDER: 上传 15 秒无声循环 MP4 到 GitHub Issue/PR 评论区获取 user-attachments 链接后，
直接用该 URL 替换下方图片块，GitHub 将在 README 首屏内联自动播放。
15 秒分镜：
  0-5s：出门发微信语音继续改代码并一键确认改动；
  5-10s：同电脑切换“公司项目”与“个人项目”独立本地库（互相看不见）；
  10-15s：Claude Code 撞 5 小时限流，同对话直接切 Codex 接着写。
-->

<p align="center">
  <a href="https://musedesk.cc/demo" title="免登录体验 MuseDesk 交互工作台">
    <img src="assets/preview-demo.png" alt="MuseDesk 本地工作台：微信与手机远程指挥、双号独立本地库、Claude 撞限流切 Codex" width="92%" />
  </a>
  <br />
  <sub>
    点击上方免登录体验浏览器工作台 · <a href="https://www.youtube.com/watch?v=6AN70Ioj3js">观看完整演示视频（YouTube）</a>
  </sub>
</p>

---

## 解决哪 4 个具体麻烦？

MuseDesk 是一个**装在自己电脑上的多引擎 AI 工作台**，把你平时东拼西凑的微信桥接、切号脚本、跨工具抄上下文和定时清缓存放进一套本地工具里：

1. **出门发条语音接着干**  
   离开电脑也能用微信语音或手机端看改动、点确认，常用操作自动放行，不卡在确认框。支持原生 Kotlin 安卓 App、手机浏览器（含 iPhone Safari）与微信直接连回自己的电脑，告别手机小屏敲 SSH 和 tmux。
2. **公司号和个人号彻底分开**  
   工作项目和个人项目各自建库、分开管目录和 Git 身份，互相看不见，绝不串记忆。切换空间免退出重登，省去手写易出错的 `CLAUDE_CONFIG_DIR` 环境变量别名。
3. **换模型不重讲**  
   Claude 撞上 5 小时限流，同对话直接切 Codex（或 Antigravity、兼容 API）接着改，不用复制日志重头交代。内置本地 SQLite + FTS5 索引与本地 MCP，零额外模型费按需查回最相关的 1～3 段历史记录。
4. **自动清缓存防卡死**  
   代码、密钥和聊天记录全留在自己电脑上，不上传第三方云库；定时清理膨胀缓存、回收僵尸进程，不让机器越跑越卡。

---

## 实话对比：怎么选更适合你？

每款工具都有各自擅长的场景，这里如实列出双方长短板：

| 对比项 | **MuseDesk** | `NanmiCoder/cc-haha` | Anthropic 官方 `/rc` | `realiti4/claude-swap` |
| :--- | :--- | :--- | :--- | :--- |
| **核心定位** | 装在自己电脑上的多引擎工作台 + 双号独立本地库 | 功能齐全的桌面与多 IM 远程工作台 | 官方自带的 Claude 远程访问 | 轻量多 Claude 账号额度轮转 CLI |
| **限流换模型接着写** | 支持（同对话切 Claude / Codex / Antigravity） | 支持多引擎与 Antigravity ACP | 仅限 Claude 单引擎 | 仅限 Claude 账号轮转 |
| **公司/个人双号分开建库** | 每个空间独立 SQLite 库、目录边界与 Git 身份 | 单工作区架构，非按双号分库设计 | 共享本机 `~/.claude` 目录 | 覆盖磁盘凭据切号，不隔离记忆库 |
| **远程指挥与移动端** | 微信语音 + **原生安卓 APK** + 手机浏览器/PWA（**暂无原生 iOS App**） | 微信/飞书/钉钉 + **安卓与 iPhone App** + H5 | **官方 iOS/安卓 App**（不支持 API Key 与自定义代理，断网 10 分钟退出） | 仅命令行 / macOS 菜单栏 |
| **体积与防卡死** | 单个 Go 二进制（约 17 MB）+ Tauri 2 桌面 + 自动清缓存回收进程 | Electron 桌面端，数据目录长期增长需手动迁移 | 轻，但依赖常开终端 | 极轻 Python CLI |
| **许可方式** | 源码公开（`PolyForm NC 1.0`） | 社区源码协议（非 OSI） | 闭源官方功能 | `MIT` |

**什么情况不建议装 MuseDesk？**
- 你把**原生 iOS App** 当硬前提（目前暂无原生 iOS 客户端，iPhone 用户通过 Safari 网页/PWA 或微信使用；若必须用原生 iPhone App，建议直接看 `cc-haha`、`amux` 或官方 App）。
- 你平时只登一个 Claude 账号、很少撞限流，直接在终端里用官方 CLI 更轻。
- 你只需要网页问答，不需要改本地代码仓库。

---

## 30 秒快速开始

> **当前版本实况**：macOS / Linux 主机守护进程、原生 Kotlin 安卓 APK（约 1.6 MB）、Web/PWA、微信语音远程和 Docker 私有部署已全部上线（Windows 目前可通过 WSL2 运行）。Tauri 2 版 macOS / Windows 桌面客户端源码已合入 `main`，完成代码签名后的 `.dmg` / `.exe` 安装包即将挂上 Releases。

### 方式一：Mac / Linux 一行命令上线

访问 **[musedesk.cc/zh](https://musedesk.cc/zh)** 登录并复制 8 位配对码，在自己的电脑运行：

```bash
curl -fsSL https://musedesk.cc/install.sh | sh -s -- --pair YOUR_PAIR_CODE
```

### 方式二：下载原生安卓 App

直接前往 **[GitHub Releases](https://github.com/Clycheng/MuseDesk/releases/latest)** 下载最新 `MuseDesk-v*-android.apk`（附 `SHA256SUMS.txt` 校验文件）。

### 方式三：Docker 3 分钟完全私有部署（无需注册官网账号）

在自己的机器或 VPS 上启动完整自建栈（`relay` + `web` + Caddy 自动 HTTPS）：

```bash
git clone https://github.com/Clycheng/MuseDesk.git
cd MuseDesk/deploy
cp .env.example .env
# 在 .env 中填入 MUSEDESK_DOMAIN 与 MUSEDESK_ACCESS_TOKEN
docker compose up -d
```

### 方式四：直接下载预编译二进制

在 **[GitHub Releases](https://github.com/Clycheng/MuseDesk/releases/latest)** 获取带校验和的 `musedesk-node` 静态文件（`darwin/arm64`、`darwin/amd64`、`linux/amd64`、`linux/arm64`）。

---

## 架构与代码目录

<details>
<summary><strong>架构图（代码、密钥与本地库 100% 留在本机）</strong></summary>

<br />

```mermaid
flowchart LR
    subgraph Clients["多端入口（Web · 手机 PWA · 原生安卓 · Tauri 桌面 · 微信）"]
        UI["工作台界面<br/>实时日志 · Git Diff · 审批确认 · 记忆抽屉"]
    end

    subgraph Relay["无状态 WSS 中继（:443 TLS）"]
        WS["musedesk-relay<br/>不落盘聊天与代码 · 严格 Origin 校验"]
    end

    subgraph Host["你的电脑（数据 100% 本地）"]
        Node["musedesk-node (~17 MB Go)<br/>会话编排 · 自动清缓存 · 单写防冲突锁"]
        DB[("按空间分立的 SQLite + FTS5<br/>独立本地库")]
        MCP["本地历史与技能 MCP<br/>零额外模型费"]
        Node --- DB
        Node --- MCP
    end

    subgraph Engines["本机 AI CLI 与兼容 API"]
        CC["Claude Code<br/>(stream-json)"]
        CX["OpenAI Codex<br/>(app-server)"]
        AG["Antigravity / API<br/>(ACP native)"]
    end

    UI <-->|"WSS / TLS"| WS
    WS <-->|"443 主动外连"| Node
    Node <--> CC
    Node <--> CX
    Node <--> AG
```

</details>

<details>
<summary><strong>仓库目录与技术栈</strong></summary>

<br />

| 目录 | 技术栈与职责 |
| :--- | :--- |
| `node/` | Go 1.26 · Cobra CLI · 纯 Go SQLite + FTS5 · 独立本地库 · 本地 MCP · 自动清缓存与进程回收 · Claude / Codex / Antigravity 驱动 |
| `desktop/` | Tauri 2 · Rust + React · macOS / Windows 桌面客户端（已合入 `main`，签名安装包准备中） |
| `android/` | 原生 Kotlin 安卓客户端（APK 随版本发布在 Releases） |
| `web/` | React 19 · TypeScript · Vite 6 · Tailwind CSS v4 · Web 工作台、官网与手机 PWA |
| `relay/` | Go 1.26 · Gin · Gorilla WebSocket · 私有部署单用户 WSS 中继 |
| `packages/core/` | 跨端共享 TypeScript 协议类型、WS 客户端与额度计算 |
| `protocol/` | 唯一协议定义 JSON Schema |
| `deploy/` | 多阶段 Dockerfile + Docker Compose + Caddy 自建模板 |

</details>

<details>
<summary><strong>安全与隐私边界</strong></summary>

<br />

- **本地存盘**：代码库、Git 状态、各独立空间的 SQLite 数据库以及 CLI 登录态/API Key 全部保存在你的电脑上。
- **仅 443 主动外连**：`musedesk-node` 通过 TLS 主动连接中继，无需开放入站端口或配置公网 IP。
- **防跨站劫持**：WebSocket 握手执行严格的 `url.Parse` 域名与 Origin 校验，防范 CSWSH。
- **源码公开可审计**：主机节点、自建中继、桌面外壳、前端工作台与安卓客户端全部在本仓可见。

</details>

---

## 常见问题与实战指南

- [常见问题 FAQ：隐私安全、双号分库与平台边界](https://musedesk.cc/zh/faq)
- [指南：Claude Code 5 小时限流怎么切 Codex 接着写不重讲？](https://musedesk.cc/zh/guides/claude-code-xianliu-qiehuan-codex)
- [指南：一台电脑跑公司项目和个人副业，怎么防 Claude Code 串记忆与混 Git 邮箱？](https://musedesk.cc/zh/guides/yiji-duozhanghao-claude-code-geli)
- [实测对比：MuseDesk vs `cc-haha`](https://musedesk.cc/zh/vs/cc-haha)

---

## 许可与商业授权

MuseDesk 为**源码公开（Source-Available，非 OSI 开源协议）**项目，采用 **[PolyForm Noncommercial 1.0.0](./LICENSE)** 与 **[商业授权](./COMMERCIAL.md)** 双重许可：

- **个人与非商业使用**：可按 `PolyForm-Noncommercial-1.0.0` 免费使用、阅读源码、修改和私有部署（需保留 [NOTICE](./NOTICE)），自带个人模型订阅或 API Key。
- **公司内部使用、商业团队、对外托管服务或白标定制**：需获取书面商业授权，详见 [COMMERCIAL.md](./COMMERCIAL.md)、访问 **[musedesk.cc/zh](https://musedesk.cc/zh)** 或发送邮件至 **[support@musedesk.cc](mailto:support@musedesk.cc)**。
- **交流与贡献**：代码贡献遵循 [CONTRIBUTING.md](./CONTRIBUTING.md) 中的 CLA；安装问题或建议欢迎到 **[GitHub Discussions](https://github.com/Clycheng/MuseDesk/discussions)** 留言。
