# SPDX-License-Identifier: Apache-2.0
"""Zero-dependency Python 3.10+ client for the Wireseal AI Gateway."""

from __future__ import annotations

import base64
import codecs
import importlib.util
import json
import math
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from datetime import timezone
from email.utils import parsedate_to_datetime
from typing import Any, Literal, TypedDict

DEFAULT_BASE_URL = "https://api.wireseal.dev/v1"
SDK_VERSION = "2.4.0"

WIRESEAL_HEADERS: dict[str, str] = {
    "RECEIPT_ID": "X-Wireseal-Receipt-Id",
    "SIGNATURE": "X-Wireseal-Signature",
    "MODEL_REQUESTED": "X-Wireseal-Model-Requested",
    "MODEL_SERVED": "X-Wireseal-Model-Served",
    "UPSTREAM_PROVIDER": "X-Wireseal-Upstream-Provider",
    "UPSTREAM_REQUEST_ID": "X-Wireseal-Upstream-Request-Id",
    "PROOF_TIER": "X-Wireseal-Proof-Tier",
    "QUOTA_SOURCE": "X-Wireseal-Quota-Source",
    "ALLOW_FALLBACK": "X-Wireseal-Allow-Fallback",
    "PERSIST_RECEIPT": "X-Wireseal-Persist-Receipt",
    "ZDR_ONLY": "X-Wireseal-Zdr-Only",
    "ZDR_ENFORCED": "X-Wireseal-Zdr-Enforced",
    "FAILOVER_COUNT": "X-Wireseal-Failover-Count",
    "FAILOVER_REASON": "X-Wireseal-Failover-Reason",
    "ATTEMPTED_PROVIDERS": "X-Wireseal-Attempted-Providers",
    "TOOL_SAFETY": "X-Wireseal-Tool-Safety",
    "SILENT_SWAP": "X-Wireseal-Silent-Swap",
    "MAPPED_FROM": "X-Wireseal-Mapped-From",
    "ROUTE_TIER": "X-Wireseal-Route-Tier",
    "ROUTE_REASON": "X-Wireseal-Route-Reason",
    "QUEUED_MS": "X-Wireseal-Queued-Ms",
    "NEVER_STOP": "X-Wireseal-Never-Stop",
    "NEVER_STOP_ACTIVE": "X-Wireseal-Never-Stop-Active",
    "CACHE": "X-Wireseal-Cache",
    "CACHE_READ_TOKENS": "X-Wireseal-Cache-Read-Tokens",
    "SESSION_ID": "X-Wireseal-Session-Id",
    "REDACT": "X-Wireseal-Redact",
    "REDACT_MODE": "X-Wireseal-Redact-Mode",
    "REDACTED_COUNT": "X-Wireseal-Redacted-Count",
    "COMPACT": "X-Wireseal-Compact",
    "COMPACTED_CHARS": "X-Wireseal-Compacted-Chars",
    "COMPACTED_RATIO": "X-Wireseal-Compacted-Ratio",
    "ONLINE": "X-Wireseal-Online",
    "WEB_SEARCH": "X-Wireseal-Web-Search",
    "WEB_SOURCES": "X-Wireseal-Web-Sources",
    "WEB_CITATIONS": "X-Wireseal-Web-Citations",
    "STRUCTURED_OUTPUT": "X-Wireseal-Structured-Output",
    "COMPAT_FALLBACK": "X-Wireseal-Compat-Fallback",
    "RECEIPT_PERSISTED": "X-Wireseal-Receipt-Persisted",
    "RECEIPT_PERSISTENCE": "X-Wireseal-Receipt-Persistence",
    "PROVIDER_ORDER": "X-Wireseal-Provider-Order",
    "PROVIDER_IGNORE": "X-Wireseal-Provider-Ignore",
    "PROVIDER_ONLY": "X-Wireseal-Provider-Only",
    "SORT": "X-Wireseal-Sort",
}

_MODIFIER_SUFFIX_RE = re.compile(
    r":(zdr|fast|fallback|never-stop|redact|compact|online|cache)$",
    re.IGNORECASE,
)

_CANONICAL_MODIFIERS: tuple[tuple[str, str], ...] = (
    ("zdr", "zdr"),
    ("fast", "fast"),
    ("fallback", "fallback"),
    ("never_stop", "never-stop"),
    ("redact", "redact"),
    ("compact", "compact"),
    ("online", "online"),
    ("cache", "cache"),
)

_SUFFIX_TO_KEY: dict[str, str] = {suffix: key for key, suffix in _CANONICAL_MODIFIERS}
_RECEIPT_TRAILER_PREFIX = ": wireseal-receipt "


@dataclass
class WiresealMeta:
    """Structured metadata parsed from Wireseal HTTP response headers."""

    receipt_id: str | None = None
    signature: str | None = None
    served_model: str | None = None
    served_provider: str | None = None
    never_stop_active: bool = False
    zdr_enforced: bool = False
    cache_status: str | None = None
    cache_read_tokens: int | None = None
    redacted_count: int = 0
    compacted_chars: int = 0
    compacted_ratio: float | None = None
    web_search_active: bool = False
    web_sources: int = 0
    web_source_urls: list[str] = field(default_factory=list)
    web_citations: list[dict[str, str]] = field(default_factory=list)
    structured_output: str | None = None
    requested_model: str | None = None
    upstream_request_id: str | None = None
    proof_tier: str | None = None
    quota_source: str | None = None
    failover_count: int = 0
    failover_reason: str | None = None
    attempted_providers: list[str] = field(default_factory=list)
    route_tier: str | None = None
    route_reason: str | None = None
    queued_ms: int | None = None
    tool_safety: str | None = None
    silent_swap: bool = False
    receipt_persisted: bool | None = None
    receipt_persistence: str | None = None
    mapped_from: str | None = None
    redact_mode: str | None = None
    compat_fallback: str | None = None


@dataclass(frozen=True)
class WiresealMediaJob:
    """Polling metadata from an HTTP 202. The SDK never follows the location."""

    request_id: str | None
    location: str | None
    retry_after: str | None


@dataclass
class WiresealResponse:
    """Envelope pairing parsed JSON response data with structured Wireseal metadata."""

    data: dict[str, Any]
    meta: WiresealMeta
    status_code: int = 200
    job: WiresealMediaJob | None = None


@dataclass
class WiresealBinaryResponse:
    """Envelope pairing raw binary response bytes (e.g. TTS audio) with Wireseal metadata."""

    content: bytes
    content_type: str
    meta: WiresealMeta
    status_code: int = 200


@dataclass
class ReceiptVerificationResult:
    """Structured outcome of offline Ed25519 receipt verification."""

    valid: bool
    cryptography_installed: bool
    receipt_id: str | None = None
    key_id: str | None = None
    matched_kid: str | None = None
    receipt: dict[str, Any] | None = None
    reason: str | None = None


WiresealExhaustedProviderKind = Literal[
    "rate_limited", "quota_exhausted", "timeout", "upstream_error"
]


@dataclass(frozen=True)
class WiresealExhaustedProviderInfo:
    provider: str
    reason: str
    retry_after_seconds: float
    cooldown_until_ms: int
    status: int | None = None
    kind: WiresealExhaustedProviderKind | None = None


@dataclass(frozen=True)
class WiresealErrorContext:
    code: str
    limit_type: str | None = None
    required_providers: tuple[str, ...] = ()
    connected_providers: tuple[str, ...] = ()
    exhausted_providers: tuple[WiresealExhaustedProviderInfo, ...] = ()
    supports_oauth: bool | None = None
    suggested_modifiers: tuple[str, ...] = ()


def _error_record(body: Any) -> dict[str, Any]:
    if not isinstance(body, dict):
        return {}
    if isinstance(body.get("error"), dict):
        return body["error"]
    response = body.get("response")
    if isinstance(response, dict) and isinstance(response.get("error"), dict):
        return response["error"]
    return body


def _exhausted_provider(item: Any) -> WiresealExhaustedProviderInfo | None:
    if not isinstance(item, dict):
        return None
    provider, reason = item.get("provider"), item.get("reason")
    retry, until = item.get("retryAfterSeconds"), item.get("cooldownUntilMs")
    status, kind = item.get("status"), item.get("kind")
    if (
        not isinstance(provider, str) or not provider.strip() or not isinstance(reason, str)
        or not isinstance(retry, (int, float)) or isinstance(retry, bool) or not 0 <= retry < math.inf
        or type(until) is not int or not 0 <= until <= 2**53 - 1
        or (status is not None and (type(status) is not int or not 100 <= status <= 599))
        or kind not in (None, "rate_limited", "quota_exhausted", "timeout", "upstream_error")
    ):
        return None
    return WiresealExhaustedProviderInfo(provider, reason, retry, until, status, kind)


