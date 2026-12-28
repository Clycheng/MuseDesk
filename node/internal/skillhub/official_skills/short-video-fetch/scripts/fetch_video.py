#!/usr/bin/env python3
"""Extract short-video URLs from share text and download via compliant open-source / API paths.

Supported compliant paths (zero anti-bot or CAPTCHA bypass):
  1. Optional user-configured TikHub API key (TIKHUB_API_KEY via env or --env-file)
  2. Local open-source yt-dlp with explicit --cookies, env cookie, local browser profile, or public access
  3. Explicit structured fallback asking the user to drop/provide a local MP4 as ref/ref.mp4
"""

from __future__ import annotations

import argparse
import json
import os
import platform as py_platform
import re
import shutil
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

URL_RE = re.compile(r"https?://[^\s<>\"'\]）)，。！!？?]+")
DOMESTIC_PLATFORMS = {"douyin", "xiaohongshu", "bilibili"}
MP4_FALLBACK_HINT = (
    "Ask the user to drag-and-drop or provide the local MP4 directly as ref/ref.mp4, "
    "then continue with short-video-deconstruct."
)


def load_env_file(path_str: str) -> dict[str, str]:
    """Parse simple KEY=VALUE lines from an optional local .env file without shell execution."""
    if not path_str:
        return {}
    path = Path(path_str).expanduser()
    env: dict[str, str] = {}
    if not path.is_file():
        return env
    for raw_line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip("\"'")
        if key:
            env[key] = val
    return env


def resolve_env_file(explicit_path: str) -> str:
    """Resolve optional .env path from CLI arg, MUSEDESK_VIDEO_ENV_FILE, or current working dir."""
    if explicit_path:
        return explicit_path
    from_env = os.environ.get("MUSEDESK_VIDEO_ENV_FILE", "").strip()
    if from_env:
        return from_env
    cwd_env = Path.cwd() / ".env"
    if cwd_env.is_file():
        return str(cwd_env)
    return ""


def check_dependencies(env_file: str) -> dict[str, Any]:
    """Preflight check returning availability of local CLI dependencies and optional env keys."""
    file_env = load_env_file(resolve_env_file(env_file))
    ytdlp_path = shutil.which("yt-dlp") or ""
    ffmpeg_path = shutil.which("ffmpeg") or ""
    ffprobe_path = shutil.which("ffprobe") or ""

    has_tikhub = bool(os.environ.get("TIKHUB_API_KEY") or file_env.get("TIKHUB_API_KEY"))
    has_douyin_cookie = bool(os.environ.get("DOUYIN_COOKIE") or file_env.get("DOUYIN_COOKIE"))
    has_xhs_cookie = bool(os.environ.get("XHS_COOKIE") or file_env.get("XHS_COOKIE"))

    missing: list[str] = []
    if not ytdlp_path:
        missing.append("yt-dlp")
    if not ffmpeg_path:
        missing.append("ffmpeg")

    ready = bool(ytdlp_path) or has_tikhub
    install_hints: list[str] = []
    if missing:
        install_hints.append("macOS: brew install yt-dlp ffmpeg")
        install_hints.append("Cross-platform Python: pip install yt-dlp (and install ffmpeg in PATH)")
        install_hints.append(MP4_FALLBACK_HINT)

    return {
        "ok": True,
        "readyForUrlDownload": ready,
        "missing": missing,
        "deps": {
            "python3": {"available": True},
            "yt-dlp": {"available": bool(ytdlp_path), "path": ytdlp_path},
            "ffmpeg": {"available": bool(ffmpeg_path), "path": ffmpeg_path},
            "ffprobe": {"available": bool(ffprobe_path), "path": ffprobe_path},
        },
        "optionalEnvConfigured": {
            "TIKHUB_API_KEY": has_tikhub,
            "DOUYIN_COOKIE": has_douyin_cookie,
            "XHS_COOKIE": has_xhs_cookie,
        },
        "installHints": install_hints,
        "fallback": MP4_FALLBACK_HINT,
    }


def extract_url(raw_input: str) -> str:
    """Extract the first HTTP(S) URL from pasted share text."""
    match = URL_RE.search(raw_input.strip())
    if not match:
        return ""
    return match.group(0).rstrip(".,;:!?)}]>】」』")


