---
slug: claude-code-neicun-xielou-cipan-baozha
locale: zh-CN
canonicalPath: /zh/guides/claude-code-neicun-xielou-cipan-baozha
alternatePath: /guides/claude-code-memory-leak-disk-bloat-fix
title: "Claude Code 吃爆内存、10GB 缓存炸盘、启动越来越慢怎么治？（2026 实测清理指南）"
description: "针对 Claude Code 10GB vm_bundles 膨胀（#22543）、长跑内存泄漏 OOM（#4953）与 .claude.json 拖慢启动（#5024），提供先查后删的免费安全清理命令、Node 内存上限配置与本地分库自动清理方案。"
primaryQuery: "claude code 内存泄漏 缓存10G 清理"
schemaTypes: ["TechArticle", "HowTo", "BreadcrumbList"]
painEvidence: ["PAIN-17", "PAIN-18", "PAIN-19"]
lastModified: "2026-12-30"
---

# Claude Code 吃爆内存、10GB 缓存炸盘、启动越来越慢怎么治？

遇到 Claude Code 拖卡电脑、磁盘报警或启动变慢，先别盲删整个 `~/.claude` 目录，按顺序查三处真凶：**10 GB 级 `vm_bundles` 与客户端缓存、持续变胖的 `~/.claude.json` 单文件历史、以及没设堆上限的 Node.js 进程内存**。先测占用再只清可重建缓存，并加上 `NODE_OPTIONS` 内存天花板，几分钟就能把机器救回来。

---

## 为什么越用越卡，甚至直接把电脑跑死？（社区实锤根因）

这三个问题在 `anthropics/claude-code` 公开 Issue 里已经被上百位重度用户反复复现：

