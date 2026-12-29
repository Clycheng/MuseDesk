#!/usr/bin/env python3
"""Compliant public pain-point & WTP signal collector (zero third-party deps).

Reads only from 3 official unauthenticated public read-only JSON endpoints:
  - hn.algolia.com (Hacker News Algolia Search API)
  - api.github.com (GitHub Public Issues Search API)
  - itunes.apple.com (Apple App Store Public Customer Reviews RSS JSON)
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable

ALLOWED_HOSTS = frozenset({"hn.algolia.com", "api.github.com", "itunes.apple.com"})
VALID_SOURCES = ("hn", "github", "appstore")
MAX_RESPONSE_BYTES = 1048576  # 1 MiB hard cap
REQUEST_TIMEOUT_SEC = 12
MAX_QUOTE_CHARS = 280
MAX_QUERY_CHARS = 120
USER_AGENT = "MuseDeskPainMiner/1.0 (+https://musedesk.cc)"

_TAG_RE = re.compile(r"<[^>]+>")
_SPACE_RE = re.compile(r"\s+")
_APP_ID_RE = re.compile(r"^\d{4,15}$")
_COUNTRY_RE = re.compile(r"^[a-z]{2}$")

L1_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("alternative to", re.compile(r"\balternative(?:s)?\s+to\b", re.I)),
    ("switched from", re.compile(r"\bswitch(?:ed|ing)?\s+(?:from|away)\b", re.I)),
    ("willing to pay", re.compile(r"\b(?:willing|happy|ready)\s+to\s+pay\b", re.I)),
    ("would pay", re.compile(r"\bwould\s+(?:gladly\s+)?pay\b", re.I)),
    ("too expensive", re.compile(r"\b(?:too\s+expensive|overpriced|price\s+hike|pricing)\b", re.I)),
    ("paid subscription", re.compile(r"\b(?:paying\s+\$|paid\s+plan|subscription|cancel(?:ed|led|ling)?\s+(?:my|our))\b", re.I)),
    ("付费/替代", re.compile(r"(?:愿意付费|花钱买|太贵|涨价|替代品|平替|取消订阅|续费)")),
)

L2_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("workaround", re.compile(r"\bworkaround(?:s)?\b", re.I)),
    ("manual workflow", re.compile(r"\b(?:manual(?:ly)?|copy\s+paste|spreadsheet|excel)\b", re.I)),
    ("hours wasted", re.compile(r"\b(?:hours?\s+(?:every|per)\s+(?:day|week)|waste(?:s|d|ing)?\s+time)\b", re.I)),
    ("broken/crash", re.compile(r"\b(?:broken|crash(?:es|ed|ing)?|data\s+loss|lost\s+data|unusable|export\s+fail)\b", re.I)),
    ("手工/报错损耗", re.compile(r"(?:手工|复制粘贴|导表|耗时|崩溃|闪退|漏单|丢数据|报错|折腾)")),
)


class SourceRateLimitedError(RuntimeError):
    """Raised on HTTP 403/429 so the caller downgrades honestly without retries."""


class ResponseTooLargeError(ValueError):
    """Raised when an upstream response exceeds MAX_RESPONSE_BYTES."""


def validate_allowed_https_url(url: str) -> str:
    parsed = urllib.parse.urlparse(str(url or "").strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or host not in ALLOWED_HOSTS:
        raise ValueError(f"disallowed url scheme or host: {parsed.scheme}://{host}")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("credentials in URL are not allowed")
    port = parsed.port
    if port not in (None, 443):
        raise ValueError(f"disallowed non-standard HTTPS port: {port}")
    return parsed.geturl()


def sanitize_public_https_url(url: str, fallback: str = "") -> str:
    for candidate in (url, fallback):
        parsed = urllib.parse.urlparse(str(candidate or "").strip())
        if parsed.scheme == "https" and parsed.netloc and parsed.username is None and parsed.password is None:
            return parsed.geturl()
    return ""


class NoUntrustedRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Block redirects to non-HTTPS or non-allowlisted hosts."""

    def redirect_request(self, req: urllib.request.Request, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> urllib.request.Request | None:
        target = urllib.parse.urljoin(req.full_url, newurl)
        validate_allowed_https_url(target)
        return super().redirect_request(req, fp, code, msg, headers, target)


def build_opener() -> urllib.request.OpenerDirector:
    return urllib.request.build_opener(NoUntrustedRedirectHandler())


def fetch_json(url: str, opener: urllib.request.OpenerDirector | None = None, timeout: int = REQUEST_TIMEOUT_SEC) -> Any:
    safe_url = validate_allowed_https_url(url)
    req = urllib.request.Request(
        safe_url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
        },
        method="GET",
    )
    active_opener = opener or build_opener()
    try:
        with active_opener.open(req, timeout=timeout) as resp:
            raw = resp.read(MAX_RESPONSE_BYTES + 1)
    except urllib.error.HTTPError as exc:
        if exc.code in (403, 429):
            raise SourceRateLimitedError(f"HTTP {exc.code} rate limited or access restricted") from exc
        raise RuntimeError(f"HTTP {exc.code} error") from exc
    if len(raw) > MAX_RESPONSE_BYTES:
        raise ResponseTooLargeError(f"response exceeds {MAX_RESPONSE_BYTES} bytes limit")
    return json.loads(raw.decode("utf-8", errors="replace"))


