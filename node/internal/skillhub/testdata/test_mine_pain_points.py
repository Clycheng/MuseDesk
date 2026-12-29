import importlib.util
import io
import json
import pathlib
import sys
import unittest
import urllib.error
import urllib.request
from contextlib import redirect_stdout

SCRIPT_PATH = (
    pathlib.Path(__file__).resolve().parent.parent
    / "official_skills"
    / "market-pain-miner"
    / "scripts"
    / "mine_pain_points.py"
)

SPEC = importlib.util.spec_from_file_location("mine_pain_points", SCRIPT_PATH)
assert SPEC and SPEC.loader
MOD = importlib.util.module_from_spec(SPEC)
sys.modules["mine_pain_points"] = MOD
SPEC.loader.exec_module(MOD)


HN_FIXTURE = {
    "hits": [
        {
            "objectID": "41234567",
            "author": "alice_founder",
            "created_at": "2026-12-20T10:15:00Z",
            "story_title": "Ask HN: Invoice tools?",
            "comment_text": "We are paying $199/mo and looking for an alternative to LegacyERP because the pricing doubled.<p>Need simple CSV export.</p>",
        },
        {
            "objectID": "41234568",
            "author": "bob_ops",
            "created_at": "2026-12-21T08:00:00Z",
            "title": "Show HN: Manual workaround",
            "story_text": "Every week I spend 4 hours manually copying rows into Excel as a workaround. " + ("detail " * 80),
        },
    ]
}

GITHUB_FIXTURE = {
    "items": [
        {
            "id": 9001,
            "title": "Export crashes on multi-currency invoices",
            "body": "Our finance team hits a crash and lost data every Friday. Willing to pay for a hosted fix.",
            "html_url": "https://github.com/example/invoicer/issues/9001",
            "created_at": "2026-12-18T12:00:00Z",
            "user": {"login": "carol_cfo"},
        },
        {
            "id": 9002,
            "title": "Nice to have dark icon",
            "body": "Would look prettier on macOS dock.",
            "html_url": "https://github.com/example/invoicer/issues/9002",
            "created_at": "2026-12-19T12:00:00Z",
            "user": {"login": "dan_ui"},
        },
    ]
}

APPSTORE_FIXTURE = {
    "feed": {
        "entry": [
            {
                "id": {"label": "rev-1"},
                "im:rating": {"label": "1"},
                "title": {"label": "Invoice export broken"},
                "content": {"label": "Paid plan keeps crashing on PDF invoice export, canceled my subscription."},
                "author": {"name": {"label": "eva_store"}},
                "updated": {"label": "2026-12-22T09:00:00Z"},
                "link": {"attributes": {"href": "https://itunes.apple.com/us/review?id=123456789"}},
            },
            {
                "id": {"label": "rev-5star"},
                "im:rating": {"label": "5"},
                "title": {"label": "Love this invoice app"},
                "content": {"label": "Great invoice experience!"},
                "author": {"name": {"label": "happy_user"}},
                "updated": {"label": "2026-12-22T09:30:00Z"},
            },
            {
                "id": {"label": "rev-nomatch"},
                "im:rating": {"label": "2"},
                "title": {"label": "Battery drain"},
                "content": {"label": "Unrelated topic without keyword."},
                "author": {"name": {"label": "other_user"}},
                "updated": {"label": "2026-12-22T10:00:00Z"},
            },
        ]
    }
}


class _FakeHTTPResponse:
    def __init__(self, payload: bytes):
        self._stream = io.BytesIO(payload)

    def read(self, n: int = -1) -> bytes:
        return self._stream.read(n)

    def __enter__(self) -> "_FakeHTTPResponse":
        return self

    def __exit__(self, *_args) -> bool:
        return False


class _FakeOpener:
    def __init__(self, response: _FakeHTTPResponse | Exception):
        self._response = response

    def open(self, _req, timeout: int = 12):
        if isinstance(self._response, Exception):
            raise self._response
        return self._response