def parse_wireseal_error_context(body: Any) -> WiresealErrorContext | None:
    """Read routing details from a caught error or decoded HTTP/SSE response."""
    if isinstance(body, WiresealError):
        return body.wireseal
    if not isinstance(body, dict):
        return None
    ctx = _error_record(body).get("wireseal", body.get("wireseal"))
    if not isinstance(ctx, dict) or not isinstance(ctx.get("code"), str) or not ctx["code"].strip():
        return None

    def strings(key: str) -> tuple[str, ...]:
        items = ctx.get(key)
        return tuple(v for v in items if isinstance(v, str)) if isinstance(items, list) else ()

    entries = ctx.get("exhaustedProviders")
    return WiresealErrorContext(
        code=ctx["code"].strip(),
        limit_type=ctx.get("limitType") if isinstance(ctx.get("limitType"), str) else None,
        required_providers=strings("requiredProviders"),
        connected_providers=strings("connectedProviders"),
        exhausted_providers=tuple(
            provider for item in entries if (provider := _exhausted_provider(item)) is not None
        ) if isinstance(entries, list) else (),
        supports_oauth=ctx.get("supportsOAuth") if isinstance(ctx.get("supportsOAuth"), bool) else None,
        suggested_modifiers=strings("suggestedModifiers"),
    )


class WiresealError(Exception):
    """Structured Wireseal HTTP or application error."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int,
        code: str | None = None,
        error_type: str | None = None,
        retry_after: float | None = None,
        meta: WiresealMeta | None = None,
        body: Any = None,
        is_retryable: bool | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.error_type = error_type
        self.retry_after = retry_after
        self.meta = meta or WiresealMeta()
        self.body = body
        self.wireseal = parse_wireseal_error_context(body)
        self.exhausted_providers = self.wireseal.exhausted_providers if self.wireseal else ()
        self.is_retryable = (
            is_retryable
            if is_retryable is not None
            else (status_code in (408, 409, 429) or status_code >= 500)
        )


class _MediaModifiers(TypedDict):
    zdr: bool | None
    fast: bool | None
    fallback: bool | None
    never_stop: bool | None
    redact: bool | None
    cache: bool | None


class _ModelModifiers(_MediaModifiers):
    compact: bool | None
    online: bool | None


def build_model_id(
    model: str,
    *,
    zdr: bool | None = None,
    fast: bool | None = None,
    fallback: bool | None = None,
    never_stop: bool | None = None,
    redact: bool | None = None,
    compact: bool | None = None,
    online: bool | None = None,
    cache: bool | None = None,
) -> str:
    """Build a canonical Wireseal model slug with composable trailing modifiers.

    Always preserves upstream ``:free`` suffixes and deduplicates existing trailing
    Wireseal modifiers. Omit a flag to preserve it, or pass False to remove it.
    """
    trimmed = model.strip()
    if not trimmed:
        return ""

    active: dict[str, bool] = {key: False for key, _ in _CANONICAL_MODIFIERS}

    base = trimmed
    while True:
        match = _MODIFIER_SUFFIX_RE.search(base)
        if not match:
            break
        key = _SUFFIX_TO_KEY.get(match.group(1).lower())
        if key:
            active[key] = True
        base = base[: match.start()]

    requested_flags = {
        "zdr": zdr,
        "fast": fast,
        "fallback": fallback,
        "never_stop": never_stop,
        "redact": redact,
        "compact": compact,
        "online": online,
        "cache": cache,
    }
    for key, enabled in requested_flags.items():
        if isinstance(enabled, bool):
            active[key] = enabled

    out = base
    for key, suffix in _CANONICAL_MODIFIERS:
        if active[key]:
            out += f":{suffix}"
    return out


def _normalize_headers_map(
    headers: Mapping[str, Any] | Iterable[tuple[str, str]] | None,
) -> dict[str, str]:
    if headers is None:
        return {}
    lower_map: dict[str, str] = {}
    if hasattr(headers, "multi_items"):
        items = headers.multi_items()
    elif hasattr(headers, "items"):
        items = headers.items()  # type: ignore[union-attr]
    else:
        items = headers
    for key, val in items:
        if val is None:
            continue
        k = str(key).lower()
        values = val if isinstance(val, (list, tuple)) else (val,)
        for value in values:
            if (
                k in ("x-wireseal-attempted-providers", "x-wireseal-web-sources", "x-wireseal-compat-fallback")
                and k in lower_map
            ):
                lower_map[k] += ", " + str(value)
            else:
                lower_map[k] = str(value)
    return lower_map


def _get_header(header_map: dict[str, str], name: str) -> str | None:
    raw = header_map.get(name.lower())
    if raw is None:
        return None
    stripped = raw.strip()
    return stripped if stripped else None


def _parse_optional_bool(val: str | None) -> bool | None:
    if not val:
        return None
    low = val.lower()
    if low in ("true", "1", "yes"):
        return True
    if low in ("false", "0", "no"):
        return False
    return None


def _parse_bool(val: str | None) -> bool:
    if not val:
        return False
    return val.lower() in ("true", "1", "yes")


def _parse_web_search_active(val: str | None) -> bool:
    if not val:
        return False
    return val.lower() not in ("false", "0", "off", "none", "disabled", "no")


def _parse_optional_int(val: str | None) -> int | None:
    if not val or not val.isascii() or not val.isdecimal():
        return None
    try:
        parsed = int(val)
        return parsed if parsed <= 2**53 - 1 else None
    except ValueError:
        return None


def _parse_optional_ratio(val: str | None) -> float | None:
    if not val:
        return None
    try:
        ratio = float(val[:-1].strip()) / 100.0 if val.endswith("%") else float(val)
        return ratio if math.isfinite(ratio) else None
    except ValueError:
        return None


def _parse_csv(val: str | None) -> list[str]:
    if not val:
        return []
    return [part.strip() for part in val.split(",") if part.strip()]


def _is_safe_http_url(raw: str) -> bool:
    if not raw or any(ord(ch) < 32 or ord(ch) == 127 for ch in raw):
        return False
    try:
        parsed = urllib.parse.urlparse(raw)
        return parsed.scheme.lower() in ("http", "https") and bool(parsed.netloc)
    except ValueError:
        return False


def _derive_citation_source(url: str) -> str:
    try:
        host = (urllib.parse.urlparse(url).hostname or "").lower()
        return host[4:] if host.startswith("www.") else host
    except ValueError:
        return ""


def _parse_web_citations(val: str | None) -> list[dict[str, str]]:
    if not val:
        return []
    stripped = val.strip()
    if not stripped or not re.fullmatch(r"[A-Za-z0-9\-_]+={0,2}", stripped):
        return []
    try:
        decoded_bytes = _decode_base64url(stripped)
        parsed = json.loads(decoded_bytes.decode("utf-8", errors="replace"))
    except Exception:
        return []
    if not isinstance(parsed, list):
        return []
    citations: list[dict[str, str]] = []
    for item in parsed[:50]:
        if not isinstance(item, dict):
            continue
        raw_url = item.get("u") if isinstance(item.get("u"), str) else item.get("url")
        if not isinstance(raw_url, str):
            continue
        url = raw_url.strip()
        if not _is_safe_http_url(url):
            continue
        raw_title = item.get("t") if isinstance(item.get("t"), str) else item.get("title")
        raw_snippet = item.get("s") if isinstance(item.get("s"), str) else item.get("snippet")
        raw_source = item.get("source")
        explicit_source = (
            raw_source.strip() if isinstance(raw_source, str) and raw_source.strip() else ""
        )
        citations.append(
            {
                "title": raw_title.strip() if isinstance(raw_title, str) else "",
                "url": url,
                "snippet": raw_snippet.strip() if isinstance(raw_snippet, str) else "",
                "source": explicit_source or _derive_citation_source(url),
            }
        )
    return citations


def _parse_web_sources(val: str | None) -> tuple[int, list[str]]:
    if not val:
        return (0, [])
    numeric_count = _parse_optional_int(val)
    if numeric_count is not None:
        return (numeric_count, [])
    if val.startswith("["):
        try:
            parsed = json.loads(val)
            if isinstance(parsed, list):
                out: list[str] = []
                for item in parsed:
                    if isinstance(item, str) and _is_safe_http_url(item.strip()):
                        out.append(item.strip())
                    elif isinstance(item, dict) and isinstance(item.get("url"), str):
                        url = item["url"].strip()
                        if _is_safe_http_url(url):
                            out.append(url)
                return (len(out), out)
        except (ValueError, TypeError):
            pass
    urls = [url for url in _parse_csv(val) if _is_safe_http_url(url)]
    return (len(urls), urls)


def parse_wireseal_headers(
    headers: Mapping[str, Any] | Iterable[tuple[str, str]] | None,
) -> WiresealMeta:
    """Parse Wireseal HTTP response headers into a typed :class:`WiresealMeta` dataclass."""
    hmap = _normalize_headers_map(headers)
    raw_upstream_id = _get_header(hmap, WIRESEAL_HEADERS["UPSTREAM_REQUEST_ID"])
    upstream_request_id = raw_upstream_id if raw_upstream_id and raw_upstream_id != "none" else None
    web_sources_count, parsed_web_urls = _parse_web_sources(
        _get_header(hmap, WIRESEAL_HEADERS["WEB_SOURCES"])
    )
    web_citations = _parse_web_citations(
        _get_header(hmap, WIRESEAL_HEADERS["WEB_CITATIONS"])
    )
    seen_urls: set[str] = set()
    web_source_urls: list[str] = []
    for u in parsed_web_urls:
        if u not in seen_urls:
            seen_urls.add(u)
            web_source_urls.append(u)
    for cite in web_citations:
        cite_url = cite["url"]
        if _is_safe_http_url(cite_url) and cite_url not in seen_urls:
            seen_urls.add(cite_url)
            web_source_urls.append(cite_url)

    return WiresealMeta(
        receipt_id=_get_header(hmap, WIRESEAL_HEADERS["RECEIPT_ID"]),
        signature=_get_header(hmap, WIRESEAL_HEADERS["SIGNATURE"]),
        served_model=_get_header(hmap, WIRESEAL_HEADERS["MODEL_SERVED"]),
        served_provider=_get_header(hmap, WIRESEAL_HEADERS["UPSTREAM_PROVIDER"]),
        never_stop_active=_parse_bool(_get_header(hmap, WIRESEAL_HEADERS["NEVER_STOP_ACTIVE"])),
        zdr_enforced=_parse_bool(_get_header(hmap, WIRESEAL_HEADERS["ZDR_ENFORCED"])),
        cache_status=_get_header(hmap, WIRESEAL_HEADERS["CACHE"]),
        cache_read_tokens=_parse_optional_int(_get_header(hmap, WIRESEAL_HEADERS["CACHE_READ_TOKENS"])),
        redacted_count=_parse_optional_int(_get_header(hmap, WIRESEAL_HEADERS["REDACTED_COUNT"])) or 0,
        compacted_chars=_parse_optional_int(_get_header(hmap, WIRESEAL_HEADERS["COMPACTED_CHARS"])) or 0,
        compacted_ratio=_parse_optional_ratio(_get_header(hmap, WIRESEAL_HEADERS["COMPACTED_RATIO"])),
        web_search_active=_parse_web_search_active(_get_header(hmap, WIRESEAL_HEADERS["WEB_SEARCH"])),
        web_sources=max(web_sources_count, len(web_citations)),
        web_source_urls=web_source_urls,
        web_citations=web_citations,
        structured_output=_get_header(hmap, WIRESEAL_HEADERS["STRUCTURED_OUTPUT"]),
        compat_fallback=_get_header(hmap, WIRESEAL_HEADERS["COMPAT_FALLBACK"]),
        requested_model=_get_header(hmap, WIRESEAL_HEADERS["MODEL_REQUESTED"]),
        upstream_request_id=upstream_request_id,
        proof_tier=_get_header(hmap, WIRESEAL_HEADERS["PROOF_TIER"]),
        quota_source=_get_header(hmap, WIRESEAL_HEADERS["QUOTA_SOURCE"]),
        failover_count=_parse_optional_int(_get_header(hmap, WIRESEAL_HEADERS["FAILOVER_COUNT"])) or 0,
        failover_reason=_get_header(hmap, WIRESEAL_HEADERS["FAILOVER_REASON"]),
        attempted_providers=_parse_csv(_get_header(hmap, WIRESEAL_HEADERS["ATTEMPTED_PROVIDERS"])),
        route_tier=_get_header(hmap, WIRESEAL_HEADERS["ROUTE_TIER"]),
        route_reason=_get_header(hmap, WIRESEAL_HEADERS["ROUTE_REASON"]),
        queued_ms=_parse_optional_int(_get_header(hmap, WIRESEAL_HEADERS["QUEUED_MS"])),
        tool_safety=_get_header(hmap, WIRESEAL_HEADERS["TOOL_SAFETY"]),
        silent_swap=_parse_bool(_get_header(hmap, WIRESEAL_HEADERS["SILENT_SWAP"])),
        receipt_persisted=_parse_optional_bool(
            _get_header(hmap, WIRESEAL_HEADERS["RECEIPT_PERSISTED"])
        ),
        receipt_persistence=_get_header(hmap, WIRESEAL_HEADERS["RECEIPT_PERSISTENCE"]),
        mapped_from=_get_header(hmap, WIRESEAL_HEADERS["MAPPED_FROM"]),
        redact_mode=_get_header(hmap, WIRESEAL_HEADERS["REDACT_MODE"]),
    )


def _clean_provider_routing(
    routing: Mapping[str, Any] | None,
) -> dict[str, Any] | None:
    if not routing:
        return None
    cleaned: dict[str, Any] = {}
    for list_key in ("order", "ignore", "only"):
        raw = routing.get(list_key)
        if raw is None:
            continue
        if isinstance(raw, str):
            raw = raw.split(",")
        if not isinstance(raw, Iterable) or isinstance(raw, Mapping):
            raise ValueError(f"provider.{list_key} must be a list of provider IDs")
        items = []
        for value in raw:
            if not isinstance(value, str) or not value.strip() or "," in value:
                if list_key == "only":
                    raise ValueError("provider.only must contain individual provider IDs")
                continue
            items.append(value.strip())
        if items:
            cleaned[list_key] = items
        elif list_key == "only":
            raise ValueError("provider.only cannot be empty")
    sort_val = routing.get("sort")
    if isinstance(sort_val, str) and sort_val.strip():
        cleaned["sort"] = sort_val.strip()
    if isinstance(routing.get("allow_fallbacks"), bool):
        cleaned["allow_fallbacks"] = routing["allow_fallbacks"]
    return cleaned or None


def build_wireseal_headers(
    *,
    zdr: bool | None = None,
    fast: bool | None = None,
    fallback: bool | None = None,
    never_stop: bool | None = None,
    redact: bool | None = None,
    compact: bool | None = None,
    online: bool | None = None,
    cache: bool | None = None,
    provider_routing: Mapping[str, Any] | None = None,
    session_id: str | None = None,
    extra_headers: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Build canonical ``X-Wireseal-*`` request headers from modifiers and routing preferences."""
    headers: dict[str, str] = {}
    if zdr:
        headers[WIRESEAL_HEADERS["ZDR_ONLY"]] = "true"
    if never_stop:
        headers[WIRESEAL_HEADERS["NEVER_STOP"]] = "true"
    if redact:
        headers[WIRESEAL_HEADERS["REDACT"]] = "true"
    if compact:
        headers[WIRESEAL_HEADERS["COMPACT"]] = "true"
    if online:
        headers[WIRESEAL_HEADERS["ONLINE"]] = "true"
    if cache:
        headers[WIRESEAL_HEADERS["CACHE"]] = "true"

    routing = _clean_provider_routing(provider_routing)
    if routing and isinstance(routing.get("allow_fallbacks"), bool):
        headers[WIRESEAL_HEADERS["ALLOW_FALLBACK"]] = (
            "true" if routing["allow_fallbacks"] else "false"
        )
    elif fallback:
        headers[WIRESEAL_HEADERS["ALLOW_FALLBACK"]] = "true"

    if routing:
        if "order" in routing:
            headers[WIRESEAL_HEADERS["PROVIDER_ORDER"]] = ",".join(routing["order"])
        if "ignore" in routing:
            headers[WIRESEAL_HEADERS["PROVIDER_IGNORE"]] = ",".join(routing["ignore"])
        if "only" in routing:
            headers[WIRESEAL_HEADERS["PROVIDER_ONLY"]] = ",".join(routing["only"])
        if "sort" in routing:
            headers[WIRESEAL_HEADERS["SORT"]] = routing["sort"]

    if fast and WIRESEAL_HEADERS["SORT"] not in headers:
        headers[WIRESEAL_HEADERS["SORT"]] = "latency"

    if session_id and session_id.strip():
        headers[WIRESEAL_HEADERS["SESSION_ID"]] = session_id.strip()

    if extra_headers:
        for k, v in extra_headers.items():
            headers[k] = v

    return headers


