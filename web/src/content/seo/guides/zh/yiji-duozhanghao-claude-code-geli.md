---
slug: yiji-duozhanghao-claude-code-geli
locale: zh-CN
canonicalPath: /zh/guides/yiji-duozhanghao-claude-code-geli
alternatePath: /guides/multiple-claude-code-accounts-work-personal
title: "一台电脑同时跑公司项目和个人副业：怎么防 Claude Code 串记忆、混 Git 身份？"
description: "讲清一台电脑跑多个 Claude Code 账号静默串记忆的底层原因（含 #101264 实锤路径），给出零依赖 CLAUDE_CONFIG_DIR + Git includeIf 完整防呆脚本，以及独立本地库隔离方案对比。"
primaryQuery: "一台电脑 多个 claude code 账号 隔离 防串记忆"
schemaTypes: ["TechArticle", "HowTo", "BreadcrumbList"]
painEvidence: ["PAIN-07", "PAIN-09", "PAIN-10"]
lastModified: "2026-12-30"
---

# 一台电脑同时跑公司项目和个人副业：怎么防 Claude Code 串记忆、混 Git 身份？

在一台电脑上安全同时跑公司号和个人号，不能只换登录凭据，必须把**三层东西同时隔开**：CLI 配置目录（`CLAUDE_CONFIG_DIR`）、仓库目录与 Git 提交身份、以及本地会话与记忆库。只切账号不隔目录，依然可能发生静默串记忆，甚至把私活代码用公司邮箱提交上去。

---

## 为什么明明切了账号，还是会串记忆？（技术根因）

