#!/usr/bin/env python3
"""Deconstruct a reference short video into metadata, shot cuts, keyframes, contact sheet, and optional transcript."""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

SCENE_PTS_RE = re.compile(r"pts_time:([0-9]+(?:\.[0-9]+)?)")


def check_dependencies() -> dict[str, Any]:
    """Preflight check returning availability of required and optional local tools."""
    ffmpeg_path = shutil.which("ffmpeg") or ""
    ffprobe_path = shutil.which("ffprobe") or ""
    whisper_path = shutil.which("whisper") or ""
    has_pillow = importlib.util.find_spec("PIL") is not None

    missing_required: list[str] = []
    if not ffmpeg_path:
        missing_required.append("ffmpeg")
    if not ffprobe_path:
        missing_required.append("ffprobe")

    degradation_notes: list[str] = []
    if not whisper_path:
        degradation_notes.append(
            "whisper CLI not found (optional): speech transcription will be skipped cleanly; shot cuts and keyframes still work."
        )
    if not has_pillow:
        degradation_notes.append(
            "Pillow not installed (optional): contact_sheet.jpg will be skipped; individual frames/shot_NNN.jpg still work."
        )

    return {
        "ok": True,
        "readyForDeconstruct": len(missing_required) == 0,
        "missingRequired": missing_required,
        "deps": {
            "python3": {"available": True},
            "ffmpeg": {"available": bool(ffmpeg_path), "path": ffmpeg_path, "optional": False},
            "ffprobe": {"available": bool(ffprobe_path), "path": ffprobe_path, "optional": False},
            "whisper": {"available": bool(whisper_path), "path": whisper_path, "optional": True},
            "pillow": {"available": has_pillow, "optional": True},
        },
        "installHints": ["macOS: brew install ffmpeg", "Linux (Debian/Ubuntu): sudo apt-get install -y ffmpeg"]
        if missing_required
        else [],
        "degradationNotes": degradation_notes,
    }


def run_cmd(cmd: list[str], *, check: bool = True, timeout: int = 180) -> subprocess.CompletedProcess[str]:
    """Run an external command with bounded timeout and capture UTF-8 stdout/stderr."""
    return subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=timeout,
        check=check,
    )


def probe_video(video_path: Path) -> dict[str, Any]:
    """Return normalized ffprobe metadata for video and audio streams."""
    proc = run_cmd(
        [
            "ffprobe",
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(video_path),
        ]
    )
    raw = json.loads(proc.stdout)
    streams = raw.get("streams", [])
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if v_stream is None:
        raise ValueError(f"No video stream found in {video_path}")

    fps_raw = str(v_stream.get("r_frame_rate") or v_stream.get("avg_frame_rate") or "30/1")
    fps = 30.0
    if "/" in fps_raw:
        num_s, den_s = fps_raw.split("/", 1)
        den = float(den_s) if float(den_s) != 0 else 1.0
        fps = float(num_s) / den
    else:
        fps = float(fps_raw)

    duration = float(raw.get("format", {}).get("duration") or v_stream.get("duration") or 0.0)
    return {
        "fileName": video_path.name,
        "width": int(v_stream.get("width", 0)),
        "height": int(v_stream.get("height", 0)),
        "fpsRaw": fps_raw,
        "fps": round(fps, 3),
        "durationSec": round(duration, 3),
        "hasAudio": a_stream is not None,
        "videoCodec": v_stream.get("codec_name", ""),
        "audioCodec": a_stream.get("codec_name", "") if a_stream else "",
    }


def detect_cuts(video_path: Path, duration: float, threshold: float, max_shots: int) -> list[float]:
    """Detect shot boundaries via ffmpeg scene filter with periodic fallback and bounded count."""
    proc = run_cmd(
        [
            "ffmpeg",
            "-hide_banner",
            "-i",
            str(video_path),
            "-vf",
            f"select='gt(scene,{threshold})',showinfo",
            "-f",
            "null",
            "-",
        ],
        check=False,
    )
    cuts = [0.0]
    for match in SCENE_PTS_RE.finditer(proc.stderr):
        ts = float(match.group(1))
        if ts - cuts[-1] >= 0.45 and ts < max(duration - 0.25, 0.0):
            cuts.append(round(ts, 3))

    if len(cuts) < 3 and duration > 3.0:
        step = max(2.0, min(3.0, duration / 8.0))
        t = step
        while t < duration - 0.4:
            cuts.append(round(t, 3))
            t += step
        cuts = sorted(set(cuts))

    if max_shots > 0 and len(cuts) > max_shots:
        stride = len(cuts) / float(max_shots)
        sampled = [cuts[min(int(i * stride), len(cuts) - 1)] for i in range(max_shots)]
        cuts = sorted(set(sampled))

    return cuts