def clean_quote(raw: str, max_chars: int = MAX_QUOTE_CHARS) -> str:
    text = html.unescape(_TAG_RE.sub(" ", str(raw or "")))
    text = _SPACE_RE.sub(" ", text).strip()
    if len(text) <= max_chars:
        return text
    return text[: max(1, max_chars - 1)].rstrip() + "…"


def classify_wtp_signal(text: str) -> tuple[str, list[str]]:
    l1_hits = [label for label, pat in L1_PATTERNS if pat.search(text)]
    if l1_hits:
        return "L1", l1_hits
    l2_hits = [label for label, pat in L2_PATTERNS if pat.search(text)]
    if l2_hits:
        return "L2", l2_hits
    return "L3", []


def _build_record(rec_id: str, source: str, author: str, published_at: str, url: str, raw_quote: str) -> dict[str, Any] | None:
    safe_url = sanitize_public_https_url(url)
    quote = clean_quote(raw_quote)
    if not safe_url or not quote:
        return None
    level, matches = classify_wtp_signal(quote)
    return {
        "id": rec_id,
        "source": source,
        "author": str(author or "anonymous").strip() or "anonymous",
        "published_at": str(published_at or "").strip(),
        "url": safe_url,
        "quote": quote,
        "wtp_signal": level,
        "wtp_matches": matches,
    }


def fetch_hn(query: str, limit: int, fetcher: Callable[[str], Any] = fetch_json) -> list[dict[str, Any]]:
    encoded = urllib.parse.urlencode({"query": query, "tags": "(story,comment)", "hitsPerPage": str(limit)})
    data = fetcher(f"https://hn.algolia.com/api/v1/search?{encoded}")
    hits = data.get("hits", []) if isinstance(data, dict) else []
    records: list[dict[str, Any]] = []
    for hit in hits:
        if not isinstance(hit, dict):
            continue
        oid = str(hit.get("objectID") or "").strip()
        if not oid:
            continue
        body = hit.get("comment_text") or hit.get("story_text") or hit.get("title") or ""
        title = str(hit.get("story_title") or hit.get("title") or "").strip()
        combined = f"{title}: {body}" if title and body and title not in str(body) else (str(body) or title)
        hn_url = f"https://news.ycombinator.com/item?id={urllib.parse.quote(oid)}"
        rec = _build_record(f"hn:{oid}", "hn", str(hit.get("author") or ""), str(hit.get("created_at") or ""), hn_url, combined)
        if rec:
            records.append(rec)
        if len(records) >= limit:
            break
    return records