一台主力电脑白天跑公司项目、晚上写个人产品，是开发者最高频的刚需之一（[anthropics/claude-code#18435](https://github.com/anthropics/claude-code/issues/18435) 获 **+1,754 赞 / 300 评**，[#36151](https://github.com/anthropics/claude-code/issues/36151) 获 **+1,098 赞**）。

很多工程师以为“退出重登”或配个切换脚本就安全了，实际踩坑往往出在下面三处：

1. **默认锁死单一 `~/.claude/` 目录**：官方 CLI 默认把登录态、MCP 插件、权限和历史全塞在同一个家目录，换号就得反复 `/logout` 走邮箱或 SSO 验证。
2. **按目录路径索引的自动记忆会静默串库**：[anthropics/claude-code#101264](https://github.com/anthropics/claude-code/issues/101264) 已经精准复现——同机两个 Claude 账号在底层仍通过 `~/.claude/projects/<目录名>/memory/` 按路径读写记忆。只要目录重合或配置目录没隔干净，公司项目里的表结构或内网习惯就可能混进个人会话。
3. **覆盖磁盘全局凭据会牵连其他工具**：直接改写全局凭据文件的切号脚本，很容易把正在跑的 Remote Control 顶掉线（[claude-swap#198](https://github.com/realiti4/claude-swap/issues/198)），或让浏览器/IDE 插件继续停在旧账号（[claude-swap#256](https://github.com/realiti4/claude-swap/issues/256)）。

---

## 市面 4 种单机隔离方案客观对比

| 方案 | 隔开登录账号？ | 防跨账号串记忆？ | 防错用公司 Git 邮箱？ | 日常操作成本 | 最大隐患 |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **1. `CLAUDE_CONFIG_DIR` + Git `includeIf`（免费 DIY）** | 是 | 仅在每次都用对终端别名时成立 | 是（配好后自动生效） | 中 | 随手开错普通终端或用 IDE 插件立刻回退 `~/.claude` |
| **2. 操作系统建两个独立用户（macOS / Windows）** | 是 | 是（系统级隔离） | 是 | 高 | 切换用户繁琐，剪贴板、微信和常用工具全要双份开 |
| **3. `claude-swap`（纯 CLI 切号器）** | 是 | 否——本质是覆盖磁盘凭据轮转额度 | 否 | 低 | 为多号续命设计，不是为公司/个人合规分库设计 |
| **4. 独立空间分库工作台（MuseDesk）** | 是 | 是——每个空间建独立本地 SQLite 库与目录边界 | 是——按空间绑定目录与工作身份 | 低 | 比纯终端多一层本地工作台 |

---

## 零依赖免费 DIY：不装软件也能落地的 3 层防呆配置

如果你习惯纯命令行工作流，请务必把下面 **3 步全做完**——只配环境变量不加目录守卫，迟早会开错窗口。

### 第一步：拆开 `CLAUDE_CONFIG_DIR`，并加上目录硬校验
先建两个权限收紧的配置目录，再把带路径检查的函数写进 `~/.zshrc` 或 `~/.bashrc`：

```bash
mkdir -p ~/.claude-work ~/.claude-personal
chmod 700 ~/.claude-work ~/.claude-personal

# 写入 ~/.zshrc
claude-work() {
  if [[ "$PWD" != "$HOME/work"* ]]; then
    echo "拦截：当前不在 ~/work 目录，禁止启动公司 Claude 账号" >&2
    return 1
  fi
  CLAUDE_CONFIG_DIR="$HOME/.claude-work" command claude "$@"
}

claude-personal() {
  if [[ "$PWD" != "$HOME/personal"* ]]; then
    echo "拦截：当前不在 ~/personal 目录，禁止启动个人 Claude 账号" >&2
    return 1
  fi
  CLAUDE_CONFIG_DIR="$HOME/.claude-personal" command claude "$@"
}
```

加上目录前缀判断后，哪怕加班迷糊了，在私活目录里敲 `claude-work` 也会被直接拦下。

### 第二步：用 Git `includeIf` 按目录锁死提交身份
别靠人脑记着改 `git config user.email`，直接在 `~/.gitconfig` 里按目录自动切换：

```ini
[includeIf "gitdir:~/work/"]
  path = ~/.gitconfig-work

[includeIf "gitdir:~/personal/"]
  path = ~/.gitconfig-personal
```

在 `~/.gitconfig-work` 填公司姓名与邮箱，在 `~/.gitconfig-personal` 填个人 GitHub noreply 邮箱。建议再配一条全局 `pre-commit` Hook 校验邮箱域名。

### 第三步：开工前 1 秒自检命令
```bash
echo "CONFIG=${CLAUDE_CONFIG_DIR:-DEFAULT} | GIT=$(git config user.email)"
```

### 纯 DIY 方案的 3 个硬伤
- **IDE 插件和图形客户端不认 `.zshrc` 函数**，点开插件依然读默认 `~/.claude`。
- **MCP 服务器、技能和审批权限要维护两套**，改一次公司配置还得去个人目录同步（[HN 讨论](https://news.ycombinator.com/item?id=47385549)）。
- **混用 Codex / Antigravity 时边界再次破碎**：`CLAUDE_CONFIG_DIR` 管不了另外两套 CLI 的本地历史。

---

## 用 MuseDesk 把公司号和个人号彻底放进独立本地库（3 分钟）

MuseDesk 在同一台电脑上为不同身份建立**独立空间（各自独立本地 SQLite 数据库）**：

1. **建立两个独立空间**：比如「公司项目」和「个人副业」，分别指定不同的本地根目录（如 `~/work` 与 `~/personal`）。
2. **各绑各的模型与账号**：公司空间接公司配的账号或合规 API，个人空间接你自己的 Claude / Codex / 国产 API 订阅，不再反复退出重登。
3. **跨空间完全互不可见**：两个空间的本地全文检索、共享文档、历史会话和微信/手机通知彻底分开；在个人空间里搜索关键词，绝对不会把公司空间的上下文搜出来。同时在同一个空间内，Claude 撞限流依然可以直接切 Codex 接着写。

---

## 诚实适用边界：什么情况别选 MuseDesk？

- **只有一套个人账号、不涉及公司项目隔离**：默认单目录用官方 CLI 更省心。
- **公司安全红线要求物理机或虚拟机级隔离**：如果公司明令禁止在工作电脑上存放任何个人源码，请老老实实用两台电脑或独立虚拟机，不要靠应用层分库替代合规要求。
- **你只想用两个个人 Claude 号轮流扛 5 小时限流**：纯 MIT 开源的 `claude-swap` 更轻，不需要建多空间工作台。

---

## 延伸阅读与对比
- [Claude Code 撞上 5 小时限流，怎么切到 Codex 接着写还不丢上下文？](/zh/guides/claude-code-xianliu-qiehuan-codex)
- [MuseDesk vs cc-haha：功能全栈和双号分库隔离怎么选？](/zh/vs/cc-haha)
- [MuseDesk 常见问题（隐私、协议、iOS 现状与安装）](/zh/faq)