def extract_shot_frames(
    video_path: Path, cuts: list[float], duration: float, frames_dir: Path
) -> list[dict[str, Any]]:
    """Extract a midpoint frame for every detected shot interval."""
    frames_dir.mkdir(parents=True, exist_ok=True)
    shots: list[dict[str, Any]] = []
    for idx, start in enumerate(cuts):
        end = cuts[idx + 1] if idx + 1 < len(cuts) else duration
        shot_dur = max(0.0, round(end - start, 3))
        midpoint = min(duration - 0.05, start + shot_dur * 0.5) if duration > 0.1 else start
        midpoint = max(0.0, midpoint)
        frame_path = frames_dir / f"shot_{idx + 1:03d}.jpg"
        run_cmd(
            [
                "ffmpeg",
                "-y",
                "-v",
                "error",
                "-ss",
                f"{midpoint:.3f}",
                "-i",
                str(video_path),
                "-frames:v",
                "1",
                "-q:v",
                "3",
                str(frame_path),
            ],
            check=False,
            timeout=30,
        )
        shots.append(
            {
                "index": idx + 1,
                "startSec": round(start, 3),
                "endSec": round(end, 3),
                "durationSec": shot_dur,
                "sampleSec": round(midpoint, 3),
                "framePath": str(frame_path) if frame_path.exists() else "",
            }
        )
    return shots


def build_contact_sheet(shots: list[dict[str, Any]], out_path: Path, cols: int = 4) -> tuple[str, str]:
    """Assemble extracted shot frames into a labeled contact sheet; degrades cleanly if Pillow is absent."""
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        return "", "skipped_pillow_missing"

    valid = [s for s in shots if s.get("framePath") and Path(s["framePath"]).exists()]
    if not valid:
        return "", "skipped_no_frames"

    tile_w = 320
    with Image.open(valid[0]["framePath"]) as first:
        aspect = first.height / max(first.width, 1)
    tile_h = max(180, min(580, int(tile_w * aspect)))
    header_h = 28
    rows = math.ceil(len(valid) / cols)
    sheet = Image.new("RGB", (cols * tile_w, rows * (tile_h + header_h)), (18, 18, 22))
    draw = ImageDraw.Draw(sheet)

    for i, shot in enumerate(valid):
        r, c = divmod(i, cols)
        x = c * tile_w
        y = r * (tile_h + header_h)
        label = f"#{shot['index']} {shot['startSec']:.2f}s-{shot['endSec']:.2f}s ({shot['durationSec']:.2f}s)"
        draw.rectangle([x, y, x + tile_w, y + header_h], fill=(32, 34, 42))
        draw.text((x + 8, y + 6), label, fill=(245, 245, 245))
        with Image.open(shot["framePath"]) as im:
            resized = im.convert("RGB").resize((tile_w, tile_h))
            sheet.paste(resized, (x, y + header_h))

    sheet.save(out_path, quality=88)
    return str(out_path), "ok"