def fetch_github(query: str, limit: int, fetcher: Callable[[str], Any] = fetch_json) -> list[dict[str, Any]]:
    encoded = urllib.parse.urlencode({"q": f"{query} is:issue", "sort": "reactions", "order": "desc", "per_page": str(limit)})
    data = fetcher(f"https://api.github.com/search/issues?{encoded}")
    items = data.get("items", []) if isinstance(data, dict) else []
    records: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        iid = str(item.get("id") or item.get("number") or "").strip()
        title = str(item.get("title") or "").strip()
        body = str(item.get("body") or "").strip()
        combined = f"{title} — {body}" if title and body else (title or body)
        user = item.get("user") if isinstance(item.get("user"), dict) else {}
        rec = _build_record(f"github:{iid}", "github", str(user.get("login") or ""), str(item.get("created_at") or ""), str(item.get("html_url") or ""), combined)
        if rec:
            records.append(rec)
        if len(records) >= limit:
            break
    return records


def _extract_label(obj: Any) -> str:
    if isinstance(obj, dict):
        return str(obj.get("label") or "").strip()
    return str(obj or "").strip()


def fetch_appstore(query: str, limit: int, app_id: str, country: str = "us", fetcher: Callable[[str], Any] = fetch_json) -> list[dict[str, Any]]:
    cid = country.strip().lower() or "us"
    aid = app_id.strip()
    if not _APP_ID_RE.match(aid):
        raise ValueError("appstore requires numeric --app-id (4-15 digits)")
    if not _COUNTRY_RE.match(cid):
        raise ValueError("country must be a 2-letter ISO code")
    url = f"https://itunes.apple.com/{cid}/rss/customerreviews/id={aid}/sortby=mostrecent/json"
    data = fetcher(url)
    feed = data.get("feed", {}) if isinstance(data, dict) else {}
    entries = feed.get("entry", []) if isinstance(feed, dict) else []
    if isinstance(entries, dict):
        entries = [entries]
    q_tokens = [tok for tok in re.split(r"\s+", query.lower().strip()) if tok]
    fallback_url = f"https://apps.apple.com/{cid}/app/id{aid}"
    records: list[dict[str, Any]] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        rating_str = _extract_label(entry.get("im:rating"))
        if not rating_str.isdigit():
            continue
        rating = int(rating_str)
        if rating < 1 or rating > 3:
            continue
        title = _extract_label(entry.get("title"))
        content = _extract_label(entry.get("content"))
        combined = f"[{rating}★] {title}: {content}" if title else f"[{rating}★] {content}"
        low_text = combined.lower()
        if q_tokens and not any(tok in low_text for tok in q_tokens):
            continue
        link_obj = entry.get("link") if isinstance(entry.get("link"), dict) else {}
        link_attrs = link_obj.get("attributes") if isinstance(link_obj.get("attributes"), dict) else {}
        rev_url = sanitize_public_https_url(str(link_attrs.get("href") or ""), fallback_url)
        author_obj = entry.get("author") if isinstance(entry.get("author"), dict) else {}
        author = _extract_label(author_obj.get("name"))
        rid = _extract_label(entry.get("id")) or str(len(records) + 1)
        rec = _build_record(f"appstore:{rid}", "appstore", author, _extract_label(entry.get("updated")), rev_url, combined)
        if rec:
            records.append(rec)
        if len(records) >= limit:
            break
    return records


