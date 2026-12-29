#!/usr/bin/env python3
"""Unit tests for the bundled official short-video-fetch/scripts/fetch_video.py helper."""

from __future__ import annotations

import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path

SCRIPT_PATH = (
    Path(__file__).resolve().parent.parent
    / "official_skills"
    / "short-video-fetch"
    / "scripts"
    / "fetch_video.py"
)


def load_fetch_module():
    spec = importlib.util.spec_from_file_location("musedesk_short_video_fetch", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class FakeResponse:
    def __init__(self, body: bytes, final_url: str) -> None:
        self._buf = io.BytesIO(body)
        self._final_url = final_url

    def geturl(self) -> str:
        return self._final_url

    def read(self, n: int = -1) -> bytes:
        return self._buf.read(n)

    def __enter__(self) -> "FakeResponse":
        return self

    def __exit__(self, exc_type, exc, tb) -> bool:
        return False


class FakeOpener:
    def __init__(self, responses: dict[str, FakeResponse]) -> None:
        self.responses = responses
        self.seen_urls: list[str] = []

    def open(self, req, timeout: int = 20) -> FakeResponse:
        url = req.full_url if hasattr(req, "full_url") else str(req)
        self.seen_urls.append(url)
        if url not in self.responses:
            raise OSError(f"unexpected URL requested: {url}")
        return self.responses[url]


class FetchVideoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.mod = load_fetch_module()

    def test_extract_url_and_detect_platform(self) -> None:
        share_text = "5.89 复制打开抖音，看看【测试作者的作品】 https://v.douyin.com/iRNBho6u/ 复制此链接"
        url = self.mod.extract_url(share_text)
        self.assertEqual(url, "https://v.douyin.com/iRNBho6u/")
        self.assertEqual(self.mod.detect_platform(url), "douyin")
        self.assertEqual(
            self.mod.build_douyin_share_url("https://www.douyin.com/video/7345678901234567890"),
            "https://www.iesdouyin.com/share/video/7345678901234567890/",
        )
        self.assertEqual(
            self.mod.build_douyin_share_url("https://v.douyin.com/iRNBho6u/"),
            "https://v.douyin.com/iRNBho6u/",
        )

    def test_parse_douyin_router_html_and_candidates(self) -> None:
        router = {
            "loaderData": {
                "video_(id)/page": {
                    "videoInfoRes": {
                        "item_list": [
                            {
                                "desc": "第一行标题\n第二行简介",
                                "author": {"nickname": "测试博主"},
                                "video": {
                                    "duration": 15420,
                                    "play_addr": {
                                        "url_list": [
                                            "https://aweme.snssdk.com/aweme/v1/playwm/?video_id=abc123"
                                        ]
                                    },
                                },
                            }
                        ]
                    }
                }
            }
        }
        html = f"<html><script>window._ROUTER_DATA = {json.dumps(router)}</script></html>"
        parsed = self.mod.parse_douyin_router_html(
            html,
            "https://v.douyin.com/iRNBho6u/",
            "https://www.iesdouyin.com/share/video/7345678901234567890/",
        )
        self.assertTrue(parsed["ok"])
        self.assertEqual(parsed["meta"]["title"], "第一行标题")
        self.assertEqual(parsed["meta"]["uploader"], "测试博主")
        self.assertEqual(parsed["meta"]["durationSec"], 15.42)
        self.assertEqual(parsed["meta"]["downloadedVia"], "douyin_mobile_share")
        self.assertEqual(
            parsed["candidates"][0],
            "https://aweme.snssdk.com/aweme/v1/play/?video_id=abc123",
        )
        self.assertEqual(
            parsed["candidates"][1],
            "https://aweme.snssdk.com/aweme/v1/playwm/?video_id=abc123",
        )

    def test_parse_douyin_router_html_rejects_bad_scheme_or_missing_data(self) -> None:
        self.assertFalse(self.mod.parse_douyin_router_html("<html>no router</html>", "u", "u")["ok"])
        bad_scheme_router = {
            "loaderData": {
                "p": {
                    "videoInfoRes": {
                        "item_list": [
                            {"video": {"play_addr": {"url_list": ["file:///etc/passwd"]}}}
                        ]
                    }
                }
            }
        }
        html = f"<script>window._ROUTER_DATA = {json.dumps(bad_scheme_router)}</script>"
        res = self.mod.parse_douyin_router_html(html, "https://v.douyin.com/x/", "https://v.douyin.com/x/")
        self.assertFalse(res["ok"])
        self.assertIn("non-HTTP", res["error"])

    def test_is_safe_http_url_and_redirect_handler_security(self) -> None:
        for ok_url in (
            "https://www.iesdouyin.com/share/video/123456/",
            "https://cdn.example.com:443/video.mp4",
            "http://cdn.example.com:80/video.mp4",
        ):
            self.assertTrue(self.mod.is_safe_http_url(ok_url), f"expected safe URL: {ok_url}")

        for bad_url in (
            "https://cdn.example.com:8443/video.mp4",
            "http://cdn.example.com:8080/video.mp4",
            "https://cdn.example.com:99999/video.mp4",
            "https://user:pass@cdn.example.com/video.mp4",
            "http://127.0.0.1/internal",
            "https://[::1]/internal",
            "https://[::ffff:127.0.0.1]/internal",
            "http://169.254.169.254/latest/meta-data",
            "http://100.64.0.1/internal",
            "https://10.0.0.5/internal",
            "https://192.168.1.1/admin",
            "https://localhost/admin",
            "https://localhost./admin",
            "file:///etc/passwd",
        ):
            self.assertFalse(self.mod.is_safe_http_url(bad_url), f"expected unsafe URL rejected: {bad_url}")

        handler = self.mod.SafeHttpRedirectHandler()
        orig = urllib.request.Request("https://www.iesdouyin.com/share/video/123456/")
        for bad_redir in (
            "https://cdn.example.com:8443/video.mp4",
            "http://cdn.example.com:8080/video.mp4",
            "http://127.0.0.1/admin",
            "file:///etc/passwd",
        ):
            with self.assertRaises(urllib.error.URLError):
                handler.redirect_request(orig, None, 302, "Found", {}, bad_redir)

        allowed = handler.redirect_request(orig, None, 302, "Found", {}, "https://cdn.example.com/v2.mp4")
        self.assertIsNotNone(allowed)
        self.assertEqual(allowed.full_url, "https://cdn.example.com/v2.mp4")

    def test_try_douyin_mobile_share_dry_run_and_download(self) -> None:
        router = {
            "loaderData": {
                "p": {
                    "videoInfoRes": {
                        "item_list": [
                            {
                                "desc": "零Cookie测试视频",
                                "author": {"nickname": "Tester"},
                                "video": {
                                    "duration": 8000,
                                    "play_addr": {
                                        "url_list": ["https://cdn.example.com/aweme/v1/playwm/?v=1"]
                                    },
                                },
                            }
                        ]
                    }
                }
            }
        }
        html_bytes = f"<script>window._ROUTER_DATA = {json.dumps(router)}</script>".encode("utf-8")
        share_url = "https://www.iesdouyin.com/share/video/123456/"
        nwm_url = "https://cdn.example.com/aweme/v1/play/?v=1"

        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            # Dry-run must return metadata without downloading MP4
            opener_dry = FakeOpener({share_url: FakeResponse(html_bytes, share_url)})
            res_dry = self.mod.try_douyin_mobile_share(
                "https://www.douyin.com/video/123456",
                out_dir,
                dry_run=True,
                use_proxy=False,
                opener=opener_dry,
            )
            self.assertTrue(res_dry["ok"])
            self.assertTrue(res_dry["dryRun"])
            self.assertEqual(res_dry["meta"]["title"], "零Cookie测试视频")
            self.assertFalse((out_dir / "ref.mp4").exists())

            # Real download writes ref.mp4 + meta.json
            opener_dl = FakeOpener(
                {
                    share_url: FakeResponse(html_bytes, share_url),
                    nwm_url: FakeResponse(b"\x00" * 2048, nwm_url),
                }
            )
            res_dl = self.mod.try_douyin_mobile_share(
                "https://www.douyin.com/video/123456",
                out_dir,
                dry_run=False,
                use_proxy=False,
                opener=opener_dl,
            )
            self.assertTrue(res_dl["ok"])
            self.assertFalse(res_dl["dryRun"])
            self.assertTrue((out_dir / "ref.mp4").is_file())
            self.assertFalse((out_dir / "ref.mp4.part").exists())
            self.assertTrue((out_dir / "meta.json").is_file())

        # Truncated/tiny download must not leave ref.mp4 or ref.mp4.part behind
        with tempfile.TemporaryDirectory() as tmp_fail:
            fail_dir = Path(tmp_fail)
            opener_tiny = FakeOpener(
                {
                    share_url: FakeResponse(html_bytes, share_url),
                    nwm_url: FakeResponse(b"tiny", nwm_url),
                    "https://cdn.example.com/aweme/v1/playwm/?v=1": FakeResponse(b"tiny", nwm_url),
                }
            )
            res_tiny = self.mod.try_douyin_mobile_share(
                "https://www.douyin.com/video/123456",
                fail_dir,
                dry_run=False,
                use_proxy=False,
                opener=opener_tiny,
            )
            self.assertFalse(res_tiny["ok"])
            self.assertFalse((fail_dir / "ref.mp4").exists())
            self.assertFalse((fail_dir / "ref.mp4.part").exists())

    def test_cli_check_deps_and_invalid_dry_run_input(self) -> None:
        env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
        proc = subprocess.run(
            [sys.executable, str(SCRIPT_PATH), "--check-deps"],
            capture_output=True,
            text=True,
            check=False,
            env=env,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["ok"])

        with tempfile.TemporaryDirectory() as tmp:
            bad_proc = subprocess.run(
                [sys.executable, str(SCRIPT_PATH), "--input", "no url here", "--out-dir", tmp, "--dry-run"],
                capture_output=True,
                text=True,
                check=False,
                env=env,
            )
            self.assertEqual(bad_proc.returncode, 1)
            bad_json = json.loads(bad_proc.stdout)
            self.assertEqual(bad_json["status"], "invalid_input")


if __name__ == "__main__":
    unittest.main()