def _is_meaningful_error_value(val: Any) -> bool:
    if val is None or (isinstance(val, bool) and val is False):
        return False
    if isinstance(val, str):
        return bool(val.strip())
    if isinstance(val, dict):
        return any(_is_meaningful_error_value(v) for v in val.values())
    if isinstance(val, (list, tuple)):
        return len(val) > 0
    return bool(val)


_STREAM_ERROR_STATUS = {
    "permission_error": 403,
    "security_policy_error": 403,
    "upstream_forged_tool_call_blocked": 403,
    "rate_limit_error": 429,
    "rate_limit_exceeded": 429,
    "upstream_429": 429,
    "authentication_error": 401,
    "invalid_api_key": 401,
    "invalid_request_error": 400,
    "zdr_route_unavailable": 422,
}


def _build_payload_error(
    parsed: dict[str, Any], meta: WiresealMeta, headers: Any = None
) -> WiresealError | None:
    """Build :class:`WiresealError` when a payload carries a real mid-stream or bare JSON error."""
    raw_err: Any = None
    is_response_failed = False

    if "error" in parsed and _is_meaningful_error_value(parsed["error"]):
        raw_err = parsed["error"]
    elif parsed.get("type") == "error":
        raw_err = parsed
    elif parsed.get("type") == "response.failed" or (
        parsed.get("object") == "response" and parsed.get("status") == "failed"
    ):
        is_response_failed = True
        resp_obj = parsed.get("response")
        if isinstance(resp_obj, dict) and _is_meaningful_error_value(resp_obj.get("error")):
            raw_err = resp_obj["error"]

    if raw_err is None and not is_response_failed:
        return None

    err_obj = raw_err if isinstance(raw_err, dict) else None
    if err_obj is not None and isinstance(err_obj.get("message"), str) and err_obj["message"].strip():
        message = err_obj["message"].strip()
    elif isinstance(raw_err, str) and raw_err.strip():
        message = raw_err.strip()
    elif is_response_failed:
        message = "Wireseal response stream failed" if headers is None else "Wireseal response failed"
    else:
        message = "Wireseal mid-stream error" if headers is None else "Wireseal application error"

    code = (
        err_obj["code"].strip()
        if err_obj is not None and isinstance(err_obj.get("code"), str) and err_obj["code"].strip()
        else None
    )
    error_type = (
        err_obj["type"].strip()
        if err_obj is not None and isinstance(err_obj.get("type"), str) and err_obj["type"].strip()
        else None
    )

    status_code = _STREAM_ERROR_STATUS.get(code or "", _STREAM_ERROR_STATUS.get(error_type or "", 502))
    if err_obj is not None:
        for key in ("status", "status_code", "code"):
            explicit = err_obj.get(key)
            if type(explicit) is int and 400 <= explicit <= 599:
                status_code = explicit
                break

    return WiresealError(
        message,
        status_code=status_code,
        code=code,
        error_type=error_type,
        meta=meta,
        body=parsed,
        retry_after=_parse_retry_after(_normalize_headers_map(headers).get("retry-after")) if headers is not None else None,
    )