def detect_platform(url: str) -> str:
    """Classify the target short-video platform from URL hostname."""
    host = urllib.parse.urlparse(url).netloc.lower()
    if any(k in host for k in ("douyin.com", "iesdouyin.com")):
        return "douyin"
    if any(k in host for k in ("xiaohongshu.com", "xhslink.com")):
        return "xiaohongshu"
    if any(k in host for k in ("tiktok.com", "vm.tiktok.com")):
        return "tiktok"
    if any(k in host for k in ("bilibili.com", "b23.tv")):
        return "bilibili"
    if any(k in host for k in ("youtube.com", "youtu.be")):
        return "youtube"
    return "generic"


def build_subprocess_env(platform_name: str, use_proxy: bool) -> dict[str, str]:
    """Strip overseas proxy variables for domestic CN platforms unless explicitly requested."""
    env = dict(os.environ)
    if platform_name in DOMESTIC_PLATFORMS and not use_proxy:
        for key in ("http_proxy", "https_proxy", "all_proxy", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"):
            env.pop(key, None)
    return env


def discover_chrome_profiles() -> list[str]:
    """Return local Chrome profile names containing a Cookies database when available."""
    sys_name = py_platform.system().lower()
    if sys_name == "darwin":
        base = Path.home() / "Library" / "Application Support" / "Google" / "Chrome"
    elif sys_name == "linux":
        base = Path.home() / ".config" / "google-chrome"
    else:
        return ["Default"]

    if not base.is_dir():
        return ["Default"]
    profiles: list[str] = []
    for entry in sorted(base.iterdir()):
        if not entry.is_dir():
            continue
        if entry.name == "Default" or entry.name.startswith("Profile "):
            if (entry / "Cookies").is_file():
                profiles.append(entry.name)
    return profiles or ["Default"]


def run_cmd(cmd: list[str], *, timeout: int = 120, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    """Run a local subprocess with bounded timeout."""
    return subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=timeout,
        env=env,
        check=False,
    )


def try_tikhub_api(url: str, platform_name: str, api_key: str, out_dir: Path, dry_run: bool) -> dict[str, Any] | None:
    """Optional Tier-1 path: call user's configured TikHub API key for Douyin/XHS/TikTok."""
    if not api_key or platform_name not in ("douyin", "xiaohongshu", "tiktok"):
        return None
    endpoint = f"https://api.tikhub.io/api/v1/hybrid/video_data?url={urllib.parse.quote(url, safe='')}&minimal=false"
    req = urllib.request.Request(
        endpoint,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            "User-Agent": "MuseDeskShortVideoFetch/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        return {"ok": False, "via": "tikhub_api", "error": str(exc)}

    data = payload.get("data") or {}
    video_data = data.get("video_data") or {}
    dl_url = (
        video_data.get("nwm_video_url_HQ")
        or video_data.get("nwm_video_url")
        or video_data.get("wm_video_url")
        or ""
    )
    if not dl_url:
        return {"ok": False, "via": "tikhub_api", "error": "API response did not contain a playable video URL"}
    parsed_dl = urllib.parse.urlparse(dl_url)
    if parsed_dl.scheme not in ("http", "https") or not parsed_dl.netloc:
        return {"ok": False, "via": "tikhub_api", "error": f"Blocked non-HTTP(S) download URL scheme: {parsed_dl.scheme!r}"}

    raw_dur = float(data.get("duration") or 0)
    meta = {
        "platform": platform_name,
        "sourceUrl": url,
        "canonicalUrl": data.get("url") or url,
        "title": data.get("desc") or data.get("title") or "",
        "uploader": (data.get("author") or {}).get("nickname", ""),
        "durationSec": round(raw_dur / 1000.0, 2) if raw_dur > 1000 else raw_dur,
        "description": data.get("desc") or "",
        "downloadedVia": "tikhub_api",
    }
    if dry_run:
        return {"ok": True, "dryRun": True, "meta": meta}

    target_mp4 = out_dir / "ref.mp4"
    vid_req = urllib.request.Request(dl_url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(vid_req, timeout=90) as resp, target_mp4.open("wb") as fh:
            shutil.copyfileobj(resp, fh)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return {"ok": False, "via": "tikhub_api", "error": str(exc)}

    meta["videoPath"] = str(target_mp4)
    (out_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "meta": meta}


def build_fallback_steps(platform_name: str, missing_ytdlp: bool) -> list[str]:
    """Return clear, compliant next steps with explicit local MP4 drag-and-drop fallback."""
    steps: list[str] = [
        "1. Fastest option: drag-and-drop or upload the local MP4 directly into chat and save it as ref/ref.mp4, then run short-video-deconstruct.",
    ]
    if missing_ytdlp:
        steps.append("2. Install local open-source tools: brew install yt-dlp ffmpeg (or pip install yt-dlp).")
    else:
        steps.append(
            f"2. Open the {platform_name} website once in your local browser to refresh your own logged-in session, then retry."
        )
    steps.append(
        "3. Or provide a Netscape --cookies file / configure TIKHUB_API_KEY or platform cookie in your local .env file."
    )
    return steps


def try_ytdlp(
    url: str,
    platform_name: str,
    out_dir: Path,
    browser: str,
    cookies_file: str,
    raw_cookie_header: str,
    dry_run: bool,
    env: dict[str, str],
) -> dict[str, Any]:
    """Tier-2 open-source path: run yt-dlp with cookies.txt, env cookie header, or local browser cookies."""
    ytdlp_bin = shutil.which("yt-dlp")
    if not ytdlp_bin:
        return {
            "ok": False,
            "status": "missing_tool",
            "platform": platform_name,
            "sourceUrl": url,
            "error": "yt-dlp is not installed in PATH",
            "fallback": MP4_FALLBACK_HINT,
            "nextSteps": build_fallback_steps(platform_name, missing_ytdlp=True),
        }

    auth_attempts: list[tuple[str, list[str]]] = []
    if cookies_file:
        auth_attempts.append(("yt-dlp(cookies_file)", ["--cookies", cookies_file]))
    if raw_cookie_header:
        auth_attempts.append(("yt-dlp(env_cookie_header)", ["--add-header", f"Cookie: {raw_cookie_header}"]))
    if browser == "chrome":
        for prof in discover_chrome_profiles():
            auth_attempts.append((f"yt-dlp(chrome:{prof})", ["--cookies-from-browser", f"chrome:{prof}"]))
    elif browser and browser != "none":
        auth_attempts.append((f"yt-dlp({browser})", ["--cookies-from-browser", browser]))

    if platform_name not in ("douyin",) or not auth_attempts:
        auth_attempts.append(("yt-dlp(no_cookies)", []))

    last_err = ""
    for label, auth_args in auth_attempts:
        if dry_run:
            cmd = [ytdlp_bin, *auth_args, "--skip-download", "--dump-single-json", url]
        else:
            out_tmpl = str(out_dir / "ref.%(ext)s")
            cmd = [
                ytdlp_bin,
                *auth_args,
                "-f",
                "bv*+ba/b",
                "--merge-output-format",
                "mp4",
                "--write-info-json",
                "-o",
                out_tmpl,
                url,
            ]
        try:
            proc = run_cmd(cmd, timeout=90, env=env)
        except subprocess.TimeoutExpired:
            last_err = f"{label} timed out (if using --cookies-from-browser, check OS keychain prompt)"
            continue

        if proc.returncode == 0:
            info: dict[str, Any] = {}
            if dry_run and proc.stdout.strip():
                try:
                    info = json.loads(proc.stdout.splitlines()[-1])
                except json.JSONDecodeError:
                    info = {}
            else:
                info_json = out_dir / "ref.info.json"
                if info_json.is_file():
                    try:
                        info = json.loads(info_json.read_text(encoding="utf-8"))
                    except json.JSONDecodeError:
                        info = {}

            mp4_path = out_dir / "ref.mp4"
            if not dry_run and not mp4_path.is_file():
                vid_candidates = [
                    p
                    for p in sorted(out_dir.glob("ref.*"))
                    if p.suffix.lower() in (".mp4", ".mov", ".mkv", ".webm")
                ]
                if vid_candidates:
                    mp4_path = vid_candidates[0]

            meta = {
                "platform": platform_name,
                "sourceUrl": url,
                "canonicalUrl": info.get("webpage_url") or url,
                "title": info.get("title") or "",
                "uploader": info.get("uploader") or info.get("channel") or "",
                "durationSec": info.get("duration") or 0,
                "description": info.get("description") or "",
                "downloadedVia": label,
                "videoPath": str(mp4_path) if not dry_run and mp4_path.is_file() else "",
            }
            if not dry_run:
                (out_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
            return {"ok": True, "dryRun": dry_run, "meta": meta}

        last_err = (proc.stderr or proc.stdout).strip()[-500:]

    needs_cookies = any(
        hint in last_err.lower()
        for hint in ("fresh cookies", "403", "forbidden", "login", "captcha", "verify", "unsupported url", "rate")
    )
    return {
        "ok": False,
        "status": "blocked_auth_or_cookies" if needs_cookies else "download_failed",
        "platform": platform_name,
        "sourceUrl": url,
        "tried": [label for label, _ in auth_attempts],
        "error": last_err,
        "fallback": MP4_FALLBACK_HINT,
        "nextSteps": build_fallback_steps(platform_name, missing_ytdlp=False),
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Fetch a short video from pasted share text into a standard ref/ directory."
    )
    parser.add_argument("--check-deps", action="store_true", help="Check local yt-dlp/ffmpeg availability and exit")
    parser.add_argument("--input", default="", help="Raw pasted share text or direct video URL")
    parser.add_argument("--out-dir", default="", help="Destination ref/ directory")
    parser.add_argument(
        "--browser",
        default="chrome",
        choices=["chrome", "edge", "brave", "safari", "none"],
        help="Browser to read local session cookies from",
    )
    parser.add_argument("--cookies", default="", help="Optional Netscape cookies.txt file path")
    parser.add_argument("--env-file", default="", help="Optional .env file containing API keys or cookies")
    parser.add_argument("--use-proxy", action="store_true", help="Keep terminal HTTP(S)_PROXY even for domestic CN platforms")
    parser.add_argument("--dry-run", action="store_true", help="Probe metadata without downloading the media file")
    args = parser.parse_args()

    if args.check_deps:
        print(json.dumps(check_dependencies(args.env_file), ensure_ascii=False, indent=2))
        return 0

    if not args.input.strip():
        print(json.dumps({"ok": False, "status": "invalid_input", "error": "--input is required"}, ensure_ascii=False))
        return 1
    if not args.out_dir.strip():
        print(json.dumps({"ok": False, "status": "invalid_input", "error": "--out-dir is required"}, ensure_ascii=False))
        return 1

    url = extract_url(args.input)
    if not url:
        print(
            json.dumps(
                {
                    "ok": False,
                    "status": "invalid_input",
                    "error": "No HTTP(S) URL found in --input",
                    "fallback": MP4_FALLBACK_HINT,
                },
                ensure_ascii=False,
            )
        )
        return 1

    platform_name = detect_platform(url)
    out_dir = Path(args.out_dir).expanduser().resolve()
    if not args.dry_run:
        out_dir.mkdir(parents=True, exist_ok=True)

    file_env = load_env_file(resolve_env_file(args.env_file))
    tikhub_key = os.environ.get("TIKHUB_API_KEY") or file_env.get("TIKHUB_API_KEY", "")
    douyin_cookie = os.environ.get("DOUYIN_COOKIE") or file_env.get("DOUYIN_COOKIE", "")
    xhs_cookie = os.environ.get("XHS_COOKIE") or file_env.get("XHS_COOKIE", "")
    sub_env = build_subprocess_env(platform_name, args.use_proxy)

    if tikhub_key:
        api_res = try_tikhub_api(url, platform_name, tikhub_key, out_dir, args.dry_run)
        if api_res and api_res.get("ok"):
            print(json.dumps(api_res, ensure_ascii=False, indent=2))
            return 0

    raw_cookie = douyin_cookie if platform_name == "douyin" else (xhs_cookie if platform_name == "xiaohongshu" else "")
    res = try_ytdlp(url, platform_name, out_dir, args.browser, args.cookies, raw_cookie, args.dry_run, sub_env)
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res.get("ok") else 2


if __name__ == "__main__":
    raise SystemExit(main())
