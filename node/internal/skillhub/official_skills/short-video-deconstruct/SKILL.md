---
name: short-video-deconstruct
displayName: "爆款短视频逐镜拉片与拆解"
displayNameEn: "Short-Video Frame Deconstruction"
category: video
version: "1.0.0"
description: "基于本机 ffprobe/ffmpeg 对参考短视频执行镜头切分、关键帧抽取、拼图总览与可选语音转写，输出可复刻的分镜节奏表与素材采购单。"
descriptionEn: "Deconstruct reference short videos locally with ffprobe/ffmpeg into shot boundaries, midpoint keyframes, contact sheets, and optional speech transcripts for structured remake planning."
---

# 爆款短视频逐镜拉片与拆解（本机版专属）

将本地参考视频（来自用户拖入的 MP4 或 `short-video-fetch` 拉取的 `ref/ref.mp4`）拆解为结构化元信息、镜头切点、关键帧截图、拼图总览（`contact_sheet.jpg`）与可选语音转写，并进一步提炼出可直接复刻的爆款公式与分镜表。

> **运行前提**：本技能依赖本机 `python3` 与 `ffmpeg` / `ffprobe`（`whisper` 与 `Pillow` 为可选项，缺失时自动平滑降级）。云端受限无 Shell 沙盒请改为基于用户提供的文案/截图做纯文本结构分析。

## 第一步：依赖预检（必做）

```bash
python3 <本技能目录>/scripts/analyze_video.py --check-deps
```

- 必须具备 `ffmpeg` 与 `ffprobe`；若缺失，先告知安装方法（如 `brew install ffmpeg`），同时可先基于用户提供的字幕或口播稿做文字版拆解。
- 若 `whisper` 未安装，脚本仍可完整提取所有镜头切点与关键帧，并在 `analysis.json` 中诚实标记 `transcript.status: "skipped"`，严禁凭空编造逐字口播稿。
- 若 `Pillow` 未安装，跳过总览拼图生成，保留 `frames/shot_NNN.jpg` 单帧文件供逐张查看。

## 第二步：执行镜头拆解脚本

```bash
python3 <本技能目录>/scripts/analyze_video.py \
  --video "<参考视频路径，例如 ref/ref.mp4>" \
  --out-dir "<输出目录，例如 analysis>" \
  --scene-threshold 0.25
```

常用参数：
- `--scene-threshold <float>`：镜头切换敏感度（`0.05`~`0.8`，默认 `0.25`；快剪调小、缓推镜调大）；
- `--max-shots <int>`：最大抽帧镜头上限（默认 `60`，避免超长视频占用过多磁盘）；
- `--whisper-model <name>`：可选本地 Whisper 模型（默认 `base`）；
- `--skip-whisper`：跳过本地语音转写，极速出图。

## 第三步：标准拉片交付结构

读取生成的 `analysis.json`、查看 `contact_sheet.jpg`（或 `frames/shot_*.jpg`）后，按以下 4 块输出交付文档：

1. **基础参数与节奏画像**：画幅比例、总时长、总镜头数、平均单镜时长、剪辑节奏特征（快切 / 叙事 / 口播）。
2. **黄金 3 秒钩子拆解**：第 1–2 个镜头的视觉冲击、字幕/花字设计、第一句口播悬念或痛点切入。
3. **逐镜分镜表（Markdown 表格）**：列明「镜号 | 起止时间 | 时长 | 画面构图与动作 | 字幕/花字 | 口播/音效 | 情绪功能」。
4. **复刻公式与素材采购单**：提炼 3–5 步可套用结构，并列出套用到用户新产品/主题时需要补拍或替换的画面素材清单。

## 质量与真实性红线

- 所有时长、镜头数、分辨率与画面描述必须来自真实 `analysis.json` 与抽帧图片，严禁臆造不存在的镜头。
- 未成功运行 `whisper` 且用户未提供口播文稿时，明确标注「未转写，待补充口播/字幕」，不编造台词。