def run_whisper(video_path: Path, out_dir: Path, model: str) -> dict[str, Any]:
    """Transcribe speech using local whisper CLI if installed; degrades cleanly when absent."""
    whisper_bin = shutil.which("whisper")
    if not whisper_bin:
        return {
            "status": "skipped",
            "reason": "whisper binary not found (optional; install openai-whisper or supply script/subtitles manually)",
        }

    audio_wav = out_dir / "audio_16k.wav"
    proc_extract = run_cmd(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-i",
            str(video_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            str(audio_wav),
        ],
        check=False,
        timeout=60,
    )
    if proc_extract.returncode != 0 or not audio_wav.exists():
        return {"status": "skipped", "reason": "failed to extract audio track"}

    try:
        proc = run_cmd(
            [
                whisper_bin,
                str(audio_wav),
                "--model",
                model,
                "--output_dir",
                str(out_dir),
                "--output_format",
                "json",
                "--fp16",
                "False",
            ],
            check=False,
            timeout=300,
        )
    except subprocess.TimeoutExpired:
        return {"status": "skipped", "reason": "whisper transcription timed out"}

    json_path = out_dir / f"{audio_wav.stem}.json"
    if proc.returncode != 0 or not json_path.exists():
        return {"status": "error", "reason": proc.stderr[-400:].strip()}

    data = json.loads(json_path.read_text(encoding="utf-8"))
    segments = [
        {
            "startSec": round(float(seg.get("start", 0.0)), 2),
            "endSec": round(float(seg.get("end", 0.0)), 2),
            "text": str(seg.get("text", "")).strip(),
        }
        for seg in data.get("segments", [])
        if str(seg.get("text", "")).strip()
    ]
    return {
        "status": "ok",
        "language": data.get("language", ""),
        "fullText": str(data.get("text", "")).strip(),
        "segments": segments,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Analyze a local reference short video for remake planning.")
    parser.add_argument("--check-deps", action="store_true", help="Check local ffmpeg/ffprobe/whisper availability and exit")
    parser.add_argument("--video", default="", help="Path to local input MP4/MOV video file")
    parser.add_argument("--out-dir", default="", help="Output directory for frames and analysis JSON")
    parser.add_argument("--scene-threshold", type=float, default=0.25, help="FFmpeg scene cut threshold (0.05-0.8)")
    parser.add_argument("--max-shots", type=int, default=60, help="Maximum number of shot keyframes to extract")
    parser.add_argument("--whisper-model", default="base", help="Local whisper model name (default: base)")
    parser.add_argument("--skip-whisper", action="store_true", help="Skip speech transcription")
    args = parser.parse_args()

    if args.check_deps:
        print(json.dumps(check_dependencies(), ensure_ascii=False, indent=2))
        return 0

    if not args.video.strip() or not args.out_dir.strip():
        print(
            json.dumps(
                {"ok": False, "status": "invalid_input", "error": "--video and --out-dir are required"},
                ensure_ascii=False,
            )
        )
        return 1

    deps = check_dependencies()
    if not deps["readyForDeconstruct"]:
        print(
            json.dumps(
                {
                    "ok": False,
                    "status": "missing_tool",
                    "missingRequired": deps["missingRequired"],
                    "installHints": deps["installHints"],
                    "error": f"Missing required media tools: {', '.join(deps['missingRequired'])}",
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return 2

    video_path = Path(args.video).expanduser().resolve()
    if not video_path.is_file():
        print(
            json.dumps(
                {"ok": False, "status": "file_not_found", "error": f"video file not found: {video_path}"},
                ensure_ascii=False,
            )
        )
        return 1

    out_dir = Path(args.out_dir).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    meta = probe_video(video_path)
    threshold = max(0.05, min(0.8, args.scene_threshold))
    max_shots = max(1, min(200, args.max_shots))
    cuts = detect_cuts(video_path, meta["durationSec"], threshold, max_shots)
    shots = extract_shot_frames(video_path, cuts, meta["durationSec"], out_dir / "frames")
    sheet_path, sheet_status = build_contact_sheet(shots, out_dir / "contact_sheet.jpg")

    transcript: dict[str, Any] = {"status": "skipped", "reason": "disabled or no audio"}
    if meta["hasAudio"] and not args.skip_whisper:
        transcript = run_whisper(video_path, out_dir, args.whisper_model)

    report = {
        "videoPath": str(video_path),
        "meta": meta,
        "shotCount": len(shots),
        "contactSheetPath": sheet_path,
        "contactSheetStatus": sheet_status,
        "shots": shots,
        "transcript": transcript,
    }
    report_path = out_dir / "analysis.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        json.dumps(
            {
                "ok": True,
                "reportPath": str(report_path),
                "contactSheetPath": sheet_path,
                "contactSheetStatus": sheet_status,
                "shotCount": len(shots),
                "transcriptStatus": transcript.get("status", "skipped"),
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
