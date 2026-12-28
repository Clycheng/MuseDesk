---
name: short-video-fetch
displayName: "短视频链接合规拉取"
displayNameEn: "Short-Video Compliant Fetch"
category: video
version: "1.0.0"
description: "从抖音、小红书、B站、TikTok 或 YouTube 分享口令中提取链接，通过本机开源工具链或用户自配 API 合规拉取参考视频与元数据，被限流时直接引导用户拖入本地 MP4。"
descriptionEn: "Extract short-video URLs from Douyin, Xiaohongshu, Bilibili, TikTok, or YouTube share text and download reference media + metadata via local open-source tools or user-configured API, with an explicit local MP4 drag-and-drop fallback."
---

# 短视频链接合规拉取（本机版专属）

将用户粘贴的抖音、小红书、B站、TikTok、YouTube 分享口令或链接，统一解析并落盘为标准目录结构（`ref/ref.mp4` + `ref/meta.json`），方便无缝衔接 `short-video-deconstruct` 拉片拆解与脚本复刻。

> **运行前提**：本技能依赖本机 Python 3 及开源命令行工具（`yt-dlp` / `ffmpeg`），仅适用于本地节点；云端受限无 Shell 沙盒请直接让用户上传文案、脚本或分镜图，不要尝试执行命令行下载。

## 第一步：依赖预检（必做）

首次执行前，先在技能目录下运行依赖预检命令，确认本机工具可用性：

```bash
python3 <本技能目录>/scripts/fetch_video.py --check-deps
```

- 若返回 `readyForUrlDownload: false`（缺少 `yt-dlp` 或 `ffmpeg`），立即诚实告知用户缺失项与安装命令，并**优先引导用户直接把本地 MP4 拖入对话**保存为 `ref/ref.mp4`，不要阻塞后续拆片。

## 第二步：标准合规拉取

直接把用户发的整段分享口令或链接传给脚本（脚本会自动提取 URL、识别平台、针对国内站点自动规避终端海外代理干扰）：

```bash
python3 <本技能目录>/scripts/fetch_video.py \
  --input "<粘贴用户发的整段口令或链接>" \
  --out-dir "<项目目录>/ref" \
  --browser chrome
```

常用参数：
- `--browser chrome|edge|brave|safari|none`：默认 `chrome`，读取用户本机已有浏览器登录态 Cookie；设为 `none` 则仅尝试免登录公开拉取；
- `--cookies <cookies.txt>`：显式传入用户导出的 Netscape 格式 Cookie 文件；
- `--env-file <path>`：可选读取本地 `.env` 文件（支持 `TIKHUB_API_KEY`、`DOUYIN_COOKIE`、`XHS_COOKIE`，也可通过同名环境变量注入）；
- `--use-proxy`：显式保留终端代理变量（默认对国内平台自动直连）；
- `--dry-run`：仅探测平台与元数据，不下载视频文件。

## 三级合规降级路径

1. **通道 1（用户自配 API）**：若环境变量或 `--env-file` 中配置了 `TIKHUB_API_KEY`，优先通过用户自有 API Key 拉取无水印 MP4 与基础元数据。
2. **通道 2（本机开源工具链）**：调用 `yt-dlp`（配合 `ffmpeg` 封装 MP4），依次尝试显式 `--cookies` → 环境变量 Cookie → 本机浏览器会话 Cookie → 公开免登录模式。
3. **通道 3（诚实阻断与 MP4 兜底）**：
   - 若返回 `status: "missing_tool"`、`status: "blocked_auth_or_cookies"` 或 `status: "download_failed"`，**立刻停止重试并诚实汇报原因**。
   - 向用户给出 3 个最短可行选项：
     1. **直接把参考视频 MP4 拖进对话**（最快、最稳，保存为 `ref/ref.mp4` 后立刻进入拆片）；
     2. 在本机浏览器正常打开一次目标平台刷新登录态后重试；
     3. 配置自己的 `--cookies` 文件或在本地 `.env` 中填入自备 `TIKHUB_API_KEY` 后重试。

## 合规与安全红线

- **严禁**任何反爬签名破解、验证码/滑块自动绕过或风控对抗行为。
- **严禁**在回复、日志或提交文件中回显用户的 Cookie 或 API Key 原文。
- 收到素材后优先推进交付：若拉取成功，直接衔接 `short-video-deconstruct` 输出逐镜拆解与复刻建议；若拉取被平台限流，立刻给出 MP4 拖入指引，同时可先基于用户提供的标题/文案推进脚本规划。
