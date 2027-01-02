# Product Marketing & Evidence Context (`.agents/product-marketing.md`)

> **规则**：任何撰写或修改 MuseDesk 官网、落地页、README、新手引导与界面微文案的 Agent，动笔前必须先读本文件。禁止编造本文件未记录的数据、功能或外部背书。
> **证据基线**：OSS `1b06b7a`（`v0.6.148`），核验日期 `2027-01-02`。

## 1. 一句话定位（谁 + 做什么 + 具体结果，无形容词）
- **目标用户**：在自己电脑上同时使用多个 AI 编码/Agent 工具（Claude Code、Codex、Antigravity 或兼容 API），并且需要在手机、微信或不同项目之间切换工作的开发者与个人团队。
- **核心动作与结果**：在本地电脑安装 `musedesk-node` 守护进程后，用微信、Android App 或手机浏览器远程发消息改代码；把公司项目和个人项目放进彼此隔离的本地工作区；遇到单个模型限流时，在同一会话直接切换另一引擎继续干活。
- **开源/免费口径**：**100% 纯免费 + 100% 纯本地**。源码公开采用 `PolyForm Noncommercial License 1.0.0`（`LICENSE`）；个人与非商业使用免费，全部使用用户自带的模型账号或本地 CLI；零付费墙、零积分套餐、零云代付（`/api/cloud-proxy/v1/chat/completions` 恒返 `503` 拒绝代理）。

## 2. 可核验硬事实与实测数据（只写实跑过的数字，附证据来源）
| 维度 | 实测数字 / 事实 | 核验来源（代码/测试/脚本） |
| :--- | :--- | :--- |
| 安装体积（`v0.6.148`） | `musedesk-node` 单二进制 `16.8–18.7 MB`（6 平台：`darwin-arm64` 17.25 MB / `darwin-amd64` 18.51 MB / `linux-amd64` 18.15 MB / `linux-arm64` 16.78 MB / `windows-amd64.exe` 18.67 MB / `windows-arm64.exe` 17.06 MB）；原生 Kotlin Android APK `2.01 MB`（`2,006,668 B`） | `https://musedesk.cc/downloads/manifest.json`（`v0.6.148`，7/7 资产 `HEAD 200` + SHA256） |
| 支持平台与本地引擎 | 服务端守护进程支持 macOS / Linux / Windows（arm64 & amd64）；客户端支持浏览器 PWA、原生 Kotlin Android App 与微信接入；本地引擎支持 Claude Code CLI、Codex CLI、Antigravity ACP 及 OpenAI / Anthropic 兼容自定义 API，支持模型芯片零密钥一键切换（Wave 14A） | `node/internal/provider/`、`web/src/components/AccountsModal.tsx`、`.github/workflows/release.yml` |
| 隐私与本地存储边界 | 代码、密钥与对话记录保存在用户本机 `~/.musedesk/data/`；每个工作区独立 `workspace_id` 隔离 SQLite + FTS5 记忆索引与本地 MCP 检索（`$0` 额外检索模型费）；无云端代码库，`/api/cloud-proxy/v1/chat/completions` 恒返 `503` | `node/internal/storage/`、`node/internal/mcp/`、`node/internal/relay/`、`README.zh-CN.md` |
| 群聊自动巡航（Wave Autopilot） | 支持 4 道熔断保护、三态防误锁、群 `EVOLUTION.md` 沙箱只读挂载（含符号链接越界与敏感路径拦截）、0-Token 工作区隔离巡检信号、一键 `O_CREATE\|O_EXCL` 原子创建默认模板、`SHA-256` 乐观锁在线编辑（上限 `32 KiB`）与最近 10 波次执行时间线（Wave 13A–15A） | `node/internal/groupchat/autopilot_constitution_*.go`、`web/src/components/group/` |
| 免登录演示与自动化质量基线 | 公开 `/demo` 含 6 套可点击交互剧本；Vitest 纯 Node 单元测试覆盖 `219` 个测试文件 / `816` 条用例（`0 jsdom`）；Go `node/` 与 `relay/` 全量 `go test -race` + `golangci-lint` 绿灯；单文件上限硬锁 `web <= 227L`、`Go <= 468L`、`Android <= 249L` | `web/src/pages/demo/`、`Makefile`、`scripts/size-ratchet.mjs`、GitHub Actions CI `53307184417` |