def run_mining(query: str, sources: list[str], limit: int = 8, app_id: str = "", country: str = "us", fetcher: Callable[[str], Any] = fetch_json) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    warnings: list[str] = []
    for src in sources:
        try:
            if src == "hn":
                items.extend(fetch_hn(query, limit, fetcher=fetcher))
            elif src == "github":
                items.extend(fetch_github(query, limit, fetcher=fetcher))
            elif src == "appstore":
                if not app_id.strip():
                    warnings.append("appstore skipped: --app-id not provided")
                    continue
                items.extend(fetch_appstore(query, limit, app_id=app_id, country=country, fetcher=fetcher))
        except SourceRateLimitedError as exc:
            warnings.append(f"{src} rate limited ({exc}); skipped honestly without bypass")
        except ResponseTooLargeError as exc:
            warnings.append(f"{src} skipped: {exc}")
        except Exception as exc:
            warnings.append(f"{src} unavailable: {exc}")
    order = {"L1": 0, "L2": 1, "L3": 2}
    items.sort(key=lambda r: (order.get(r["wtp_signal"], 9), r["source"], r["id"]))
    return {"query": query, "sources": sources, "items": items, "warnings": warnings}


def _md_escape(text: str) -> str:
    return str(text or "").replace("|", "\\|").replace("\n", " ").strip()


def format_markdown(result: dict[str, Any]) -> str:
    lines = [
        f"## 公开信源痛点取证结果（关键词：{result['query']}）",
        "",
        "| 编号 | 来源 | 作者 / 日期 | 原话摘录 | WTP 信号 | 公开链接 |",
        "| :--- | :---: | :--- | :--- | :---: | :--- |",
    ]
    for idx, it in enumerate(result.get("items", []), start=1):
        hits = ", ".join(it.get("wtp_matches") or [])
        wtp_cell = f"{it['wtp_signal']} ({hits})" if hits else it["wtp_signal"]
        meta = f"{_md_escape(it['author'])} / {_md_escape(it['published_at'][:10])}"
        lines.append(f"| P-{idx:02d} | {it['source']} | {meta} | {_md_escape(it['quote'])} | {_md_escape(wtp_cell)} | {it['url']} |")
    if not result.get("items"):
        lines.append("| — | — | — | 未采集到匹配记录（请调整关键词或检查下方提示） | — | — |")
    if result.get("warnings"):
        lines.extend(["", "### 采集降级与告警"])
        for w in result["warnings"]:
            lines.append(f"- {w}")
    return "\n".join(lines) + "\n"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Compliant public pain-point collector (HN, GitHub Issues, App Store RSS)")
    parser.add_argument("--query", required=True, help="Search keywords (1-120 chars)")
    parser.add_argument("--sources", default="hn,github", help="Comma-separated sources: hn,github,appstore")
    parser.add_argument("--app-id", default="", help="Numeric Apple App Store ID (required when sources includes appstore)")
    parser.add_argument("--country", default="us", help="2-letter App Store country code (default: us)")
    parser.add_argument("--limit", type=int, default=8, help="Max items per source (1-20, default: 8)")
    parser.add_argument("--format", choices=("markdown", "json"), default="markdown", help="Output format")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None, fetcher: Callable[[str], Any] = fetch_json) -> int:
    args = parse_args(argv)
    query = args.query.strip()
    if not query or len(query) > MAX_QUERY_CHARS:
        print(f"error: --query must be 1-{MAX_QUERY_CHARS} characters", file=sys.stderr)
        return 2
    if args.limit < 1 or args.limit > 20:
        print("error: --limit must be between 1 and 20", file=sys.stderr)
        return 2
    sources: list[str] = []
    for raw in args.sources.split(","):
        s = raw.strip().lower()
        if not s:
            continue
        if s not in VALID_SOURCES:
            print(f"error: unsupported source {s!r} (allowed: {', '.join(VALID_SOURCES)})", file=sys.stderr)
            return 2
        if s not in sources:
            sources.append(s)
    if not sources:
        print("error: at least one valid source is required", file=sys.stderr)
        return 2
    result = run_mining(query=query, sources=sources, limit=args.limit, app_id=args.app_id, country=args.country, fetcher=fetcher)
    if args.format == "json":
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(format_markdown(result), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