1. **`vm_bundles` 悄悄长到 10 GB 且从不自动清理**：[anthropics/claude-code#22543](https://github.com/anthropics/claude-code/issues/22543)（**+280 赞 / 89 评**）实测 `vm_bundles/.../rootfs.img` 一路涨到 **10 GB**；删掉 `vm_bundles`、`Cache` 和 `Code Cache` 后，占用从 **11 GB 直接掉到 639 MB**，响应速度立刻快了约 75%，但过几天又会重新长回来。
2. **连续写代码半小时到一小时内存泄漏 OOM**：[anthropics/claude-code#4953](https://github.com/anthropics/claude-code/issues/4953)（**+80 赞 / 98 评**）记录了长会话期间进程一路吃掉超过 **120 GB 内存**直到被系统 OOM Killer 强杀的情况。
3. **单一 `~/.claude.json` 越滚越大拖慢启动**：[anthropics/claude-code#5024](https://github.com/anthropics/claude-code/issues/5024)（**+50 赞 / 55 评**）指出每个项目的记录都往同一个 JSON 文件里堆，涨到几百 MB 后没有自动清理，每次开终端都要卡好几秒。

---

## 4 种治本与应急方案客观对比

| 方案 | 能清掉 10 GB 膨胀缓存？ | 能防内存泄漏拖死整机？ | 重启进程后能接着刚才的上下文写？ | 维护成本 | 适合谁 |
| :--- | :---: | :---: | :---: | :--- | :--- |
| **1. 手工终端排查与清理（免费 DIY）** | 临时见效（几天后会再涨） | 仅在手动杀进程时生效 | 不能——杀进程就丢当前线程现场 | 高（靠记着清） | 磁盘刚报警、先应急救火 |
| **2. `NODE_OPTIONS` 堆上限 + 定时清理脚本（免费 DIY）** | 能（定时清日志与提醒） | 能（撞上限先崩单进程，不拖死整机） | 部分——撞上限重启后仍要重新交代现场 | 中（自己维护脚本） | 习惯自己写 shell + cron 的终端党 |
| **3. 勤敲 `/clear` + 定时重开会话** | 不能（`vm_bundles` 照涨） | 缓解单次长跑泄漏 | 不能——清完还得重新喂上下文 | 中（打断心流） | 每次任务都很短的轻度使用 |
| **4. 独立分库 + 自动清缓存本地工作台（MuseDesk）** | 能（后台定时巡检清理） | 能（自动回收卡死/僵尸进程） | 能——本地 SQLite 会话索引独立于单次 CLI 进程 | 低（开箱运行） | 每天跑多小时长任务、混用多模型的开发者 |

---

## 零依赖免费实操：先查后删，4 步安全瘦身（不装任何软件）

**安全原则**：永远先用只读命令看体积，再备份配置，最后只删可重建缓存目录。**千万不要直接 `rm -rf ~/.claude`**，否则登录态、MCP 配置和项目规则全丢。

### 第一步：摸清到底是哪块吃掉了硬盘
在 macOS 或 Linux / WSL 终端运行以下只读诊断命令：

```bash
# 1. 看 ~/.claude.json 和 CLI 配置目录大小
ls -lh ~/.claude.json 2>/dev/null || true
du -sh ~/.claude ~/.claude/projects ~/.claude/debug ~/.claude/file-history 2>/dev/null || true

# 2. macOS 桌面端 vm_bundles 与 Electron 缓存
du -sh ~/Library/Application\ Support/Claude/vm_bundles \
       ~/Library/Application\ Support/Claude/Cache \
       ~/Library/Application\ Support/Claude/Code\ Cache 2>/dev/null || true

# 3. Linux 常见缓存路径
du -sh ~/.config/Claude/Cache ~/.cache/claude* 2>/dev/null || true
```

### 第二步：退出客户端后，只删可自动重建的缓存目录
先完全退出 Claude Desktop 并关掉正在运行的 Claude Code 终端，再执行：

```bash
# macOS：清理可重建的 10GB 级 vm_bundles 与渲染缓存（不碰源码和项目）
rm -rf ~/Library/Application\ Support/Claude/vm_bundles \
       ~/Library/Application\ Support/Claude/Cache \
       ~/Library/Application\ Support/Claude/Code\ Cache

# 清理 7 天前的旧调试日志（保留最近 7 天便于排查）
find ~/.claude/debug -type f -mtime +7 -delete 2>/dev/null || true
```

如果第一步看到 `~/.claude.json` 已经涨到几十上百 MB，先备份一份再检查键名清理废弃项目记录：

```bash
cp ~/.claude.json ~/.claude.json.bak.$(date +%Y%m%d)
jq 'keys' ~/.claude.json
```

### 第三步：给 Node 设内存上限，并学会 1 秒揪出残留进程
把下面这行加进 `~/.zshrc` 或 `~/.bashrc`（32 GB 以上内存可把 `4096` 调成 `6144`），宁可让单次泄漏的 CLI 触发上限退出，也别让整台电脑卡死强重启：

```bash
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=4096"
```

风扇狂转时，用这行命令按内存占用倒序查看活着的 Agent 进程：

```bash
ps aux | grep -iE "claude|codex" | grep -v grep | sort -k4 -nr | head -n 15
```

### 第四步：配一个每周自动清理旧日志与超标提醒脚本（可选）
把下面脚本存成 `~/bin/claude-hygiene.sh`，丢进 `crontab -e` 每周跑一次：

```bash
#!/usr/bin/env bash
set -euo pipefail
find "$HOME/.claude/debug" -type f -mtime +7 -delete 2>/dev/null || true
CACHE_KB=$(du -sk "$HOME/Library/Application Support/Claude/vm_bundles" 2>/dev/null | awk '{print $1}' || echo 0)
if [ "${CACHE_KB:-0}" -gt 2097152 ]; then
  echo "提醒：Claude vm_bundles 已超过 2 GB（约 $((CACHE_KB / 1024)) MB），建议退出桌面端清理。"
fi
```

### 纯手工清理为什么还是治标不治本？
加了 `NODE_OPTIONS` 确实保住了系统不卡死，但**进程一撞内存上限挂掉，你写了两个小时的对话现场就断了**——重开终端要么从头再喂背景，要么手工切去 Codex 复制日志。

---

## 用 MuseDesk 自动清缓存、重启进程不丢现场（3 分钟）

MuseDesk 在本机跑一个约 **17 MB** 的轻量 Go 宿主机程序（macOS / Linux 预编译包已上架 [GitHub Releases](https://github.com/Clycheng/MuseDesk/releases)；Windows 目前通过 WSL2 运行，Tauri 2 签名版 `.exe`/`.dmg` 桌面安装包准备中），从结构上把“存记录”和“跑进程”拆开：

1. **按空间分库存 SQLite，告别单一大 JSON 拖慢启动**：每个独立空间维护自己的本地 SQLite FTS5 索引，跑几百轮对话后依然毫秒级检索，也不会把公司和个人项目混在一起。
2. **后台定时自动清缓存并回收僵尸进程**：针对膨胀临时缓存与残留子进程做自动巡检清理，不碰你的 Git 仓库源码和本地会话库。
3. **进程回收或撞限流换模型，现场直接续上**：因为历史和关键决定存在本地工作台库里，重启吃爆内存的 CLI 进程（或者直接同对话切到 Codex / 国产 API），新进程直接读取关键轮次接着写。

---

## 诚实适用边界：什么情况别装 MuseDesk？

- **几个月才碰到一次磁盘报警，平时用得不多**：上面两行 `du` + `rm` 30 秒就搞定，没必要多装一层本地工作台。
- **单工具单账号、习惯自己写 10 行 cron 脚本维护环境**：纯终端 DIY 更轻、零额外依赖。
- **只用 Windows 本机且不想走 WSL2**：建议等我们的签名版原生 Windows 桌面端 `.exe` 正式发包后再试用。协议方面也提前说明：MuseDesk 源码公开，采用 **PolyForm Noncommercial 1.0.0**（非 OSI 开源），个人与非商用自带账号免费，商业团队需商业授权。

---

## 延伸阅读与实证对比
- [Claude Code 撞上 5 小时限流，怎么切到 Codex 接着写还不丢上下文？](/zh/guides/claude-code-xianliu-qiehuan-codex)
- [一台电脑同时跑公司项目和个人副业：怎么防 Claude Code 串记忆、混 Git 身份？](/zh/guides/yiji-duozhanghao-claude-code-geli)
- [MuseDesk vs cc-haha 实测对比：Electron C 盘膨胀与双号分库隔离差异](/zh/vs/cc-haha)
- [MuseDesk 常见问题（本地隐私、协议与下载现状）](/zh/faq)