## 3. 明确的能力边界与已知限制（诚实披露，不隐瞒）
- **不做什么**：
  - 不提供云端托管电脑或云端运行沙箱，AI 工具与代码执行始终发生在你自己的电脑上；
  - 不转售或代付任何第三方大模型 Token 额度，不设套餐分级、积分充值或会员付费墙；
  - 不做重型企业多级部门组织树、SSO 或复杂企业审批流。
- **当前已知限制**：
  - 暂无原生 iOS App（iPhone 用户使用 Safari 打开 Web PWA 或通过微信收发指令）；
  - 远程使用依赖本机 `musedesk-node` 保持开机联网，电脑休眠或断网后无法响应远程指令；
  - 商业机构超出 `PolyForm Noncommercial 1.0.0` 非商业范围的使用需另行获得书面商业授权。

## 4. 真实用户原话与实测痛点（来源：Owner 与开发者日常自用记录，未虚构外部证言）
- 「出门在外只带手机，不想在小屏里连 SSH、敲 tmux 才能看 Claude 跑到哪一步。」
- 「公司代码和个人副业在同一台 Mac 上，用环境变量切 `CLAUDE_CONFIG_DIR` 经常搞混目录和 Git 提交身份。」
- 「Claude 撞 5 小时限流以后，换到 Codex 要重新复制半屏背景，非常打断节奏。」
- 「希望群里的多个 Agent 能照着项目里的 `EVOLUTION.md` 按波次自动跑下去，同时在手机上能随时看和改规则，别把本机跑死。」

## 5. 品牌语气规则
- **事实优先**：直接写谁在什么条件下能做什么、具体限制是什么；删掉无证据形容词、营销夸张句和四字骈文。
- **按钮微文案**：统一用 `动词 + 对象`（如「连接本机电脑」「创建默认模板」「保存并生效」「复制安装命令」），不用「立即体验」「了解更多」「马上开始」。
- **报错微文案**：统一用 `具体原因 + 下一步动作`（如「文件已在别处被修改，请点击加载最新内容后再保存」「本地节点未连接，请先在电脑终端启动 `musedesk-node`」）。
- **空状态微文案**：统一用 `一句话解释用途 + 1 个主行动按钮`。
- **中英文隔离**：英文页面与英文文案不得混入中文字符；中文主界面保持自然口语与明确技术名词，不生造黑话。

## 6. 本产品专有名词白名单（允许原样出现）
- **产品名与组件**：`MuseDesk`、`musedesk-node`、`musedesk-relay`、`MuseDesk-android.apk`、`Wave Autopilot`、`EVOLUTION.md`、`PolyForm NC 1.0`
- **引擎、协议与技术术语**：`Claude Code`、`Codex`、`Antigravity`、`ACP`、`MCP`、`SQLite`、`FTS5`、`SHA-256`、`WebSocket`、`PWA`、`Kotlin`、`SSH`、`tmux`、`CLAUDE_CONFIG_DIR`、`O_CREATE|O_EXCL`、`git`、`Vitest`、`Biome`、`golangci-lint`

## 7. 禁用词（命中即被 `scripts/copy-lint.mjs` 拦截）
- **中文空洞黑话（`zh-banned-jargon`）**：`赋能`、`深度赋能`、`商业闭环`、`成长闭环`、`体验闭环`、`闭环`（仅放行`闭环测试/验证/单测`）、`无缝衔接/集成/切换/接入/协作/协同/融合`、`极致体验/性能/效率/流畅`、`重新定义`、`释放潜能`、`一站式解决/赋能/平台/体验`、`颠覆性`、`全链路赋能/闭环/打通`、`核心抓手`、`降本增效`、`数智化`、`生态矩阵`、`降维打击`、`引领未来`、`革命性突破/体验`、`丝滑体验`、`智能高效`、`全自动智能`
- **英文空洞黑话（`en-banned-jargon`）**：`seamlessly`、`seamless`、`revolutionize`、`revolutionizing`、`redefine`、`redefining`、`supercharge`、`game-changer`、`unlock the power`、`harness the power`、`delve into`、`next-generation`、`world-class`、`cutting-edge`、`empower your/teams/users`、`holistic`、`synergy`、`elevate your`
- **AI 反转套路句式（`ai-tell-pattern`）**：`不只是 X，更是 Y`、`不是 X，而是 Y 革命/未来/范式/时代`、`It's not just X, it's Y`
- **已下线的付费与云代付口径（`outdated-billing-copy`）**：`云代付`、`积分充值`、`套餐升级`、`购买套餐`、`升级 Pro`、`开通会员`、`订阅套餐`、`按量扣费`、`充值余额`、`Upgrade to Pro`、`Buy Credits`、`Cloud Proxy Billing`