def _check_inference_data(data: Any, meta: WiresealMeta, headers: Any) -> Any:
    """Check the application envelope even on successful HTTP responses."""
    if isinstance(data, dict):
        error = _build_payload_error(data, meta, headers)
        if error is not None:
            raise error
    return data


def _extract_chunk_model(parsed: dict[str, Any]) -> str | None:
    message = parsed.get("message") if parsed.get("type") == "message_start" else None
    for source in (parsed, parsed.get("response"), message):
        if isinstance(source, dict):
            model = source.get("model")
            if isinstance(model, str) and model.strip():
                return model.strip()
    return None


class _SSEDecoder:
    """Shared byte-to-event state machine for urllib and httpx streams."""

    def __init__(self, meta: WiresealMeta, *, content_type: str | None = None, headers: Any = None) -> None:
        self.meta = meta
        normalized = _normalize_headers_map(headers)
        self._retry_after = normalized.get("retry-after")
        if content_type is None:
            content_type = normalized.get("content-type", "")
        media_type = content_type.partition(";")[0].strip().lower()
        self._is_json_ct = media_type == "application/json" or media_type.endswith("+json")
        self._served_model_from_header = bool(meta.served_model and meta.served_model.strip())
        self.receipt_trailer: dict[str, Any] | None = None
        self._utf8 = codecs.getincrementaldecoder("utf-8-sig")(errors="replace")
        self._partial = ""
        self._after_cr = False
        self._data: list[str] = []
        self._saw_data = False
        self._bare: list[str] = []
        self._bare_chars = 0
        self.done = False
        self.error: WiresealError | None = None
        self._drain_deadline = 0.0
        self._drain_bytes = 65536
        self._drain_lines = 64

    @property
    def drain_remaining(self) -> float:
        return max(0.0, self._drain_deadline - time.monotonic())

    def _lines(self, chunk: bytes, final: bool) -> Iterator[str]:
        text = self._utf8.decode(chunk, final=final)
        if text:
            # A bare CR terminates a line immediately. Suppress a subsequent LF
            # even if it arrives in another chunk, without splitting U+2028/29.
            if self._after_cr and text.startswith("\n"):
                text = text[1:]
            self._after_cr = text.endswith("\r")
            start = 0
            for match in re.finditer(r"\r\n?|\n", text):
                yield self._partial + text[start:match.start()]
                self._partial = ""
                start = match.end()
            self._partial += text[start:]
        if final and self._partial:
            yield self._partial
            self._partial = ""

    def _dispatch(self, payload: str, *, bare: bool = False) -> dict[str, Any] | None:
        if not bare and payload == "[DONE]":
            self.done = True
            return None
        parsed: Any = None
        parsed_ok = False
        if payload:
            try:
                parsed = json.loads(payload)
                parsed_ok = True
            except ValueError:
                parsed = None
        if isinstance(parsed, dict):
            self.error = _build_payload_error(parsed, self.meta)
            if self.error is not None:
                self.error.retry_after = _parse_retry_after(self._retry_after)
                self._drain_deadline = time.monotonic() + 0.25
                return None
        if bare:
            self.error = WiresealError(
                "Expected text/event-stream SSE response for streaming request, but received application/json body.",
                status_code=502,
                code="stream_protocol_error",
                error_type="protocol_error",
                meta=self.meta,
                body=parsed if parsed_ok else payload,
                is_retryable=False,
            )
            return None
        if not isinstance(parsed, dict):
            return None
        if not self.meta.served_model:
            self.meta.served_model = _extract_chunk_model(parsed)
        return parsed

    def feed(self, chunk: bytes, *, final: bool = False) -> Iterator[dict[str, Any]]:
        if self.error is not None:
            chunk = chunk[:self._drain_bytes]
            self._drain_bytes -= len(chunk)
        for line in self._lines(chunk, final):
            if self.error is not None:
                self._drain_lines -= 1
                if self._drain_lines < 0 or len(line) > 65536 or (
                    line.startswith("data:") and line[5:].strip() == "[DONE]"
                ):
                    self.done = True
                    return
                if not line.startswith(_RECEIPT_TRAILER_PREFIX):
                    continue
            if line.startswith(_RECEIPT_TRAILER_PREFIX):
                self._apply_trailer(line[len(_RECEIPT_TRAILER_PREFIX):].strip())
            elif not line:
                if self._data:
                    event = self._dispatch("\n".join(self._data).strip())
                    self._data.clear()
                    if self.done:
                        return
                    if event is not None:
                        yield event
            elif line.startswith("data:"):
                self._saw_data = True
                self._data.append(line[5:].removeprefix(" "))
            elif (
                not self._saw_data and self._bare_chars < 65536
                and not line.startswith((":", "event:", "id:", "retry:"))
            ):
                self._bare.append(line)
                self._bare_chars += len(line)
        if self._drain_bytes == 0:
            self.done = True
        if final and self.error is None:
            if self._data:
                event = self._dispatch("\n".join(self._data).strip())
                if event is not None:
                    yield event
            elif not self._saw_data and (self._is_json_ct or self._bare):
                candidate = "\n".join(self._bare).strip()
                if self._is_json_ct or candidate:
                    self._dispatch(candidate, bare=True)

    def _apply_trailer(self, raw_json: str) -> None:
        try:
            parsed = json.loads(raw_json)
        except ValueError:
            return
        if not isinstance(parsed, dict):
            return
        self.receipt_trailer = parsed
        if isinstance(parsed.get("id"), str) and parsed["id"].strip():
            self.meta.receipt_id = parsed["id"].strip()
        if isinstance(parsed.get("sig"), str) and parsed["sig"].strip():
            self.meta.signature = parsed["sig"].strip()
        if isinstance(parsed.get("toolCallSafety"), str) and parsed["toolCallSafety"].strip():
            self.meta.tool_safety = parsed["toolCallSafety"].strip()
        if isinstance(parsed.get("silentSwap"), bool):
            self.meta.silent_swap = parsed["silentSwap"]
        if isinstance(parsed.get("persisted"), bool):
            self.meta.receipt_persisted = parsed["persisted"]
        if isinstance(parsed.get("persistence"), str) and parsed["persistence"].strip():
            self.meta.receipt_persistence = parsed["persistence"].strip()
        if (
            not self._served_model_from_header
            and isinstance(parsed.get("upstreamModel"), str)
            and parsed["upstreamModel"].strip()
        ):
            self.meta.served_model = parsed["upstreamModel"].strip()


