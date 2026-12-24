# SPDX-License-Identifier: Apache-2.0
"""Zero-dependency Python 3.10+ client for the Wireseal AI Gateway."""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from typing import Any

DEFAULT_BASE_URL = "https://api.wireseal.dev/v1"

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
    "STRUCTURED_OUTPUT": "X-Wireseal-Structured-Output",
    "RECEIPT_PERSISTED": "X-Wireseal-Receipt-Persisted",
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
    mapped_from: str | None = None
    redact_mode: str | None = None


@dataclass
class WiresealResponse:
    """Envelope pairing parsed JSON response data with structured Wireseal metadata."""

    data: dict[str, Any]
    meta: WiresealMeta
    status_code: int = 200


class WiresealError(Exception):
    """Structured error raised when the Wireseal AI Gateway returns a non-2xx HTTP status."""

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
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.error_type = error_type
        self.retry_after = retry_after
        self.meta = meta or WiresealMeta()
        self.body = body


def build_model_id(
    model: str,
    *,
    zdr: bool = False,
    fast: bool = False,
    fallback: bool = False,
    never_stop: bool = False,
    redact: bool = False,
    compact: bool = False,
    online: bool = False,
    cache: bool = False,
) -> str:
    """Build a canonical Wireseal model slug with composable trailing modifiers.

    Always preserves upstream ``:free`` suffixes and deduplicates existing trailing
    Wireseal modifiers without clobbering modifiers already encoded on ``model``.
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
        if enabled:
            active[key] = True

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
    if hasattr(headers, "items"):
        items = headers.items()  # type: ignore[union-attr]
    else:
        items = headers
    for key, val in items:
        if val is None:
            continue
        k = str(key).lower()
        v = ", ".join(str(x) for x in val) if isinstance(val, (list, tuple)) else str(val)
        lower_map[k] = v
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
    if not val:
        return None
    try:
        parsed = int(val)
        return parsed if parsed >= 0 else None
    except ValueError:
        return None


def _parse_optional_ratio(val: str | None) -> float | None:
    if not val:
        return None
    try:
        if val.endswith("%"):
            return float(val[:-1].strip()) / 100.0
        return float(val)
    except ValueError:
        return None


def _parse_csv(val: str | None) -> list[str]:
    if not val:
        return []
    return [part.strip() for part in val.split(",") if part.strip()]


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
                    if isinstance(item, str) and item.strip():
                        out.append(item.strip())
                    elif isinstance(item, dict) and isinstance(item.get("url"), str):
                        url = item["url"].strip()
                        if url:
                            out.append(url)
                return (len(out), out)
        except (ValueError, TypeError):
            pass
    urls = _parse_csv(val)
    return (len(urls), urls)


def parse_wireseal_headers(
    headers: Mapping[str, Any] | Iterable[tuple[str, str]] | None,
) -> WiresealMeta:
    """Parse Wireseal HTTP response headers into a typed :class:`WiresealMeta` dataclass."""
    hmap = _normalize_headers_map(headers)
    raw_upstream_id = _get_header(hmap, WIRESEAL_HEADERS["UPSTREAM_REQUEST_ID"])
    upstream_request_id = raw_upstream_id if raw_upstream_id and raw_upstream_id != "none" else None
    web_sources_count, web_source_urls = _parse_web_sources(
        _get_header(hmap, WIRESEAL_HEADERS["WEB_SOURCES"])
    )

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
        web_sources=web_sources_count,
        web_source_urls=web_source_urls,
        structured_output=_get_header(hmap, WIRESEAL_HEADERS["STRUCTURED_OUTPUT"]),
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
        if raw:
            items = [str(x).strip() for x in raw if str(x).strip()]
            if items:
                cleaned[list_key] = items
    sort_val = routing.get("sort")
    if isinstance(sort_val, str) and sort_val.strip():
        cleaned["sort"] = sort_val.strip()
    if isinstance(routing.get("allow_fallbacks"), bool):
        cleaned["allow_fallbacks"] = routing["allow_fallbacks"]
    return cleaned or None


def build_wireseal_headers(
    *,
    zdr: bool = False,
    fast: bool = False,
    fallback: bool = False,
    never_stop: bool = False,
    redact: bool = False,
    compact: bool = False,
    online: bool = False,
    cache: bool = False,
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


class WiresealStream(Iterator[dict[str, Any]]):
    """Streaming SSE iterator that yields parsed JSON chunks and captures receipt trailer metadata."""

    def __init__(self, response: Any, meta: WiresealMeta) -> None:
        self._response = response
        self.meta = meta
        self.receipt_trailer: dict[str, Any] | None = None
        self._closed = False
        self._iterator: Iterator[dict[str, Any]] = self._iter_events()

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

    def _iter_events(self) -> Iterator[dict[str, Any]]:
        data_lines: list[str] = []
        try:
            for raw_line in self._response:
                line = (
                    raw_line.decode("utf-8", errors="replace")
                    if isinstance(raw_line, (bytes, bytearray))
                    else str(raw_line)
                )
                line = line.rstrip("\r\n")
                if line == "":
                    if data_lines:
                        payload = "\n".join(data_lines).strip()
                        data_lines.clear()
                        if payload == "[DONE]":
                            return
                        if payload:
                            try:
                                parsed = json.loads(payload)
                                if isinstance(parsed, dict):
                                    yield parsed
                            except ValueError:
                                pass
                elif line.startswith(_RECEIPT_TRAILER_PREFIX):
                    self._apply_trailer(line[len(_RECEIPT_TRAILER_PREFIX) :].strip())
                elif line.startswith(":"):
                    continue
                elif line.startswith("data:"):
                    raw_data = line[5:]
                    data_lines.append(raw_data[1:] if raw_data.startswith(" ") else raw_data)

            if data_lines:
                payload = "\n".join(data_lines).strip()
                if payload and payload != "[DONE]":
                    try:
                        parsed = json.loads(payload)
                        if isinstance(parsed, dict):
                            yield parsed
                    except ValueError:
                        pass
        finally:
            self.close()

    def close(self) -> None:
        if not self._closed:
            self._closed = True
            close_fn = getattr(self._response, "close", None)
            if callable(close_fn):
                close_fn()

    def __iter__(self) -> WiresealStream:
        return self

    def __next__(self) -> dict[str, Any]:
        return next(self._iterator)

    def __enter__(self) -> WiresealStream:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()


def _parse_retry_after(val: str | None) -> float | None:
    if not val:
        return None
    try:
        return float(val.strip())
    except ValueError:
        return None


def _build_http_error(err: urllib.error.HTTPError) -> WiresealError:
    meta = parse_wireseal_headers(err.headers)
    retry_after = _parse_retry_after(err.headers.get("Retry-After") if err.headers else None)
    raw_bytes = err.read() if hasattr(err, "read") else b""
    raw_text = raw_bytes.decode("utf-8", errors="replace") if raw_bytes else ""
    body: Any = None
    message = f"Wireseal API request failed with status {err.code}"
    code: str | None = None
    error_type: str | None = None

    if raw_text:
        try:
            body = json.loads(raw_text)
            if isinstance(body, dict):
                err_obj = body.get("error") if isinstance(body.get("error"), dict) else body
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
        status_code=int(err.code),
        code=code,
        error_type=error_type,
        retry_after=retry_after,
        meta=meta,
        body=body,
    )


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
        self.base_url = (base_url.strip().rstrip("/")) or DEFAULT_BASE_URL
        self.timeout = float(timeout)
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
        payload: dict[str, Any] | None = None,
        headers: Mapping[str, str] | None = None,
        accept_sse: bool = False,
    ) -> Any:
        url = f"{self.base_url}{path}"
        req_headers: dict[str, str] = {
            "Accept": "text/event-stream" if accept_sse else "application/json",
            "User-Agent": "wireseal-python/1.0.1",
        }
        if self.api_key:
            req_headers["Authorization"] = f"Bearer {self.api_key}"
        req_headers.update(self.default_headers)
        if headers:
            req_headers.update(headers)

        data: bytes | None = None
        if payload is not None:
            req_headers["Content-Type"] = "application/json"
            data = json.dumps(payload).encode("utf-8")

        req = urllib.request.Request(url=url, data=data, headers=req_headers, method=method)
        try:
            return urllib.request.urlopen(req, timeout=self.timeout)
        except urllib.error.HTTPError as err:
            raise _build_http_error(err) from err

    def chat_completions(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool = False,
        fast: bool = False,
        fallback: bool = False,
        never_stop: bool = False,
        redact: bool = False,
        compact: bool = False,
        online: bool = False,
        cache: bool = False,
        response_format: Mapping[str, Any] | None = None,
        tools: list[dict[str, Any]] | None = None,
        stream: bool = False,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse | WiresealStream:
        """Call ``POST /chat/completions`` (sync JSON or SSE streaming iterator)."""
        effective_model = build_model_id(
            model,
            zdr=zdr,
            fast=fast,
            fallback=fallback,
            never_stop=never_stop,
            redact=redact,
            compact=compact,
            online=online,
            cache=cache,
        )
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
            zdr=zdr,
            fast=fast,
            fallback=fallback,
            never_stop=never_stop,
            redact=redact,
            compact=compact,
            online=online,
            cache=cache,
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
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def responses(
        self,
        model: str,
        input_data: str | list[dict[str, Any]],
        *,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool = False,
        fast: bool = False,
        fallback: bool = False,
        never_stop: bool = False,
        redact: bool = False,
        compact: bool = False,
        online: bool = False,
        cache: bool = False,
        tools: list[dict[str, Any]] | None = None,
        stream: bool = False,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse | WiresealStream:
        """Call ``POST /responses`` (OpenAI Responses API)."""
        effective_model = build_model_id(
            model,
            zdr=zdr,
            fast=fast,
            fallback=fallback,
            never_stop=never_stop,
            redact=redact,
            compact=compact,
            online=online,
            cache=cache,
        )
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
            zdr=zdr,
            fast=fast,
            fallback=fallback,
            never_stop=never_stop,
            redact=redact,
            compact=compact,
            online=online,
            cache=cache,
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
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def decisions(
        self,
        model: str,
        input_text: Any,
        questions: Mapping[str, Any],
        *,
        provider_routing: Mapping[str, Any] | None = None,
        zdr: bool = False,
        never_stop: bool = False,
        redact: bool = False,
        compact: bool = False,
        session_id: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse:
        """Call ``POST /decisions`` for structured calibrated decisions."""
        effective_model = build_model_id(
            model or "wireseal/decision",
            zdr=zdr,
            never_stop=never_stop,
            redact=redact,
            compact=compact,
        )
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
            zdr=zdr,
            never_stop=never_stop,
            redact=redact,
            compact=compact,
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
            return WiresealResponse(data=json.loads(raw), meta=meta, status_code=status_code)
        finally:
            response.close()

    def embeddings(
        self,
        model: str,
        input_data: str | list[Any],
        *,
        dimensions: int | None = None,
        extra_headers: Mapping[str, str] | None = None,
        **kwargs: Any,
    ) -> WiresealResponse:
        """Call ``POST /embeddings``."""
        payload: dict[str, Any] = {
            "model": model or "wireseal/embed",
            "input": input_data,
            **kwargs,
        }
        if dimensions is not None:
            payload["dimensions"] = dimensions

        response = self._open_request(
            "POST",
            "/embeddings",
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

    def models(
        self,
        *,
        modality: str | None = None,
        tab: str | None = None,
        include_media: bool | None = None,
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
        base_url=(base_url.strip().rstrip("/")) or DEFAULT_BASE_URL,
        timeout=timeout,
        default_headers=headers or None,
        **kwargs,
    )