class MinePainPointsOfflineTests(unittest.TestCase):
    def test_three_sources_parsing_wtp_and_quote_bounds(self) -> None:
        def fake_fetcher(url: str):
            if "hn.algolia.com" in url:
                return HN_FIXTURE
            if "api.github.com" in url:
                return GITHUB_FIXTURE
            if "itunes.apple.com" in url:
                return APPSTORE_FIXTURE
            raise AssertionError(f"unexpected url: {url}")

        res = MOD.run_mining(
            query="invoice",
            sources=["hn", "github", "appstore"],
            limit=8,
            app_id="123456789",
            country="us",
            fetcher=fake_fetcher,
        )
        self.assertEqual(res["warnings"], [])
        items = res["items"]
        # 2 HN + 2 GitHub + 1 matching 1-3 star AppStore review (5-star & non-matching filtered out)
        self.assertEqual(len(items), 5)

        by_id = {it["id"]: it for it in items}
        self.assertEqual(by_id["hn:41234567"]["wtp_signal"], "L1")
        self.assertEqual(by_id["hn:41234567"]["url"], "https://news.ycombinator.com/item?id=41234567")
        self.assertNotIn("<p>", by_id["hn:41234567"]["quote"])

        self.assertEqual(by_id["hn:41234568"]["wtp_signal"], "L2")
        self.assertLessEqual(len(by_id["hn:41234568"]["quote"]), MOD.MAX_QUOTE_CHARS)
        self.assertTrue(by_id["hn:41234568"]["quote"].endswith("…"))

        self.assertEqual(by_id["github:9001"]["wtp_signal"], "L1")
        self.assertEqual(by_id["github:9001"]["author"], "carol_cfo")
        self.assertEqual(by_id["github:9002"]["wtp_signal"], "L3")

        self.assertIn("appstore:rev-1", by_id)
        self.assertNotIn("appstore:rev-5star", by_id)
        self.assertNotIn("appstore:rev-nomatch", by_id)
        self.assertEqual(by_id["appstore:rev-1"]["wtp_signal"], "L1")

        # Verify L1 items are sorted before L2 and L3
        signals = [it["wtp_signal"] for it in items]
        self.assertEqual(signals, ["L1", "L1", "L1", "L2", "L3"])

    def test_host_allowlist_and_redirect_blocking(self) -> None:
        self.assertTrue(MOD.validate_allowed_https_url("https://hn.algolia.com/api/v1/search?query=test").startswith("https://"))
        self.assertTrue(MOD.validate_allowed_https_url("https://hn.algolia.com:443/api/v1/search?query=test").startswith("https://"))
        for bad in (
            "http://hn.algolia.com/api/v1/search",
            "https://evil.example.com/api",
            "https://169.254.169.254/latest/meta-data",
            "https://127.0.0.1:8080/internal",
            "https://user:pass@api.github.com/search/issues",
            "https://hn.algolia.com:8443/api/v1/search",
            "https://api.github.com:8080/search/issues",
            "https://itunes.apple.com:80/us/rss",
            "https://hn.algolia.com:99999/api/v1/search",
        ):
            with self.assertRaises(ValueError):
                MOD.validate_allowed_https_url(bad)

        handler = MOD.NoUntrustedRedirectHandler()
        orig_req = urllib.request.Request("https://api.github.com/search/issues?q=test")
        for bad_redir in (
            "https://evil.example.com/steal",
            "http://hn.algolia.com/downgrade",
            "https://hn.algolia.com:8443/non-standard-port",
            "https://api.github.com:8080/bad-port",
        ):
            with self.assertRaises(ValueError):
                handler.redirect_request(orig_req, None, 302, "Found", {}, bad_redir)

    def test_response_size_cap_and_429_honest_downgrade(self) -> None:
        oversized = b"{" + b"a" * (MOD.MAX_RESPONSE_BYTES + 16) + b"}"
        with self.assertRaises(MOD.ResponseTooLargeError):
            MOD.fetch_json("https://hn.algolia.com/api/v1/search?query=big", opener=_FakeOpener(_FakeHTTPResponse(oversized)))

        err_429 = urllib.error.HTTPError("https://api.github.com/search/issues?q=x", 429, "Too Many Requests", {}, None)
        with self.assertRaises(MOD.SourceRateLimitedError):
            MOD.fetch_json("https://api.github.com/search/issues?q=x", opener=_FakeOpener(err_429))

        def mixed_fetcher(url: str):
            if "api.github.com" in url:
                raise MOD.SourceRateLimitedError("HTTP 429 rate limited")
            if "hn.algolia.com" in url:
                return HN_FIXTURE
            raise AssertionError(f"unexpected url: {url}")

        res = MOD.run_mining(query="invoice", sources=["hn", "github", "appstore"], limit=5, app_id="", fetcher=mixed_fetcher)
        self.assertEqual(len(res["items"]), 2)
        self.assertTrue(any("github rate limited" in w for w in res["warnings"]))
        self.assertTrue(any("appstore skipped" in w for w in res["warnings"]))

    def test_cli_markdown_and_json_output(self) -> None:
        def fake_fetcher(url: str):
            if "hn.algolia.com" in url:
                return HN_FIXTURE
            return {"items": []}

        buf_md = io.StringIO()
        with redirect_stdout(buf_md):
            rc = MOD.main(["--query", "invoice", "--sources", "hn", "--limit", "5", "--format", "markdown"], fetcher=fake_fetcher)
        self.assertEqual(rc, 0)
        md_out = buf_md.getvalue()
        self.assertIn("https://news.ycombinator.com/item?id=41234567", md_out)
        self.assertIn("L1", md_out)

        buf_json = io.StringIO()
        with redirect_stdout(buf_json):
            rc2 = MOD.main(["--query", "invoice", "--sources", "hn", "--limit", "5", "--format", "json"], fetcher=fake_fetcher)
        self.assertEqual(rc2, 0)
        parsed = json.loads(buf_json.getvalue())
        self.assertEqual(parsed["query"], "invoice")
        self.assertEqual(len(parsed["items"]), 2)


if __name__ == "__main__":
    unittest.main()