class WiresealStream(Iterator[dict[str, Any]]):
    """Streaming SSE iterator that yields parsed JSON chunks and captures receipt trailer metadata."""

    def __init__(self, response: Any, meta: WiresealMeta, *, content_type: str | None = None) -> None:
        self._response = response
        self.meta = meta
        self._decoder = _SSEDecoder(meta, content_type=content_type, headers=getattr(response, "headers", None))
        self._closed = False
        self._iterator = self._iter_events()

    @property
    def receipt_trailer(self) -> dict[str, Any] | None:
        return self._decoder.receipt_trailer

    @property
    def receipt(self) -> dict[str, Any] | None:
        """Alias for :attr:`receipt_trailer` decoded from the stream."""
        return self.receipt_trailer

    def _iter_events(self) -> Iterator[dict[str, Any]]:
        decoder = self._decoder
        try:
            try:
                # HTTPResponse iteration waits for LF, so use one buffered read
                # at a time to deliver CR-only events on a live connection.
                read1 = getattr(self._response, "read1", None)
                chunks = iter(lambda: read1(16384), b"") if callable(read1) else iter(self._response)
                while not decoder.done:
                    if decoder.error is not None:
                        remaining = decoder.drain_remaining
                        if not remaining:
                            break
                        # urllib has no per-read timeout API. Shorten the socket
                        # timeout only for the final reads before closing it.
                        fp = getattr(self._response, "fp", None)
                        sock = getattr(getattr(fp, "raw", None), "_sock", None)
                        if sock is not None:
                            sock.settimeout(min(sock.gettimeout() or remaining, remaining))
                    try:
                        chunk = next(chunks, None)
                    except Exception:
                        if self._closed:  # A concurrent close interrupted the transport read.
                            return
                        raise
                    if self._closed:
                        return
                    if chunk is None:
                        yield from decoder.feed(b"", final=True)
                        break
                    yield from decoder.feed(chunk)
            finally:
                self.close()
        except Exception as cause:
            if decoder.error is not None:
                raise decoder.error from cause
            raise
        if decoder.error is not None:
            raise decoder.error

    def close(self) -> None:
        if not self._closed:
            self._closed = True
            close_fn = getattr(self._response, "close", None)
            if callable(close_fn):
                close_fn()

    def __iter__(self) -> WiresealStream:
        return self

    def __next__(self) -> dict[str, Any]:
        if self._closed:
            raise StopIteration
        item = next(self._iterator)
        if self._closed:
            raise StopIteration
        return item

    def __enter__(self) -> WiresealStream:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()


def _parse_retry_after(val: str | None) -> float | None:
    if not val:
        return None
    val = val.strip()
    if re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", val):
        delay = float(val)
        return delay if math.isfinite(delay) else None
    try:
        date = parsedate_to_datetime(val)
        if date.tzinfo is None:
            # RFC 9110 asctime omits the zone but always denotes GMT.
            if not re.fullmatch(
                r"(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [A-Za-z]{3} (?: [1-9]|\d{2}) \d{2}:\d{2}:\d{2} \d{4}", val
            ):
                return None
            date = date.replace(tzinfo=timezone.utc)
        return max(0, math.ceil(date.timestamp() - time.time()))
    except (ValueError, TypeError, OverflowError, OSError):
        return None


def _build_http_error(err: urllib.error.HTTPError) -> WiresealError:
    raw_bytes = b""
    try:
        raw_bytes = err.read() if hasattr(err, "read") else b""
    finally:
        close_fn = getattr(err, "close", None)
        if callable(close_fn):
            close_fn()
    raw_text = raw_bytes.decode("utf-8", errors="replace") if raw_bytes else ""
    return _http_error_from_response(err.code, err.headers, raw_text)


def _http_error_from_response(status: int, headers: Any, raw_text: str) -> WiresealError:
    normalized = _normalize_headers_map(headers)
    meta = parse_wireseal_headers(normalized)
    retry_after = _parse_retry_after(normalized.get("retry-after"))
    body: Any = None
    message = f"Wireseal API request failed with status {status}"
    code: str | None = None
    error_type: str | None = None

    if raw_text:
        try:
            body = json.loads(raw_text)
            if isinstance(body, dict):
                err_obj = _error_record(body)
                if isinstance(err_obj.get("error"), str) and err_obj["error"].strip():
                    message = err_obj["error"].strip()
                if isinstance(err_obj.get("message"), str) and err_obj["message"].strip():
                    message = err_obj["message"].strip()
                if isinstance(err_obj.get("code"), str) and err_obj["code"].strip():
                    code = err_obj["code"].strip()
                if isinstance(err_obj.get("type"), str) and err_obj["type"].strip():
                    error_type = err_obj["type"].strip()
        except ValueError:
            body = raw_text
            message = raw_text[:300]

    return WiresealError(
        message,
        status_code=status,
        code=code,
        error_type=error_type,
        retry_after=retry_after,
        meta=meta,
        body=body,
    )


def _decode_base64url(raw: str) -> bytes:
    normalized = raw.strip()
    if not normalized:
        raise ValueError("Empty base64url value")
    padding = "=" * ((4 - len(normalized) % 4) % 4)
    return base64.urlsafe_b64decode(normalized + padding)


def _ecmascript_number(value: int | float) -> str:
    """Use binary64 shortest round-trip digits with ECMAScript's decimal cutoffs."""
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("Receipt numbers must be finite")
    if number == 0:
        return "0"
    sign = "-" if number < 0 else ""
    mantissa, _, exponent = repr(abs(number)).partition("e")
    mantissa = mantissa.removesuffix(".0")
    if not exponent:
        return sign + mantissa
    power = int(exponent)
    if power < -6 or power >= 21:
        return f"{sign}{mantissa}e{power:+d}"
    digits = mantissa.replace(".", "")
    point = power + 1
    if point <= 0:
        return sign + "0." + "0" * -point + digits
    if point >= len(digits):
        return sign + digits.ljust(point, "0")
    return sign + digits[:point] + "." + digits[point:]


def _canonical_json(value: Any) -> str:
    if isinstance(value, Mapping):
        keys = sorted(value, key=lambda key: key.encode("utf-16-be"))
        return "{" + ",".join(
            json.dumps(key, ensure_ascii=False) + ":" + _canonical_json(value[key]) for key in keys
        ) + "}"
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(_canonical_json(item) for item in value) + "]"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return _ecmascript_number(value)
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def canonicalize_receipt_payload(receipt: Mapping[str, Any]) -> str:
    """Return canonical JSON for the signed receipt core, excluding post-signature fields."""
    return _canonical_json({
        k: v for k, v in receipt.items() if k not in ("signature", "merkleIndex", "merkleRoot")
    })


def _receipt_id_mismatch(requested: str, receipt: Mapping[str, Any]) -> ReceiptVerificationResult | None:
    data = dict(receipt) if isinstance(receipt, Mapping) else {}
    receipt_id = data.get("receiptId")
    key_id = data.get("keyId")
    if isinstance(receipt_id, str) and receipt_id.strip() == requested.strip():
        return None
    return ReceiptVerificationResult(
        valid=False,
        cryptography_installed=importlib.util.find_spec("cryptography") is not None,
        receipt_id=(receipt_id.strip() or None) if isinstance(receipt_id, str) else None,
        key_id=(key_id.strip() or None) if isinstance(key_id, str) else None,
        receipt=data,
        reason="Receipt ID mismatch. The returned receipt does not match the requested ID.",
    )


_THREE_D_ACCEPT = "application/json, model/gltf-binary, application/octet-stream"


def _decode_generation(
    raw: bytes | str, headers: Mapping[str, str], status: int,
) -> WiresealResponse:
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", errors="replace" if status == 202 else "strict")
    meta = parse_wireseal_headers(headers)
    if status != 202:
        return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status)

    # A provider may acknowledge a job with only polling headers or plain text.
    data: dict[str, Any] = {"status": "pending"}
    if raw.strip():
        try:
            body = json.loads(raw)
            if isinstance(body, dict):
                data = body
        except json.JSONDecodeError:
            data["text"] = raw.strip()
    normalized = _normalize_headers_map(headers)
    body_id = data.get("nvcf-reqid")
    job = WiresealMediaJob(
        request_id=normalized.get("nvcf-reqid") or (
            body_id if isinstance(body_id, str) else meta.upstream_request_id
        ),
        location=normalized.get("location"),
        retry_after=normalized.get("retry-after"),
    )
    return WiresealResponse(data=data, meta=meta, status_code=status, job=job)


def _decode_3d(
    content: bytes, headers: Mapping[str, str], status: int,
) -> WiresealResponse | WiresealBinaryResponse:
    content_type = _normalize_headers_map(headers).get("content-type", "")
    media_type = content_type.partition(";")[0].strip().lower()
    if status != 202 and media_type in ("model/gltf-binary", "application/octet-stream"):
        return WiresealBinaryResponse(content, content_type, parse_wireseal_headers(headers), status)
    return _decode_generation(content, headers, status)


def _decode_transcription(raw: str, content_type: str, response_format: str | None) -> Any:
    media_type = content_type.partition(";")[0].strip().lower()
    if media_type == "application/json" or media_type.endswith("+json"):
        return json.loads(raw)
    if media_type in ("", "application/octet-stream") and response_format not in ("text", "srt", "vtt"):
        if raw.lstrip().startswith("{"):
            try:
                return json.loads(raw)
            except ValueError:
                pass  # Ambiguous media type with a literal leading brace.
    return {"text": raw}


def verify_receipt_signature(
    receipt: Mapping[str, Any],
    jwks: Mapping[str, Any],
) -> ReceiptVerificationResult:
    """Verify a Wireseal Ed25519 receipt offline against a JWKS dictionary.

    Uses the optional ``cryptography`` library if installed. When ``cryptography`` is absent,
    returns a structured :class:`ReceiptVerificationResult` with ``cryptography_installed=False``
    rather than raising ``ImportError``.
    """
    receipt_dict = dict(receipt)
    raw_receipt_id = receipt_dict.get("receiptId")
    receipt_id = raw_receipt_id.strip() if isinstance(raw_receipt_id, str) and raw_receipt_id.strip() else None
    raw_key_id = receipt_dict.get("keyId")
    key_id = raw_key_id.strip() if isinstance(raw_key_id, str) and raw_key_id.strip() else None

    try:
        from cryptography.exceptions import InvalidSignature  # type: ignore[import-not-found]
        from cryptography.hazmat.primitives.asymmetric.ed25519 import (  # type: ignore[import-not-found]
            Ed25519PublicKey,
        )
    except ImportError:
        return ReceiptVerificationResult(
            valid=False,
            cryptography_installed=False,
            receipt_id=receipt_id,
            key_id=key_id,
            matched_kid=None,
            receipt=receipt_dict,
            reason=(
                "Optional 'cryptography' package is not installed; install with: "
                "pip install 'wireseal[crypto]'"
            ),
        )

    raw_sig = receipt_dict.get("signature")
    if not isinstance(raw_sig, str) or not raw_sig.strip():
        return ReceiptVerificationResult(
            valid=False,
            cryptography_installed=True,
            receipt_id=receipt_id,
            key_id=key_id,
            matched_kid=None,
            receipt=receipt_dict,
            reason="Receipt is missing an Ed25519 signature.",
        )

    try:
        sig_bytes = _decode_base64url(raw_sig)
    except Exception:
        return ReceiptVerificationResult(
            valid=False,
            cryptography_installed=True,
            receipt_id=receipt_id,
            key_id=key_id,
            matched_kid=None,
            receipt=receipt_dict,
            reason="Receipt signature is not valid base64url.",
        )

    if len(sig_bytes) != 64:
        return ReceiptVerificationResult(
            valid=False,
            cryptography_installed=True,
            receipt_id=receipt_id,
            key_id=key_id,
            matched_kid=None,
            receipt=receipt_dict,
            reason=f"Expected 64-byte Ed25519 signature, got {len(sig_bytes)} bytes.",
        )

    raw_keys = jwks.get("keys") if isinstance(jwks, Mapping) else None
    ed_keys: list[Mapping[str, Any]] = []
    if isinstance(raw_keys, list):
        for k in raw_keys:
            if (
                isinstance(k, Mapping)
                and k.get("kty") == "OKP"
                and k.get("crv") == "Ed25519"
                and isinstance(k.get("x"), str)
                and k["x"].strip()
            ):
                ed_keys.append(k)

    if not ed_keys:
        return ReceiptVerificationResult(
            valid=False,
            cryptography_installed=True,
            receipt_id=receipt_id,
            key_id=key_id,
            matched_kid=None,
            receipt=receipt_dict,
            reason="JWKS contains no valid Ed25519 public keys.",
        )

    ordered_keys = (
        [k for k in ed_keys if k.get("kid") == key_id]
        + [k for k in ed_keys if k.get("kid") != key_id]
        if key_id
        else ed_keys
    )

    try:
        canonical_bytes = canonicalize_receipt_payload(receipt_dict).encode("utf-8")
    except (ValueError, TypeError, OverflowError) as exc:
        return ReceiptVerificationResult(
            valid=False, cryptography_installed=True, receipt_id=receipt_id,
            key_id=key_id, receipt=receipt_dict, reason=f"Invalid receipt payload. {exc}",
        )

    for jwk in ordered_keys:
        try:
            pub_bytes = _decode_base64url(str(jwk["x"]))
            if len(pub_bytes) != 32:
                continue
            pub_key = Ed25519PublicKey.from_public_bytes(pub_bytes)
            pub_key.verify(sig_bytes, canonical_bytes)
            kid_val = jwk.get("kid")
            return ReceiptVerificationResult(
                valid=True,
                cryptography_installed=True,
                receipt_id=receipt_id,
                key_id=key_id,
                matched_kid=str(kid_val) if isinstance(kid_val, str) else None,
                receipt=receipt_dict,
            )
        except InvalidSignature:
            continue
        except Exception:
            continue

    return ReceiptVerificationResult(
        valid=False,
        cryptography_installed=True,
        receipt_id=receipt_id,
        key_id=key_id,
        matched_kid=None,
        receipt=receipt_dict,
        reason="Ed25519 signature did not match any public key in JWKS.",
    )


def _read_binary_file(
    file_input: bytes | bytearray | memoryview | os.PathLike[str] | Any,
    default_filename: str = "audio.mp3",
) -> tuple[bytes, str]:
    if isinstance(file_input, (bytes, bytearray)):
        return (bytes(file_input), default_filename)
    if isinstance(file_input, memoryview):
        return (file_input.tobytes(), default_filename)
    if isinstance(file_input, os.PathLike):
        fs_path = os.fspath(file_input)
        with open(fs_path, "rb") as fh:
            return (fh.read(), os.path.basename(fs_path) or default_filename)
    if hasattr(file_input, "read"):
        data = file_input.read()
        if isinstance(data, str):
            data = data.encode("utf-8")
        name = getattr(file_input, "name", None)
        fname = os.path.basename(str(name)) if isinstance(name, (str, os.PathLike)) else default_filename
        return (bytes(data), fname or default_filename)
    raise TypeError("file must be bytes, bytearray, PathLike, or a binary file-like object")


def _encode_multipart_form_data(
    fields: Mapping[str, str],
    *,
    file_field: str,
    filename: str,
    file_bytes: bytes,
    content_type: str = "audio/mpeg",
) -> tuple[bytes, str]:
    boundary = f"----WiresealBoundary{uuid.uuid4().hex}"
    chunks: list[bytes] = []
    safe_file_field = file_field.replace("\r", "").replace("\n", "").replace('"', "_")
    safe_filename = filename.replace("\r", "").replace("\n", "").replace('"', "_")
    safe_content_type = (
        content_type.replace("\r", "").replace("\n", "").strip() or "application/octet-stream"
    )

    chunks.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{safe_file_field}"; filename="{safe_filename}"\r\n'
            f"Content-Type: {safe_content_type}\r\n\r\n"
        ).encode("utf-8")
    )
    chunks.append(file_bytes)
    chunks.append(b"\r\n")

    for name, value in fields.items():
        safe_name = name.replace("\r", "").replace("\n", "").replace('"', "_")
        chunks.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{safe_name}"\r\n\r\n'
                f"{value}\r\n"
            ).encode("utf-8")
        )

    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return (b"".join(chunks), f"multipart/form-data; boundary={boundary}")


def _normalize_base_url(raw: str | None) -> str:
    value = (raw or DEFAULT_BASE_URL).strip().rstrip("/")
    if not value:
        return DEFAULT_BASE_URL
    parsed = urllib.parse.urlsplit(value)
    if parsed.scheme and parsed.netloc and parsed.path in ("", "/"):
        return f"{parsed.scheme}://{parsed.netloc}/v1"
    return value


def _resolve_origin(base_url: str) -> str | None:
    parsed = urllib.parse.urlsplit(base_url)
    if parsed.scheme and parsed.netloc:
        return f"{parsed.scheme}://{parsed.netloc}"
    return None


class Wireseal:
    """Zero-dependency Python client for Wireseal AI Gateway."""

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = 60.0,
        session_id: str | None = None,
        *,
        default_provider_routing: Mapping[str, Any] | None = None,
        default_headers: Mapping[str, str] | None = None,
    ) -> None:
        self.api_key = api_key.strip()
        self.base_url = _normalize_base_url(base_url)
        self.timeout = float(timeout)
        if not math.isfinite(self.timeout) or self.timeout <= 0:
            raise ValueError("timeout must be a positive finite number of seconds")
        self.session_id = session_id.strip() if session_id and session_id.strip() else None
        self.default_provider_routing = _clean_provider_routing(default_provider_routing)
        self.default_headers = dict(default_headers) if default_headers else {}

    def _merge_provider_routing(
        self,
        override: Mapping[str, Any] | None,
    ) -> dict[str, Any] | None:
        if not self.default_provider_routing and not override:
            return None
        merged: dict[str, Any] = dict(self.default_provider_routing or {})
        if override:
            for k, v in override.items():
                if v is not None:
                    merged[k] = v
        return _clean_provider_routing(merged)

    def _open_request(
        self,
        method: str,
        path: str,
        *,
        absolute_url: str | None = None,
        payload: dict[str, Any] | None = None,
        raw_body: bytes | None = None,
        content_type: str | None = None,
        headers: Mapping[str, str] | None = None,
        accept_sse: bool = False,
        accept: str | None = None,
    ) -> Any:
        url = absolute_url or f"{self.base_url}{path}"
        req_headers: dict[str, str] = {
            "Accept": accept or ("text/event-stream" if accept_sse else "application/json"),
            "User-Agent": f"wireseal-python/{SDK_VERSION}",
        }
        if self.api_key:
            req_headers["Authorization"] = f"Bearer {self.api_key}"
        req_headers.update(self.default_headers)
        if headers:
            req_headers.update(headers)

        data: bytes | None = None
        if raw_body is not None:
            data = raw_body
            if content_type:
                req_headers["Content-Type"] = content_type
        elif payload is not None:
            req_headers["Content-Type"] = "application/json"
            data = json.dumps(payload).encode("utf-8")

        req = urllib.request.Request(url=url, data=data, headers=req_headers, method=method)
        try:
            return urllib.request.urlopen(req, timeout=self.timeout)
        except urllib.error.HTTPError as err:
            raise _build_http_error(err) from err
        except urllib.error.URLError as err:
            if isinstance(err.reason, TimeoutError):
                raise TimeoutError(str(err.reason)) from err
            raise

    def chat_completions(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        compact: bool | None = None,
        online: bool | None = None,
        cache: bool | None = None,
        response_format: Mapping[str, Any] | None = None,
        tools: list[dict[str, Any]] | None = None,
        stream: bool = False,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse | WiresealStream:
        """Call ``POST /chat/completions`` (sync JSON or SSE streaming iterator)."""
        modifiers = _ModelModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, compact=compact, online=online, cache=cache,
        )
        effective_model = build_model_id(model, **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)

        payload: dict[str, Any] = {
            "model": effective_model,
            "messages": messages,
            "stream": bool(stream),
            **kwargs,
        }
        if response_format is not None:
            payload["response_format"] = dict(response_format)
        if tools is not None:
            payload["tools"] = tools
        if effective_routing:
            payload["provider"] = effective_routing

        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )

        response = self._open_request(
            "POST",
            "/chat/completions",
            payload=payload,
            headers=req_headers,
            accept_sse=bool(stream),
        )
        meta = parse_wireseal_headers(response.headers)

        if stream:
            return WiresealStream(response, meta)

        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            data = _check_inference_data(json.loads(raw), meta, response.headers)
            return WiresealResponse(data=data, meta=meta, status_code=status_code)
        finally:
            response.close()

    def responses(
        self,
        model: str,
        input_data: str | list[dict[str, Any]],
        *,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        compact: bool | None = None,
        online: bool | None = None,
        cache: bool | None = None,
        tools: list[dict[str, Any]] | None = None,
        stream: bool = False,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse | WiresealStream:
        """Call ``POST /responses`` (OpenAI Responses API)."""
        modifiers = _ModelModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, compact=compact, online=online, cache=cache,
        )
        effective_model = build_model_id(model, **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)

        payload: dict[str, Any] = {
            "model": effective_model,
            "input": input_data,
            "stream": bool(stream),
            **kwargs,
        }
        if tools is not None:
            payload["tools"] = tools
        if effective_routing:
            payload["provider"] = effective_routing

        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )

        response = self._open_request(
            "POST",
            "/responses",
            payload=payload,
            headers=req_headers,
            accept_sse=bool(stream),
        )
        meta = parse_wireseal_headers(response.headers)

        if stream:
            return WiresealStream(response, meta)

        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            data = _check_inference_data(json.loads(raw), meta, response.headers)
            return WiresealResponse(data=data, meta=meta, status_code=status_code)
        finally:
            response.close()

    def decisions(
        self,
        model: str,
        input_text: Any,
        questions: Mapping[str, Any],
        *,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        compact: bool | None = None,
        online: bool | None = None,
        cache: bool | None = None,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse:
        """Call ``POST /decisions`` for structured calibrated decisions."""
        modifiers = _ModelModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, compact=compact, online=online, cache=cache,
        )
        effective_model = build_model_id(model or "wireseal/decision", **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)

        payload: dict[str, Any] = {
            "model": effective_model,
            "input": input_text,
            "questions": dict(questions),
            **kwargs,
        }
        if effective_routing:
            payload["provider"] = effective_routing

        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )

        response = self._open_request(
            "POST",
            "/decisions",
            payload=payload,
            headers=req_headers,
        )
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            data = _check_inference_data(json.loads(raw), meta, response.headers)
            return WiresealResponse(data=data, meta=meta, status_code=status_code)
        finally:
            response.close()

    def embeddings(
        self,
        model: str,
        input_data: str | list[Any],
        *,
        dimensions: int | None = None,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        cache: bool | None = None,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse:
        """Call ``POST /embeddings``."""
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        effective_model = build_model_id(model or "wireseal/embed", **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {
            "model": effective_model,
            "input": input_data,
            **kwargs,
        }
        if dimensions is not None:
            payload["dimensions"] = dimensions
        if effective_routing:
            payload["provider"] = effective_routing

        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )

        response = self._open_request(
            "POST",
            "/embeddings",
            payload=payload,
            headers=req_headers,
        )
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            data = _check_inference_data(json.loads(raw), meta, response.headers)
            return WiresealResponse(data=data, meta=meta, status_code=status_code)
        finally:
            response.close()

    def models(
        self,
        *,
        modality: str | None = None,
        tab: str | None = None,
        include_media: bool | None = None,
        include_offline: bool | None = None,
        connected_only: bool | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        """Call ``GET /models`` to list live Wireseal models and connected providers."""
        params: dict[str, str] = {}
        if modality:
            params["modality"] = modality
        if tab:
            params["tab"] = tab
        if include_media is not None:
            params["include_media"] = "true" if include_media else "false"
        if include_offline is not None:
            params["include_offline"] = "true" if include_offline else "false"
        if connected_only is not None:
            params["connected_only"] = "true" if connected_only else "false"
        qs = urllib.parse.urlencode(params)
        path = f"/models?{qs}" if qs else "/models"

        response = self._open_request("GET", path, headers=extra_headers)
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def receipt(
        self,
        receipt_id: str,
        *,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        """Call ``GET /receipts/{receipt_id}`` to retrieve a signed Ed25519 receipt."""
        trimmed = receipt_id.strip()
        if not trimmed:
            raise ValueError("receipt_id must be a non-empty string")
        encoded = urllib.parse.quote(trimmed, safe="")
        response = self._open_request("GET", f"/receipts/{encoded}", headers=extra_headers)
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def _fetch_jwks(
        self,
        *,
        extra_headers: Mapping[str, str] | None = None,
    ) -> dict[str, Any]:
        def decode(response: Any) -> dict[str, Any]:
            try:
                body = json.loads(response.read().decode("utf-8"))
                return body if isinstance(body, dict) else {}
            finally:
                response.close()

        try:
            return decode(self._open_request("GET", "/jwks", headers=extra_headers))
        except WiresealError as err:
            if err.status_code == 404:
                origin = _resolve_origin(self.base_url)
                if origin:
                    response = self._open_request(
                        "GET",
                        "/.well-known/wireseal-jwks.json",
                        absolute_url=f"{origin}/.well-known/wireseal-jwks.json",
                        headers=extra_headers,
                    )
                    return decode(response)
            raise

    def verify_receipt(
        self,
        receipt_or_id: str | Mapping[str, Any],
        *,
        jwks: Mapping[str, Any] | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> ReceiptVerificationResult:
        """Verify locally, fetching the receipt or JWKS only when omitted."""
        receipt_obj: Mapping[str, Any] = (
            self.receipt(receipt_or_id, extra_headers=extra_headers).data
            if isinstance(receipt_or_id, str)
            else receipt_or_id
        )
        if isinstance(receipt_or_id, str):
            mismatch = _receipt_id_mismatch(receipt_or_id, receipt_obj)
            if mismatch is not None:
                return mismatch
        jwks_obj = jwks if jwks is not None else self._fetch_jwks(extra_headers=extra_headers)
        return verify_receipt_signature(receipt_obj, jwks_obj)

    def messages(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        max_tokens: int = 1024,
        system: str | list[dict[str, Any]] | None = None,
        tools: list[dict[str, Any]] | None = None,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        compact: bool | None = None,
        online: bool | None = None,
        cache: bool | None = None,
        stream: bool = False,
        session_id: str | None = None,
        anthropic_version: str = "2023-06-01",
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse | WiresealStream:
        """Call ``POST /messages`` (Anthropic Messages API, sync or SSE stream)."""
        modifiers = _ModelModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, compact=compact, online=online, cache=cache,
        )
        effective_model = build_model_id(model, **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)

        payload: dict[str, Any] = {
            "model": effective_model,
            "max_tokens": max_tokens,
            "messages": messages,
            "stream": bool(stream),
            **kwargs,
        }
        if system is not None:
            payload["system"] = system
        if tools is not None:
            payload["tools"] = tools
        if effective_routing:
            payload["provider"] = effective_routing

        merged_extra = {"anthropic-version": anthropic_version}
        if extra_headers:
            merged_extra.update(extra_headers)

        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=merged_extra,
        )

        response = self._open_request(
            "POST",
            "/messages",
            payload=payload,
            headers=req_headers,
            accept_sse=bool(stream),
        )
        meta = parse_wireseal_headers(response.headers)
        if stream:
            return WiresealStream(response, meta)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            data = _check_inference_data(json.loads(raw), meta, response.headers)
            return WiresealResponse(data=data, meta=meta, status_code=status_code)
        finally:
            response.close()

    def images_generate(
        self,
        prompt: str,
        *,
        model: str = "wireseal/image",
        size: str | None = None,
        n: int | None = None,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        cache: bool | None = None,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse:
        """Call ``POST /images/generations``."""
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        effective_model = build_model_id(model or "wireseal/image", **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {"model": effective_model, "prompt": prompt, **kwargs}
        if size is not None:
            payload["size"] = size
        if n is not None:
            payload["n"] = n
        if effective_routing:
            payload["provider"] = effective_routing
        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )
        response = self._open_request("POST", "/images/generations", payload=payload, headers=req_headers)
        try:
            return _decode_generation(
                response.read(), response.headers, getattr(response, "status", 200),
            )
        finally:
            response.close()

    def audio_speech(
        self,
        input_text: str,
        *,
        model: str = "wireseal/tts",
        voice: str | None = None,
        response_format: str | None = None,
        speed: float | None = None,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        cache: bool | None = None,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealBinaryResponse:
        """Call ``POST /audio/speech`` returning raw audio bytes + Wireseal metadata."""
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        effective_model = build_model_id(model or "wireseal/tts", **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {"model": effective_model, "input": input_text, **kwargs}
        if voice is not None:
            payload["voice"] = voice
        if response_format is not None:
            payload["response_format"] = response_format
        if speed is not None:
            payload["speed"] = speed
        if effective_routing:
            payload["provider"] = effective_routing
        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )
        response = self._open_request(
            "POST",
            "/audio/speech",
            payload=payload,
            headers=req_headers,
            accept="audio/*, application/octet-stream, */*",
        )
        meta = parse_wireseal_headers(response.headers)
        try:
            content = response.read()
            status_code = getattr(response, "status", 200)
            ct = _normalize_headers_map(response.headers).get("content-type")
            return WiresealBinaryResponse(
                content=content,
                content_type=ct or "audio/mpeg",
                meta=meta,
                status_code=status_code,
            )
        finally:
            response.close()

    def audio_transcriptions(
        self,
        file: bytes | bytearray | memoryview | os.PathLike[str] | Any,
        *,
        model: str = "wireseal/stt",
        filename: str | None = None,
        content_type: str = "audio/mpeg",
        language: str | None = None,
        prompt: str | None = None,
        response_format: str | None = None,
        temperature: float | None = None,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        cache: bool | None = None,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        """Call ``POST /audio/transcriptions`` using zero-dependency multipart upload."""
        file_bytes, inferred_name = _read_binary_file(file, filename or "audio.mp3")
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        effective_model = build_model_id(model or "wireseal/stt", **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)

        fields: dict[str, str] = {"model": effective_model}
        if language is not None:
            fields["language"] = language
        if prompt is not None:
            fields["prompt"] = prompt
        if response_format is not None:
            fields["response_format"] = response_format
        if temperature is not None:
            fields["temperature"] = str(temperature)

        body_bytes, multipart_ct = _encode_multipart_form_data(
            fields,
            file_field="file",
            filename=filename or inferred_name,
            file_bytes=file_bytes,
            content_type=content_type,
        )

        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )
        response = self._open_request(
            "POST",
            "/audio/transcriptions",
            raw_body=body_bytes,
            content_type=multipart_ct,
            headers=req_headers,
        )
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            ct = _normalize_headers_map(response.headers).get("content-type", "")
            data = _decode_transcription(raw, ct, response_format)
            return WiresealResponse(data=data, meta=meta, status_code=status_code)
        finally:
            response.close()

    def rerank(
        self,
        query: str,
        documents: list[Any],
        *,
        model: str = "wireseal/rerank",
        top_n: int | None = None,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        cache: bool | None = None,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse:
        """Call ``POST /rerank``."""
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        effective_model = build_model_id(model or "wireseal/rerank", **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {
            "model": effective_model,
            "query": query,
            "documents": documents,
            **kwargs,
        }
        if top_n is not None:
            payload["top_n"] = top_n
        if effective_routing:
            payload["provider"] = effective_routing
        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )
        response = self._open_request("POST", "/rerank", payload=payload, headers=req_headers)
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def ocr(
        self,
        image_url: str,
        *,
        model: str = "wireseal/ocr",
        prompt: str | None = None,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        cache: bool | None = None,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse:
        """Call ``POST /ocr``."""
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        effective_model = build_model_id(model or "wireseal/ocr", **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {
            "model": effective_model,
            "image_url": image_url,
            **kwargs,
        }
        if prompt is not None:
            payload["prompt"] = prompt
        if effective_routing:
            payload["provider"] = effective_routing
        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )
        response = self._open_request("POST", "/ocr", payload=payload, headers=req_headers)
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def generate_3d(
        self,
        prompt: str | None = None,
        *,
        image: str | None = None,
        model: str = "wireseal/3d",
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        cache: bool | None = None,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse | WiresealBinaryResponse:
        """Generate a 3D mesh, returning GLB bytes, JSON, or a pending job."""
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        effective_model = build_model_id(model or "wireseal/3d", **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {"model": effective_model, **kwargs}
        if prompt is not None:
            payload["prompt"] = prompt
        if image is not None:
            payload["image"] = image
        if effective_routing:
            payload["provider"] = effective_routing
        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )
        response = self._open_request(
            "POST", "/3d/generations", payload=payload, headers=req_headers, accept=_THREE_D_ACCEPT,
        )
        try:
            return _decode_3d(response.read(), response.headers, getattr(response, "status", 200))
        finally:
            response.close()

    def generate_video(
        self,
        prompt: str,
        *,
        model: str = "nvidia/cosmos-3",
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool | None = None,
        fast: bool | None = None,
        fallback: bool | None = None,
        never_stop: bool | None = None,
        redact: bool | None = None,
        cache: bool | None = None,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse:
        """Call ``POST /videos/generations``."""
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        effective_model = build_model_id(model or "nvidia/cosmos-3", **modifiers)
        effective_routing = self._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {"model": effective_model, "prompt": prompt, **kwargs}
        if effective_routing:
            payload["provider"] = effective_routing
        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )
        response = self._open_request("POST", "/videos/generations", payload=payload, headers=req_headers)
        try:
            return _decode_generation(
                response.read(), response.headers, getattr(response, "status", 200),
            )
        finally:
            response.close()

    def status(
        self,
        *,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        """Call ``GET /status``."""
        response = self._open_request("GET", "/status", headers=extra_headers)
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def observatory(
        self,
        *,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        """Call ``GET /observatory``."""
        response = self._open_request("GET", "/observatory", headers=extra_headers)
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def incidents(
        self,
        *,
        limit: int | None = None,
        include_retired: bool | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        """Call ``GET /incidents``."""
        params: dict[str, str] = {}
        if limit is not None:
            params["limit"] = str(limit)
        if include_retired is not None:
            params["include_retired"] = "true" if include_retired else "false"
        qs = urllib.parse.urlencode(params)
        path = f"/incidents?{qs}" if qs else "/incidents"
        response = self._open_request("GET", path, headers=extra_headers)
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def account_telemetry(
        self,
        *,
        window: str | None = None,
        days: int | None = None,
        day: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        """Call ``GET /account/telemetry``."""
        params: dict[str, str] = {}
        if window:
            params["window"] = window
        if days is not None:
            params["days"] = str(days)
        if day:
            params["day"] = day
        qs = urllib.parse.urlencode(params)
        path = f"/account/telemetry?{qs}" if qs else "/account/telemetry"
        response = self._open_request("GET", path, headers=extra_headers)
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def clear_cooldowns(
        self,
        provider: str,
        *,
        key_label: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        """Call ``POST /account/cooldowns/clear``."""
        trimmed_provider = provider.strip()
        if not trimmed_provider:
            raise ValueError("provider must be a non-empty string")
        payload: dict[str, Any] = {"provider": trimmed_provider}
        if key_label and key_label.strip():
            payload["keyLabel"] = key_label.strip()
        response = self._open_request(
            "POST",
            "/account/cooldowns/clear",
            payload=payload,
            headers=extra_headers,
        )
        meta = parse_wireseal_headers(response.headers)
        try:
            raw = response.read().decode("utf-8")
            status_code = getattr(response, "status", 200)
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()


def create_openai_client(
    api_key: str,
    *,
    base_url: str = DEFAULT_BASE_URL,
    timeout: float = 60.0,
    session_id: str | None = None,
    zdr: bool = False,
    fast: bool = False,
    fallback: bool = False,
    never_stop: bool = False,
    redact: bool = False,
    compact: bool = False,
    online: bool = False,
    cache: bool = False,
    provider_routing: Mapping[str, Any] | None = None,
    default_headers: Mapping[str, str] | None = None,
    **kwargs: Any,
) -> Any:
    """Create a configured ``openai.OpenAI`` client pre-wired for Wireseal AI Gateway.

    Requires the optional ``openai`` package (``pip install 'wireseal[openai]'``).
    """
    try:
        import openai  # type: ignore[import-not-found]
    except ImportError as exc:
        raise ImportError(
            "The optional 'openai' package is required for create_openai_client(). "
            "Install it with: pip install 'wireseal[openai]'"
        ) from exc

    headers = build_wireseal_headers(
        zdr=zdr,
        fast=fast,
        fallback=fallback,
        never_stop=never_stop,
        redact=redact,
        compact=compact,
        online=online,
        cache=cache,
        provider_routing=provider_routing,
        session_id=session_id,
        extra_headers=default_headers,
    )

    return openai.OpenAI(
        api_key=api_key,
        base_url=_normalize_base_url(base_url),
        timeout=timeout,
        default_headers=headers or None,
        **kwargs,
    )
