# SPDX-License-Identifier: Apache-2.0
"""Comprehensive unittest suite for the zero-dependency Wireseal Python SDK."""

from __future__ import annotations

import asyncio
import base64
import json
import sys
import threading
import types
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from unittest import mock

# Ensure `packages/python-sdk` is importable when running unittest discovery directly.
_PKG_ROOT = Path(__file__).resolve().parent.parent
if str(_PKG_ROOT) not in sys.path:
    sys.path.insert(0, str(_PKG_ROOT))

import wireseal  # noqa: E402
from wireseal import (  # noqa: E402
    AsyncWireseal,
    AsyncWiresealStream,
    ReceiptVerificationResult,
    Wireseal,
    WiresealBinaryResponse,
    WiresealError,
    WiresealMeta,
    WiresealResponse,
    WiresealStream,
    build_model_id,
    canonicalize_receipt_payload,
    create_openai_client,
    parse_wireseal_headers,
    verify_receipt_signature,
)


class _MockGatewayState:
    def __init__(self) -> None:
        self.last_method: str | None = None
        self.last_path: str | None = None
        self.last_headers: dict[str, str] = {}
        self.last_body: dict[str, Any] | None = None


def _make_handler(state: _MockGatewayState) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _capture_request(self) -> dict[str, Any] | None:
            state.last_method = self.command
            state.last_path = self.path
            state.last_headers = {k.lower(): v for k, v in self.headers.items()}
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length > 0:
                raw_bytes = self.rfile.read(length)
                ct = state.last_headers.get("content-type", "")
                if ct.startswith("multipart/form-data"):
                    state.last_body = {"_multipart_raw": raw_bytes.decode("latin-1")}
                    return state.last_body
                raw = raw_bytes.decode("utf-8")
                state.last_body = json.loads(raw)
                return state.last_body
            state.last_body = None
            return None

        def _send_json(
            self,
            payload: dict[str, Any],
            *,
            status: int = 200,
            headers: dict[str, str] | None = None,
        ) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            if headers:
                for k, v in headers.items():
                    self.send_header(k, v)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            self._capture_request()
            if self.path.startswith("/v1/models"):
                self._send_json(
                    {
                        "object": "list",
                        "data": [
                            {"id": "openai/gpt-6.2-sol", "object": "model"},
                            {"id": "wireseal/decision", "object": "model"},
                        ],
                    }
                )
                return

            if self.path.startswith("/v1/receipts/"):
                receipt_id = self.path.split("/v1/receipts/", 1)[1]
                signed_store = getattr(state, "signed_receipts", {})
                if receipt_id in signed_store:
                    self._send_json(signed_store[receipt_id])
                    return
                self._send_json(
                    {
                        "version": "1",
                        "receiptId": receipt_id,
                        "signature": "sig_receipt_lookup",
                    }
                )
                return

            if self.path == "/v1/jwks":
                jwks_payload = getattr(state, "jwks", {"keys": []})
                self._send_json(jwks_payload)
                return

            if self.path == "/v1/status":
                self._send_json({"source": "kv-snapshot", "models": []})
                return

            if self.path == "/v1/observatory":
                self._send_json(
                    {
                        "object": "observatory_snapshot",
                        "window": "24h",
                        "providers": [],
                        "fastest_routes": [],
                    }
                )
                return

            if self.path.startswith("/v1/incidents"):
                self._send_json({"object": "list", "count": 1, "data": [{"id": "inc_py_1"}]})
                return

            if self.path.startswith("/v1/account/telemetry"):
                self._send_json(
                    {
                        "userId": "u_py",
                        "day": "2026-12-24",
                        "requestsToday": 12,
                        "activeCooldowns": [],
                    }
                )
                return

            self.send_response(404)
            self.end_headers()

        def do_POST(self) -> None:  # noqa: N802
            parsed = self._capture_request() or {}

            if self.path == "/v1/chat/completions":
                if parsed.get("model") == "trigger/rate-limit":
                    err_body = json.dumps(
                        {
                            "error": {
                                "message": "Too many requests",
                                "type": "rate_limit_error",
                                "code": "rate_limited",
                            }
                        }
                    ).encode("utf-8")
                    self.send_response(429)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Retry-After", "12")
                    self.send_header("X-Wireseal-Failover-Count", "3")
                    self.send_header("X-Wireseal-Compat-Fallback", "json_schema")
                    self.send_header("Content-Length", str(len(err_body)))
                    self.end_headers()
                    self.wfile.write(err_body)
                    return

                if parsed.get("stream") is True:
                    if parsed.get("model") == "trigger/stream-security-error":
                        sse = (
                            'data: {"id":"chatcmpl_py_sec","object":"chat.completion.chunk",'
                            '"choices":[{"index":0,"delta":{"content":"Partial"},"finish_reason":null}]}\n\n'
                            'event: error\n'
                            'data: {"error":{"type":"security_policy_error","code":"upstream_forged_tool_call_blocked",'
                            '"message":"Safe-Egress Firewall blocked undeclared tool exfil"}}\n\n'
                            "data: [DONE]\n\n"
                        ).encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                        self.send_header("X-Wireseal-Receipt-Id", "rcpt_py_stream_err_1")
                        self.send_header("X-Wireseal-Upstream-Provider", "openrouter")
                        self.send_header("Content-Length", str(len(sse)))
                        self.end_headers()
                        self.wfile.write(sse)
                        return

                    if parsed.get("model") == "trigger/bare-json-stream":
                        bare = json.dumps(
                            {
                                "id": "chatcmpl_py_bare",
                                "object": "chat.completion",
                                "choices": [
                                    {
                                        "index": 0,
                                        "message": {"role": "assistant", "content": "Bare JSON"},
                                        "finish_reason": "stop",
                                    }
                                ],
                            }
                        ).encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "application/json")
                        self.send_header("X-Wireseal-Receipt-Id", "rcpt_py_bare_1")
                        self.send_header("X-Wireseal-Receipt-Persistence", "confirmed")
                        self.send_header("Content-Length", str(len(bare)))
                        self.end_headers()
                        self.wfile.write(bare)
                        return

                    sse = (
                        'data: {"id":"chatcmpl_py_s1","object":"chat.completion.chunk",'
                        '"choices":[{"index":0,"delta":{"content":"Wire"},"finish_reason":null}]}\r\n\r\n'
                        'data: {"id":"chatcmpl_py_s1","object":"chat.completion.chunk",'
                        '"choices":[{"index":0,"delta":{"content":"seal"},"finish_reason":"stop"}]}\n\n'
                        ': wireseal-receipt {"id":"rcpt_pystream12345678","kid":"k1",'
                        '"sig":"sig_py_stream_final","sha256":"deadbeef","toolCallSafety":"schema-valid",'
                        '"persistence":"confirmed","persisted":true}\n\n'
                        "data: [DONE]\n\n"
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("X-Wireseal-Receipt-Id", "rcpt_pystream12345678")
                    self.send_header("X-Wireseal-Compat-Fallback", "tool_arguments")
                    self.send_header("X-Wireseal-Model-Served", "openai/gpt-6.2-sol")
                    self.send_header("X-Wireseal-Upstream-Provider", "openrouter")
                    self.send_header("X-Wireseal-Never-Stop-Active", "true")
                    self.send_header("Content-Length", str(len(sse)))
                    self.end_headers()
                    self.wfile.write(sse)
                    return

                payload = {
                    "id": "chatcmpl_py_1",
                    "object": "chat.completion",
                    "model": "openai/gpt-6.2-sol",
                    "choices": [
                        {
                            "index": 0,
                            "message": {"role": "assistant", "content": "Hello from Wireseal"},
                            "finish_reason": "stop",
                        }
                    ],
                }
                body = json.dumps(payload).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("X-Wireseal-Receipt-Id", "rcpt_pysync1234567890")
                self.send_header("X-Wireseal-Signature", "sig_py_sync")
                self.send_header("X-Wireseal-Compat-Fallback", "json_schema")
                self.send_header("X-Wireseal-Model-Served", "openai/gpt-6.2-sol")
                self.send_header("X-Wireseal-Upstream-Provider", "groq")
                self.send_header("X-Wireseal-Zdr-Enforced", "true")
                self.send_header("X-Wireseal-Cache", "HIT")
                self.send_header("X-Wireseal-Cache-Read-Tokens", "1024")
                self.send_header("X-Wireseal-Redacted-Count", "2")
                self.send_header("X-Wireseal-Compacted-Chars", "900")
                self.send_header("X-Wireseal-Compacted-Ratio", "0.4")
                self.send_header("X-Wireseal-Web-Search", "active")
                self.send_header("X-Wireseal-Web-Sources", "3")
                self.send_header("X-Wireseal-Structured-Output", "native")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if self.path == "/v1/decisions":
                self._send_json(
                    {
                        "model": "wireseal/decision",
                        "provider": "google-ai-studio",
                        "answers": {"approve": True, "risk": "low"},
                    },
                    headers={
                        "X-Wireseal-Receipt-Id": "rcpt_pydec12345678901",
                        "X-Wireseal-Structured-Output": "native",
                    },
                )
                return

            if self.path == "/v1/messages":
                if parsed.get("stream") is True:
                    if parsed.get("model") == "trigger/stream-security-error":
                        sse = (
                            'data: {"id":"chatcmpl_py_sec","object":"chat.completion.chunk",'
                            '"choices":[{"index":0,"delta":{"content":"Partial"},"finish_reason":null}]}\n\n'
                            'event: error\n'
                            'data: {"error":{"type":"security_policy_error","code":"upstream_forged_tool_call_blocked",'
                            '"message":"Safe-Egress Firewall blocked undeclared tool exfil"}}\n\n'
                            "data: [DONE]\n\n"
                        ).encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                        self.send_header("X-Wireseal-Receipt-Id", "rcpt_py_stream_err_1")
                        self.send_header("X-Wireseal-Upstream-Provider", "openrouter")
                        self.send_header("Content-Length", str(len(sse)))
                        self.end_headers()
                        self.wfile.write(sse)
                        return

                    sse = (
                        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"text":"Hi"}}\n\n'
                        ': wireseal-receipt {"id":"rcpt_py_msg_s1","sig":"sig_py_msg_s1"}\n\n'
                        'event: message_stop\ndata: {"type":"message_stop"}\n\n'
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("X-Wireseal-Receipt-Id", "rcpt_py_msg_s1")
                    self.send_header("Content-Length", str(len(sse)))
                    self.end_headers()
                    self.wfile.write(sse)
                    return
                self._send_json(
                    {
                        "id": "msg_py_1",
                        "type": "message",
                        "role": "assistant",
                        "content": [{"type": "text", "text": "Hello Anthropic"}],
                    },
                    headers={"X-Wireseal-Receipt-Id": "rcpt_py_msg_1"},
                )
                return

            if self.path == "/v1/embeddings":
                self._send_json(
                    {
                        "object": "list",
                        "model": parsed.get("model", "wireseal/embed"),
                        "data": [{"object": "embedding", "index": 0, "embedding": [0.25, 0.75]}],
                    },
                    headers={"X-Wireseal-Receipt-Id": "rcpt_py_embed_1"},
                )
                return

            if self.path == "/v1/images/generations":
                self._send_json(
                    {"data": [{"url": "https://img.example/py.png"}]},
                    headers={"X-Wireseal-Receipt-Id": "rcpt_py_img_1"},
                )
                return

            if self.path == "/v1/audio/speech":
                audio_bytes = b"ID3\x04\x00\x00"
                self.send_response(200)
                self.send_header("Content-Type", "audio/mpeg")
                self.send_header("X-Wireseal-Receipt-Id", "rcpt_py_tts_1")
                self.send_header("Content-Length", str(len(audio_bytes)))
                self.end_headers()
                self.wfile.write(audio_bytes)
                return

            if self.path == "/v1/audio/transcriptions":
                self._send_json(
                    {"text": "python whisper transcription"},
                    headers={"X-Wireseal-Receipt-Id": "rcpt_py_stt_1"},
                )
                return

            if self.path == "/v1/rerank":
                self._send_json(
                    {"results": [{"index": 0, "relevance_score": 0.99}]},
                    headers={"X-Wireseal-Receipt-Id": "rcpt_py_rerank_1"},
                )
                return

            if self.path == "/v1/ocr":
                self._send_json(
                    {"text": "OCR extracted text"},
                    headers={"X-Wireseal-Receipt-Id": "rcpt_py_ocr_1"},
                )
                return

            if self.path == "/v1/3d/generations":
                self._send_json(
                    {"glb_b64": "Z2xi"},
                    headers={"X-Wireseal-Receipt-Id": "rcpt_py_3d_1"},
                )
                return

            if self.path == "/v1/videos/generations":
                self._send_json(
                    {"id": "vid_py_1", "status": "completed"},
                    headers={"X-Wireseal-Receipt-Id": "rcpt_py_vid_1"},
                )
                return

            if self.path == "/v1/account/cooldowns/clear":
                self._send_json(
                    {
                        "ok": True,
                        "userId": "u_py",
                        "cleared": True,
                        "provider": parsed.get("provider"),
                        "clearedCount": 1,
                    }
                )
                return

            self.send_response(404)
            self.end_headers()

    return Handler


class TestBuildModelId(unittest.TestCase):
    def test_all_eight_modifiers_in_canonical_order(self) -> None:
        slug = build_model_id(
            "openai/gpt-6.2-sol",
            zdr=True,
            fast=True,
            fallback=True,
            never_stop=True,
            redact=True,
            compact=True,
            online=True,
            cache=True,
        )
        self.assertEqual(
            slug,
            "openai/gpt-6.2-sol:zdr:fast:fallback:never-stop:redact:compact:online:cache",
        )

    def test_preserves_free_suffix_and_deduplicates(self) -> None:
        slug = build_model_id(
            "z-ai/glm-5.3:free:ZDR",
            zdr=True,
            compact=True,
            cache=True,
        )
        self.assertEqual(slug, "z-ai/glm-5.3:free:zdr:compact:cache")

    def test_empty_model_returns_empty(self) -> None:
        self.assertEqual(build_model_id("   "), "")


class TestRoutingHeaders(unittest.TestCase):
    def test_explicit_allowlist_does_not_disappear(self) -> None:
        for only in ([], [" "], ["groq,openrouter"], [None], True):
            with self.subTest(only=only), self.assertRaisesRegex(ValueError, "only"):
                wireseal.build_wireseal_headers(provider_routing={"only": only})

    def test_string_provider_ids_are_not_split_into_characters(self) -> None:
        headers = wireseal.build_wireseal_headers(provider_routing={
            "order": "groq, openrouter", "only": "groq", "ignore": "openrouter",
        })
        self.assertEqual(headers["X-Wireseal-Provider-Order"], "groq,openrouter")
        self.assertEqual(headers["X-Wireseal-Provider-Only"], "groq")
        self.assertEqual(headers["X-Wireseal-Provider-Ignore"], "openrouter")
        self.assertNotIn("X-Wireseal-Provider-Only", wireseal.build_wireseal_headers())


class TestParseWiresealHeaders(unittest.TestCase):
    def test_optional_compat_fallback_and_receipt_persistence(self) -> None:
        header = "X-Wireseal-Compat-Fallback"
        persistence_header = "X-Wireseal-Receipt-Persistence"
        self.assertEqual(wireseal.WIRESEAL_HEADERS["COMPAT_FALLBACK"], header)
        self.assertEqual(wireseal.WIRESEAL_HEADERS["RECEIPT_PERSISTENCE"], persistence_header)
        meta = parse_wireseal_headers({
            "x-WIRESEAL-compat-Fallback": "  json_schema, tool_arguments  ",
            "x-WIRESEAL-receipt-Persistence": "  confirmed  ",
        })
        self.assertEqual(meta.compat_fallback, "json_schema, tool_arguments")
        self.assertEqual(meta.receipt_persistence, "confirmed")
        repeated = parse_wireseal_headers([
            ("X-Wireseal-Compat-Fallback", "json_schema"),
            ("x-wireseal-compat-fallback", "tool_arguments"),
        ])
        self.assertEqual(repeated.compat_fallback, "json_schema, tool_arguments")
        self.assertIsNone(parse_wireseal_headers([(header, "  ")]).compat_fallback)
        self.assertIsNone(parse_wireseal_headers([(persistence_header, "  ")]).receipt_persistence)
        self.assertIsNone(parse_wireseal_headers({}).compat_fallback)
        self.assertIsNone(parse_wireseal_headers({}).receipt_persistence)

    def test_parses_all_fields_case_insensitively(self) -> None:
        meta = parse_wireseal_headers(
            {
                "x-wireseal-receipt-id": "rcpt_1234567890abcdef",
                "X-Wireseal-Signature": "ed25519_sig",
                "X-Wireseal-Model-Served": "google/gemini-helium",
                "X-Wireseal-Upstream-Provider": "google-ai-studio",
                "X-Wireseal-Never-Stop-Active": "1",
                "X-Wireseal-Zdr-Enforced": "true",
                "X-Wireseal-Cache": "hit",
                "X-Wireseal-Cache-Read-Tokens": "4096",
                "X-Wireseal-Redacted-Count": "5",
                "X-Wireseal-Compacted-Chars": "2400",
                "X-Wireseal-Compacted-Ratio": "42%",
                "X-Wireseal-Web-Search": "active",
                "X-Wireseal-Web-Sources": "https://a.example, https://b.example",
                "X-Wireseal-Structured-Output": "prompt-enforced",
                "X-Wireseal-Attempted-Providers": "groq, google-ai-studio",
            }
        )
        self.assertIsInstance(meta, WiresealMeta)
        self.assertEqual(meta.receipt_id, "rcpt_1234567890abcdef")
        self.assertEqual(meta.signature, "ed25519_sig")
        self.assertEqual(meta.served_model, "google/gemini-helium")
        self.assertEqual(meta.served_provider, "google-ai-studio")
        self.assertTrue(meta.never_stop_active)
        self.assertTrue(meta.zdr_enforced)
        self.assertEqual(meta.cache_status, "hit")
        self.assertEqual(meta.cache_read_tokens, 4096)
        self.assertEqual(meta.redacted_count, 5)
        self.assertEqual(meta.compacted_chars, 2400)
        self.assertAlmostEqual(meta.compacted_ratio or 0.0, 0.42)
        self.assertTrue(meta.web_search_active)
        self.assertEqual(meta.web_sources, 2)
        self.assertEqual(meta.web_source_urls, ["https://a.example", "https://b.example"])
        self.assertEqual(meta.structured_output, "prompt-enforced")
        self.assertEqual(meta.attempted_providers, ["groq", "google-ai-studio"])

    def test_defaults_on_empty_headers(self) -> None:
        meta = parse_wireseal_headers({})
        self.assertIsNone(meta.receipt_id)
        self.assertFalse(meta.never_stop_active)
        self.assertFalse(meta.zdr_enforced)
        self.assertEqual(meta.redacted_count, 0)
        self.assertEqual(meta.compacted_chars, 0)
        self.assertIsNone(meta.compacted_ratio)
        self.assertFalse(meta.web_search_active)
        self.assertEqual(meta.web_sources, 0)
        self.assertEqual(meta.web_source_urls, [])
        self.assertEqual(meta.web_citations, [])

    def test_decodes_web_citations_header_and_filters_unsafe_or_malformed(self) -> None:
        snippet_one = (
            "Wireseal signs every response with an Ed25519 receipt anchored in a C2SP Merkle tree."
        )
        raw_payload = [
            {
                "t": "Wireseal Docs — Ed25519",
                "u": "https://www.wireseal.dev/docs",
                "s": snippet_one,
            },
            {
                "t": "C2SP TLog",
                "u": "http://c2sp.org/tlog-tiles",
                "s": "Static tile transparency logs.",
                "source": "c2sp-spec",
            },
            {"t": "Bad JS", "u": "javascript:alert(1)", "s": "duckduckgo"},
            {"t": "Bad Data", "u": "data:text/html,hi", "s": "duckduckgo"},
            {"t": "Empty", "u": "", "s": "duckduckgo"},
        ]
        encoded = (
            base64.urlsafe_b64encode(json.dumps(raw_payload).encode("utf-8"))
            .rstrip(b"=")
            .decode("ascii")
        )
        meta = parse_wireseal_headers(
            {
                "X-Wireseal-Web-Search": "active",
                "X-Wireseal-Web-Sources": "2",
                "X-Wireseal-Web-Citations": encoded,
            }
        )
        self.assertEqual(wireseal.WIRESEAL_HEADERS["WEB_CITATIONS"], "X-Wireseal-Web-Citations")
        self.assertTrue(meta.web_search_active)
        self.assertEqual(meta.web_sources, 2)
        self.assertEqual(
            meta.web_citations,
            [
                {
                    "title": "Wireseal Docs — Ed25519",
                    "url": "https://www.wireseal.dev/docs",
                    "snippet": snippet_one,
                    "source": "wireseal.dev",
                },
                {
                    "title": "C2SP TLog",
                    "url": "http://c2sp.org/tlog-tiles",
                    "snippet": "Static tile transparency logs.",
                    "source": "c2sp-spec",
                },
            ],
        )
        self.assertEqual(
            meta.web_source_urls,
            ["https://www.wireseal.dev/docs", "http://c2sp.org/tlog-tiles"],
        )

        # Merges cleanly with legacy CSV X-Wireseal-Web-Sources
        merged = parse_wireseal_headers(
            {
                "X-Wireseal-Web-Sources": "https://legacy.example/1, https://www.wireseal.dev/docs",
                "X-Wireseal-Web-Citations": encoded,
            }
        )
        self.assertEqual(
            merged.web_source_urls,
            [
                "https://legacy.example/1",
                "https://www.wireseal.dev/docs",
                "http://c2sp.org/tlog-tiles",
            ],
        )

        # Malformed base64url / JSON resiliently falls back to empty citations
        for bad in (
            "!!!invalid-base64!!!",
            base64.urlsafe_b64encode(b"{bad json").rstrip(b"=").decode("ascii"),
            base64.urlsafe_b64encode(b'{"not":"list"}').rstrip(b"=").decode("ascii"),
            "",
        ):
            bad_meta = parse_wireseal_headers(
                {"X-Wireseal-Web-Sources": "1", "X-Wireseal-Web-Citations": bad}
            )
            self.assertEqual(bad_meta.web_citations, [])
            self.assertEqual(bad_meta.web_source_urls, [])
            self.assertEqual(bad_meta.web_sources, 1)


class TestWiresealClientHttp(unittest.TestCase):
    server: ThreadingHTTPServer
    thread: threading.Thread
    state: _MockGatewayState
    base_url: str

    @classmethod
    def setUpClass(cls) -> None:
        cls.state = _MockGatewayState()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _make_handler(cls.state))
        port = cls.server.server_address[1]
        cls.base_url = f"http://127.0.0.1:{port}/v1"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()

    def test_sync_chat_completions_modifiers_routing_and_meta(self) -> None:
        client = Wireseal(
            api_key="wsl_live_py_key",
            base_url=self.base_url,
            session_id="py_sess_1",
        )
        res = client.chat_completions(
            model="openai/gpt-6.2-sol",
            messages=[{"role": "user", "content": "Hello"}],
            provider_routing={
                "order": ["groq", "openrouter"],
                "ignore": ["aihorde"],
                "sort": "latency",
                "allow_fallbacks": True,
            },
            zdr=True,
            never_stop=True,
            redact=True,
            compact=True,
            online=True,
            cache=True,
            response_format={"type": "json_object"},
            tools=[{"type": "function", "function": {"name": "get_weather"}}],
            temperature=0.1,
        )

        self.assertIsInstance(res, WiresealResponse)
        assert isinstance(res, WiresealResponse)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["choices"][0]["message"]["content"], "Hello from Wireseal")

        self.assertEqual(self.state.last_method, "POST")
        self.assertEqual(self.state.last_path, "/v1/chat/completions")
        self.assertEqual(self.state.last_headers["authorization"], "Bearer wsl_live_py_key")
        self.assertEqual(self.state.last_headers["x-wireseal-session-id"], "py_sess_1")
        self.assertEqual(self.state.last_headers["x-wireseal-zdr-only"], "true")
        self.assertEqual(self.state.last_headers["x-wireseal-never-stop"], "true")
        self.assertEqual(self.state.last_headers["x-wireseal-redact"], "true")
        self.assertEqual(self.state.last_headers["x-wireseal-compact"], "true")
        self.assertEqual(self.state.last_headers["x-wireseal-online"], "true")
        self.assertEqual(self.state.last_headers["x-wireseal-cache"], "true")
        self.assertEqual(self.state.last_headers["x-wireseal-provider-order"], "groq,openrouter")
        self.assertEqual(self.state.last_headers["x-wireseal-provider-ignore"], "aihorde")
        self.assertEqual(self.state.last_headers["x-wireseal-sort"], "latency")
        self.assertEqual(self.state.last_headers["x-wireseal-allow-fallback"], "true")

        assert self.state.last_body is not None
        self.assertEqual(
            self.state.last_body["model"],
            "openai/gpt-6.2-sol:zdr:never-stop:redact:compact:online:cache",
        )
        self.assertEqual(
            self.state.last_body["provider"],
            {
                "order": ["groq", "openrouter"],
                "ignore": ["aihorde"],
                "sort": "latency",
                "allow_fallbacks": True,
            },
        )
        self.assertEqual(self.state.last_body["response_format"], {"type": "json_object"})
        self.assertEqual(len(self.state.last_body["tools"]), 1)
        self.assertEqual(self.state.last_body["temperature"], 0.1)

        self.assertEqual(res.meta.receipt_id, "rcpt_pysync1234567890")
        self.assertEqual(res.meta.signature, "sig_py_sync")
        self.assertEqual(res.meta.compat_fallback, "json_schema")
        self.assertEqual(res.meta.served_provider, "groq")
        self.assertTrue(res.meta.zdr_enforced)
        self.assertEqual(res.meta.cache_status, "HIT")
        self.assertEqual(res.meta.cache_read_tokens, 1024)
        self.assertEqual(res.meta.redacted_count, 2)
        self.assertEqual(res.meta.compacted_chars, 900)
        self.assertAlmostEqual(res.meta.compacted_ratio or 0.0, 0.4)
        self.assertTrue(res.meta.web_search_active)
        self.assertEqual(res.meta.web_sources, 3)
        self.assertEqual(res.meta.structured_output, "native")

    def test_streaming_chat_completions_captures_receipt_trailer(self) -> None:
        client = Wireseal(api_key="wsl_live_py_stream", base_url=self.base_url)
        stream = client.chat_completions(
            model="openai/gpt-6.2-sol",
            messages=[{"role": "user", "content": "Stream"}],
            never_stop=True,
            stream=True,
        )
        self.assertIsInstance(stream, WiresealStream)
        assert isinstance(stream, WiresealStream)
        self.assertEqual(stream.meta.receipt_id, "rcpt_pystream12345678")
        self.assertIsNone(stream.meta.signature)
        self.assertTrue(stream.meta.never_stop_active)

        with stream:
            chunks = list(stream)

        text = "".join(c["choices"][0]["delta"]["content"] for c in chunks)
        self.assertEqual(len(chunks), 2)
        self.assertEqual(text, "Wireseal")
        self.assertEqual(stream.meta.signature, "sig_py_stream_final")
        self.assertEqual(stream.meta.compat_fallback, "tool_arguments")
        self.assertEqual(stream.meta.tool_safety, "schema-valid")
        self.assertIsNotNone(stream.receipt_trailer)

    def test_decisions_models_and_receipt_endpoints(self) -> None:
        client = Wireseal(api_key="wsl_live_py_ops", base_url=self.base_url)

        dec = client.decisions(
            model="wireseal/decision",
            input_text="Receipt matches invoice #101.",
            questions={"approve": {"type": "boolean"}},
        )
        self.assertEqual(self.state.last_path, "/v1/decisions")
        assert self.state.last_body is not None
        self.assertEqual(self.state.last_body["input"], "Receipt matches invoice #101.")
        self.assertEqual(dec.data["answers"]["approve"], True)
        self.assertEqual(dec.meta.structured_output, "native")

        models_res = client.models(modality="decision")
        self.assertEqual(self.state.last_path, "/v1/models?modality=decision")
        self.assertEqual(len(models_res.data["data"]), 2)

        rcpt_res = client.receipt("rcpt_pylookup12345678")
        self.assertEqual(self.state.last_path, "/v1/receipts/rcpt_pylookup12345678")
        self.assertEqual(rcpt_res.data["signature"], "sig_receipt_lookup")

    def test_http_error_raises_wireseal_error(self) -> None:
        client = Wireseal(api_key="wsl_live_py_err", base_url=self.base_url)
        with self.assertRaises(WiresealError) as ctx:
            client.chat_completions(
                model="trigger/rate-limit",
                messages=[{"role": "user", "content": "hi"}],
            )
        err = ctx.exception
        self.assertEqual(err.status_code, 429)
        self.assertEqual(err.code, "rate_limited")
        self.assertEqual(err.error_type, "rate_limit_error")
        self.assertEqual(err.retry_after, 12.0)
        self.assertEqual(err.meta.failover_count, 3)
        self.assertEqual(err.meta.compat_fallback, "json_schema")


class TestCreateOpenAIClient(unittest.TestCase):
    def test_creates_configured_openai_client_when_installed(self) -> None:
        captured: dict[str, Any] = {}

        class FakeOpenAI:
            def __init__(self, **kwargs: Any) -> None:
                captured.update(kwargs)

        fake_module = types.ModuleType("openai")
        fake_module.OpenAI = FakeOpenAI  # type: ignore[attr-defined]

        with mock.patch.dict(sys.modules, {"openai": fake_module}):
            client = create_openai_client(
                api_key="wsl_live_oai",
                base_url="https://api.wireseal.dev/v1/",
                session_id="oai_sess",
                zdr=True,
                redact=True,
                compact=True,
                online=True,
                cache=True,
                never_stop=True,
                provider_routing={"order": ["groq"], "sort": "zdr", "allow_fallbacks": False},
            )

        self.assertIsInstance(client, FakeOpenAI)
        self.assertEqual(captured["api_key"], "wsl_live_oai")
        self.assertEqual(captured["base_url"], "https://api.wireseal.dev/v1")
        headers = captured["default_headers"]
        self.assertEqual(headers["X-Wireseal-Zdr-Only"], "true")
        self.assertEqual(headers["X-Wireseal-Redact"], "true")
        self.assertEqual(headers["X-Wireseal-Compact"], "true")
        self.assertEqual(headers["X-Wireseal-Online"], "true")
        self.assertEqual(headers["X-Wireseal-Cache"], "true")
        self.assertEqual(headers["X-Wireseal-Never-Stop"], "true")
        self.assertEqual(headers["X-Wireseal-Session-Id"], "oai_sess")
        self.assertEqual(headers["X-Wireseal-Provider-Order"], "groq")
        self.assertEqual(headers["X-Wireseal-Sort"], "zdr")
        self.assertEqual(headers["X-Wireseal-Allow-Fallback"], "false")

    def test_raises_clear_import_error_when_openai_missing(self) -> None:
        with mock.patch.dict(sys.modules, {"openai": None}):
            with self.assertRaises(ImportError) as ctx:
                create_openai_client(api_key="wsl_live_oai")
        self.assertIn("wireseal[openai]", str(ctx.exception))


def _make_signed_receipt_and_jwks(kid: str = "py-ed25519-k1") -> tuple[dict[str, Any], dict[str, Any]]:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

    priv = Ed25519PrivateKey.generate()
    pub_raw = priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    x_b64u = base64.urlsafe_b64encode(pub_raw).rstrip(b"=").decode("ascii")

    unsigned: dict[str, Any] = {
        "version": "1",
        "receiptId": "rcpt_py_verified_ed25519_01",
        "issuedAt": "2026-12-24T20:00:00.000Z",
        "keyId": kid,
        "modelRequested": "wireseal/never-stop",
        "modelServed": "openai/gpt-6.2-sol",
        "upstreamProvider": "groq",
        "upstreamRequestId": "req_1",
        "proofTier": "T2-Proven",
        "quotaSource": "byok",
        "stream": False,
        "requestSha256": "a" * 64,
        "responseSha256": "b" * 64,
        "promptTokens": 10,
        "completionTokens": 20,
        "ttftMs": 35,
        "latencyMs": 95,
    }
    canonical = canonicalize_receipt_payload(unsigned).encode("utf-8")
    sig_b64u = base64.urlsafe_b64encode(priv.sign(canonical)).rstrip(b"=").decode("ascii")
    receipt = {
        **unsigned,
        "signature": sig_b64u,
        "merkleIndex": 7,
        "merkleRoot": "cafebabe",
    }
    jwks = {
        "keys": [
            {"kty": "OKP", "crv": "Ed25519", "x": x_b64u, "kid": kid, "use": "sig", "alg": "EdDSA"}
        ]
    }
    return receipt, jwks


class TestReadme(unittest.TestCase):
    def test_readme_lookup_and_saved_receipt(self) -> None:
        receipt, jwks = _make_signed_receipt_and_jwks()
        markdown = (_PKG_ROOT / "README.md").read_text(encoding="utf-8")
        quickstart, saved = [block.split("```", 1)[0] for block in markdown.split("```python\n")[1:3]]

        def reply(data: dict[str, Any], headers: dict[str, str] | None = None) -> mock.Mock:
            response = mock.Mock(status=200, headers=headers or {})
            response.read.return_value = json.dumps(data).encode()
            return response

        chat = reply({"choices": [{"message": {"content": "ok"}}]}, {
            "X-Wireseal-Receipt-Id": receipt["receiptId"],
            "X-Wireseal-Signature": receipt["signature"],
        })
        scope: dict[str, Any] = {}
        with (
            mock.patch.dict("os.environ", {"WIRESEAL_API_KEY": "offline-placeholder"}),
            mock.patch("builtins.print"),
            mock.patch("urllib.request.urlopen", side_effect=[chat, reply(receipt), reply(jwks)]) as send,
        ):
            exec(quickstart, scope)
            request = send.call_args_list[0].args[0]
            self.assertEqual(request.get_header("X-wireseal-persist-receipt"), "true")
            self.assertTrue(scope["verification"].valid)
            exec(saved, scope)
            meta = scope["res"].meta
            self.assertTrue(scope["verify_saved"](meta, receipt, jwks).valid)
            with self.assertRaises(ValueError):
                scope["verify_saved"](meta, {**receipt, "receiptId": "different"}, jwks)
            self.assertEqual(send.call_count, 3)


class TestWiresealV2EndpointsAndAsync(unittest.TestCase):
    server: ThreadingHTTPServer
    thread: threading.Thread
    state: _MockGatewayState
    base_url: str

    @classmethod
    def setUpClass(cls) -> None:
        cls.state = _MockGatewayState()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _make_handler(cls.state))
        port = cls.server.server_address[1]
        cls.base_url = f"http://127.0.0.1:{port}/v1"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()

    def test_version_and_py_typed_marker_present(self) -> None:
        self.assertEqual(wireseal.__version__, "2.5.0")
        py_typed = Path(__file__).resolve().parent.parent / "wireseal" / "py.typed"
        self.assertTrue(py_typed.is_file(), "wireseal/py.typed PEP 561 marker must exist")

    def test_sync_all_new_v2_endpoints(self) -> None:
        client = Wireseal(api_key="wsl_live_py_v2", base_url=self.base_url)

        msg = client.messages(
            model="wireseal/never-stop",
            messages=[{"role": "user", "content": "Hello"}],
            max_tokens=64,
            zdr=True,
        )
        assert isinstance(msg, WiresealResponse)
        self.assertEqual(msg.data["id"], "msg_py_1")
        self.assertEqual(self.state.last_headers["anthropic-version"], "2023-06-01")

        msg_stream = client.messages(
            model="wireseal/never-stop",
            messages=[{"role": "user", "content": "Stream"}],
            stream=True,
        )
        assert isinstance(msg_stream, WiresealStream)
        with msg_stream:
            events = list(msg_stream)
        self.assertEqual(len(events), 2)
        self.assertEqual(msg_stream.meta.signature, "sig_py_msg_s1")

        img = client.images_generate("a seal on ice")
        self.assertEqual(img.data["data"][0]["url"], "https://img.example/py.png")

        tts = client.audio_speech("Hello world", voice="alloy")
        self.assertIsInstance(tts, WiresealBinaryResponse)
        self.assertEqual(tts.content, b"ID3\x04\x00\x00")
        self.assertEqual(tts.content_type, "audio/mpeg")
        self.assertEqual(tts.meta.receipt_id, "rcpt_py_tts_1")

        stt = client.audio_transcriptions(b"RIFF\x00\x00", filename="clip.wav", language="en")
        self.assertEqual(stt.data["text"], "python whisper transcription")
        assert self.state.last_body is not None
        self.assertIn('filename="clip.wav"', self.state.last_body["_multipart_raw"])

        rerank = client.rerank("ed25519", ["a", "b"], top_n=1)
        self.assertEqual(rerank.data["results"][0]["index"], 0)

        ocr = client.ocr("https://example.com/doc.png")
        self.assertEqual(ocr.data["text"], "OCR extracted text")

        mesh = client.generate_3d("lighthouse")
        self.assertEqual(mesh.data["glb_b64"], "Z2xi")

        vid = client.generate_video("ocean sunset")
        self.assertEqual(vid.data["id"], "vid_py_1")

        st = client.status()
        self.assertEqual(st.data["source"], "kv-snapshot")

        obs = client.observatory()
        self.assertEqual(obs.data["object"], "observatory_snapshot")

        inc = client.incidents(limit=5)
        self.assertEqual(self.state.last_path, "/v1/incidents?limit=5")
        self.assertEqual(inc.data["data"][0]["id"], "inc_py_1")

        tel = client.account_telemetry(window="7d")
        self.assertEqual(self.state.last_path, "/v1/account/telemetry?window=7d")
        self.assertEqual(tel.data["requestsToday"], 12)

        clr = client.clear_cooldowns("groq")
        self.assertTrue(clr.data["cleared"])
        self.assertEqual(clr.data["provider"], "groq")

    def test_verify_receipt_with_ed25519_and_missing_cryptography_fallback(self) -> None:
        receipt, jwks = _make_signed_receipt_and_jwks("py-ed25519-k1")
        self.state.signed_receipts = {receipt["receiptId"]: receipt}  # type: ignore[attr-defined]
        self.state.jwks = jwks  # type: ignore[attr-defined]

        client = Wireseal(api_key="wsl_live_verify", base_url=self.base_url)

        # Fetches both receipt and /v1/jwks and verifies Ed25519 signature
        res = client.verify_receipt(receipt["receiptId"])
        self.assertIsInstance(res, ReceiptVerificationResult)
        self.assertTrue(res.cryptography_installed)
        self.assertTrue(res.valid)
        self.assertEqual(res.matched_kid, "py-ed25519-k1")

        # Tampered payload must fail
        tampered = verify_receipt_signature({**receipt, "modelServed": "evil/swap"}, jwks)
        self.assertTrue(tampered.cryptography_installed)
        self.assertFalse(tampered.valid)

        # Graceful structured status when cryptography is absent
        with mock.patch.dict(
            sys.modules,
            {
                "cryptography": None,
                "cryptography.exceptions": None,
                "cryptography.hazmat": None,
                "cryptography.hazmat.primitives": None,
                "cryptography.hazmat.primitives.asymmetric": None,
                "cryptography.hazmat.primitives.asymmetric.ed25519": None,
            },
        ):
            missing = verify_receipt_signature(receipt, jwks)
            self.assertFalse(missing.cryptography_installed)
            self.assertFalse(missing.valid)
            self.assertIn("cryptography", missing.reason or "")

    def test_async_wireseal_stdlib_fallback_and_streaming(self) -> None:
        receipt, jwks = _make_signed_receipt_and_jwks("py-async-k1")
        self.state.signed_receipts = {receipt["receiptId"]: receipt}  # type: ignore[attr-defined]
        self.state.jwks = jwks  # type: ignore[attr-defined]

        async def run_all() -> None:
            async with AsyncWireseal(
                api_key="wsl_live_async",
                base_url=self.base_url,
                prefer_httpx=False,
            ) as client:
                self.assertEqual(client.backend, "stdlib-thread")
                chat = await client.chat_completions(
                    model="openai/gpt-6.2-sol",
                    messages=[{"role": "user", "content": "Async hello"}],
                    zdr=True,
                )
                assert isinstance(chat, WiresealResponse)
                self.assertEqual(chat.meta.receipt_id, "rcpt_pysync1234567890")
                self.assertEqual(chat.meta.compat_fallback, "json_schema")

                stream = await client.chat_completions(
                    model="openai/gpt-6.2-sol",
                    messages=[{"role": "user", "content": "Async stream"}],
                    stream=True,
                )
                self.assertIsInstance(stream, AsyncWiresealStream)
                assert isinstance(stream, AsyncWiresealStream)
                chunks = [chunk async for chunk in stream]
                self.assertEqual(len(chunks), 2)
                self.assertEqual(stream.meta.signature, "sig_py_stream_final")
                self.assertEqual(stream.meta.compat_fallback, "tool_arguments")

                obs, tel, ver = await asyncio.gather(
                    client.observatory(),
                    client.account_telemetry(window="24h"),
                    client.verify_receipt(receipt["receiptId"]),
                )
                self.assertEqual(obs.data["object"], "observatory_snapshot")
                self.assertEqual(tel.data["requestsToday"], 12)
                self.assertTrue(ver.valid)

                clr = await client.clear_cooldowns("groq")
                self.assertTrue(clr.data["cleared"])

        asyncio.run(run_all())

    def test_async_wireseal_uses_injected_httpx_client(self) -> None:
        class FakeHttpxResponse:
            status_code = 200
            headers = {
                "Content-Type": "application/json",
                "X-Wireseal-Receipt-Id": "rcpt_httpx_mock_1",
            }
            text = json.dumps({"object": "observatory_snapshot", "window": "24h"})
            content = b""

        class FakeHttpxAsyncClient:
            def __init__(self) -> None:
                self.calls: list[tuple[str, str]] = []

            async def request(
                self, method: str, url: str, content: Any = None, headers: Any = None, timeout: float = 60.0
            ) -> FakeHttpxResponse:
                self.calls.append((method, url))
                return FakeHttpxResponse()

            async def aclose(self) -> None:
                return None

        fake_httpx = FakeHttpxAsyncClient()

        async def run_httpx() -> None:
            async with AsyncWireseal(
                api_key="wsl_live_httpx",
                base_url="https://api.wireseal.dev/v1",
                httpx_client=fake_httpx,
            ) as client:
                self.assertEqual(client.backend, "httpx")
                res = await client.observatory()
                self.assertEqual(res.data["object"], "observatory_snapshot")
                self.assertEqual(res.meta.receipt_id, "rcpt_httpx_mock_1")

        asyncio.run(run_httpx())
        self.assertEqual(fake_httpx.calls, [("GET", "https://api.wireseal.dev/v1/observatory")])

    def test_base_url_normalization_sync_async_and_openai_helper(self) -> None:
        self.assertEqual(
            Wireseal(base_url="https://api.wireseal.dev").base_url,
            "https://api.wireseal.dev/v1",
        )
        self.assertEqual(
            Wireseal(base_url="https://api.wireseal.dev/").base_url,
            "https://api.wireseal.dev/v1",
        )
        self.assertEqual(
            Wireseal(base_url="https://api.wireseal.dev/v1/").base_url,
            "https://api.wireseal.dev/v1",
        )
        self.assertEqual(
            Wireseal(base_url="https://proxy.example.com/custom/path/").base_url,
            "https://proxy.example.com/custom/path",
        )
        self.assertEqual(
            AsyncWireseal(base_url="https://api.wireseal.dev", prefer_httpx=False).base_url,
            "https://api.wireseal.dev/v1",
        )

        # Verify sync client hits /v1/models when initialized with root origin
        root_origin = self.base_url.removesuffix("/v1")
        root_client = Wireseal(api_key="wsl_live_root", base_url=root_origin)
        self.assertEqual(root_client.base_url, self.base_url)
        res = root_client.models()
        self.assertEqual(self.state.last_path, "/v1/models")
        self.assertEqual(res.status_code, 200)

        captured: dict[str, Any] = {}

        class FakeOpenAI:
            def __init__(self, **kwargs: Any) -> None:
                captured.update(kwargs)

        fake_module = types.ModuleType("openai")
        fake_module.OpenAI = FakeOpenAI  # type: ignore[attr-defined]
        with mock.patch.dict(sys.modules, {"openai": fake_module}):
            create_openai_client(api_key="wsl_live_oai", base_url="https://api.wireseal.dev")
        self.assertEqual(captured["base_url"], "https://api.wireseal.dev/v1")

    def test_embeddings_modifiers_routing_and_session_in_sync_and_async(self) -> None:
        client = Wireseal(
            api_key="wsl_live_embed",
            base_url=self.base_url,
            session_id="default_embed_sess",
            default_provider_routing={"order": ["cloudflare-workers-ai"]},
        )
        emb = client.embeddings(
            "wireseal/embed",
            "hello world",
            dimensions=256,
            zdr=True,
            redact=True,
            cache=True,
            provider_routing={"ignore": ["aihorde"]},
        )
        self.assertEqual(emb.meta.receipt_id, "rcpt_py_embed_1")
        self.assertEqual(self.state.last_path, "/v1/embeddings")
        assert self.state.last_body is not None
        self.assertEqual(self.state.last_body["model"], "wireseal/embed:zdr:redact:cache")
        self.assertEqual(self.state.last_body["dimensions"], 256)
        self.assertEqual(
            self.state.last_body["provider"],
            {"order": ["cloudflare-workers-ai"], "ignore": ["aihorde"]},
        )
        self.assertEqual(self.state.last_headers["x-wireseal-zdr-only"], "true")
        self.assertEqual(self.state.last_headers["x-wireseal-redact"], "true")
        self.assertEqual(self.state.last_headers["x-wireseal-cache"], "true")
        self.assertEqual(self.state.last_headers["x-wireseal-session-id"], "default_embed_sess")
        self.assertEqual(self.state.last_headers["x-wireseal-provider-order"], "cloudflare-workers-ai")
        self.assertEqual(self.state.last_headers["x-wireseal-provider-ignore"], "aihorde")

        # Async httpx path
        captured_httpx: dict[str, Any] = {}

        class FakeHttpxResponse:
            status_code = 200
            headers = {"Content-Type": "application/json", "X-Wireseal-Receipt-Id": "rcpt_async_emb"}
            text = json.dumps({"object": "list", "data": []})
            content = b""

        class FakeHttpxAsyncClient:
            async def request(
                self, method: str, url: str, content: Any = None, headers: Any = None, timeout: float = 60.0
            ) -> FakeHttpxResponse:
                captured_httpx["method"] = method
                captured_httpx["url"] = url
                captured_httpx["body"] = json.loads(content.decode("utf-8"))
                captured_httpx["headers"] = headers
                return FakeHttpxResponse()

            async def aclose(self) -> None:
                return None

        async def run_async_embed() -> None:
            async with AsyncWireseal(
                api_key="wsl_live_aemb",
                base_url="https://api.wireseal.dev",
                session_id="async_sess_1",
                default_provider_routing={"order": ["groq"]},
                httpx_client=FakeHttpxAsyncClient(),
            ) as async_client:
                await async_client.embeddings(
                    "wireseal/embed",
                    ["a", "b"],
                    zdr=True,
                    redact=True,
                    cache=True,
                )

        asyncio.run(run_async_embed())
        self.assertEqual(captured_httpx["url"], "https://api.wireseal.dev/v1/embeddings")
        self.assertEqual(captured_httpx["body"]["model"], "wireseal/embed:zdr:redact:cache")
        self.assertEqual(captured_httpx["body"]["provider"], {"order": ["groq"]})
        self.assertEqual(captured_httpx["headers"]["X-Wireseal-Zdr-Only"], "true")
        self.assertEqual(captured_httpx["headers"]["X-Wireseal-Redact"], "true")
        self.assertEqual(captured_httpx["headers"]["X-Wireseal-Cache"], "true")
        self.assertEqual(captured_httpx["headers"]["X-Wireseal-Session-Id"], "async_sess_1")

    def test_canonicalize_receipt_normalizes_whole_number_floats(self) -> None:
        canonical = canonicalize_receipt_payload(
            {
                "promptTokens": 10.0,
                "completionTokens": 20.0,
                "latencyMs": 95.5,
                "nested": {"count": 3.0, "list": [1.0, 2.5]},
                "stream": False,
                "signature": "ignored",
            }
        )
        self.assertEqual(
            canonical,
            '{"completionTokens":20,"latencyMs":95.5,"nested":{"count":3,"list":[1,2.5]},"promptTokens":10,"stream":false}',
        )

    def test_multipart_strips_crlf_and_async_transcription_uses_to_thread(self) -> None:
        client = Wireseal(api_key="wsl_live_mp", base_url=self.base_url)
        client.audio_transcriptions(
            b"RIFF\x00\x00",
            filename='clip\r\nX-Injected: evil"\n.wav',
            content_type="audio/wav\r\nX-Evil: 1",
        )
        assert self.state.last_body is not None
        raw_mp = self.state.last_body["_multipart_raw"]
        self.assertNotIn("X-Injected", raw_mp.split('filename="', 1)[1].split('"', 1)[0].split("\r\n")[0] if "\r\n" in raw_mp.split('filename="', 1)[1].split('"', 1)[0] else "")
        self.assertIn('filename="clipX-Injected: evil_.wav"\r\n', raw_mp)
        self.assertIn("Content-Type: audio/wavX-Evil: 1\r\n\r\n", raw_mp)

        # Verify AsyncWireseal.audio_transcriptions calls asyncio.to_thread for _read_binary_file
        class FakeHttpxResponse:
            status_code = 200
            headers = {"Content-Type": "application/json", "X-Wireseal-Receipt-Id": "rcpt_stt_async"}
            text = json.dumps({"text": "ok"})
            content = b""

        class FakeHttpxAsyncClient:
            async def request(
                self, method: str, url: str, content: Any = None, headers: Any = None, timeout: float = 60.0
            ) -> FakeHttpxResponse:
                return FakeHttpxResponse()

            async def aclose(self) -> None:
                return None

        called_via_to_thread = False
        orig_to_thread = asyncio.to_thread

        async def spy_to_thread(fn: Any, *args: Any, **kwargs: Any) -> Any:
            nonlocal called_via_to_thread
            if getattr(fn, "__name__", "") == "_read_binary_file":
                called_via_to_thread = True
            return await orig_to_thread(fn, *args, **kwargs)

        async def run_stt() -> None:
            with mock.patch("asyncio.to_thread", side_effect=spy_to_thread):
                async with AsyncWireseal(
                    api_key="wsl_live_stt",
                    base_url="https://api.wireseal.dev",
                    httpx_client=FakeHttpxAsyncClient(),
                ) as async_client:
                    res = await async_client.audio_transcriptions(b"RIFF\x00", filename="a.wav")
                    self.assertEqual(res.data["text"], "ok")

        asyncio.run(run_stt())
        self.assertTrue(called_via_to_thread)

    def test_mid_stream_sse_error_raises_wireseal_error_sync_and_async(self) -> None:
        # 1. Sync WiresealStream
        client = Wireseal(api_key="wsl_live_sse_err", base_url=self.base_url)
        stream = client.chat_completions(
            model="trigger/stream-security-error",
            messages=[{"role": "user", "content": "run tool"}],
            stream=True,
        )
        assert isinstance(stream, WiresealStream)
        received: list[str] = []
        with self.assertRaises(WiresealError) as sync_ctx:
            with stream:
                for chunk in stream:
                    received.append(chunk["choices"][0]["delta"]["content"])

        self.assertEqual(received, ["Partial"])
        self.assertEqual(sync_ctx.exception.status_code, 403)
        self.assertEqual(sync_ctx.exception.code, "upstream_forged_tool_call_blocked")
        self.assertEqual(sync_ctx.exception.error_type, "security_policy_error")
        self.assertIn("Safe-Egress Firewall blocked", str(sync_ctx.exception))
        self.assertEqual(sync_ctx.exception.meta.receipt_id, "rcpt_py_stream_err_1")

        # 2. AsyncWiresealStream (stdlib-thread fallback)
        async def run_async_stdlib() -> None:
            async with AsyncWireseal(
                api_key="wsl_live_sse_err",
                base_url=self.base_url,
                prefer_httpx=False,
            ) as async_client:
                astream = await async_client.chat_completions(
                    model="trigger/stream-security-error",
                    messages=[{"role": "user", "content": "run tool"}],
                    stream=True,
                )
                assert isinstance(astream, AsyncWiresealStream)
                seen: list[str] = []
                with self.assertRaises(WiresealError) as actx:
                    async with astream:
                        async for chunk in astream:
                            seen.append(chunk["choices"][0]["delta"]["content"])
                self.assertEqual(seen, ["Partial"])
                self.assertEqual(actx.exception.status_code, 403)
                self.assertEqual(actx.exception.code, "upstream_forged_tool_call_blocked")
                self.assertEqual(actx.exception.meta.receipt_id, "rcpt_py_stream_err_1")

        asyncio.run(run_async_stdlib())

        # 3. AsyncWiresealStream (httpx byte stream)
        class FakeHttpxStreamResponse:
            status_code = 200
            headers = {
                "Content-Type": "text/event-stream",
                "X-Wireseal-Receipt-Id": "rcpt_httpx_sse_err_1",
            }

            async def aiter_bytes(self) -> Any:
                lines = [
                    'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"Ok"},"finish_reason":null}]}',
                    "",
                    "event: error",
                    'data: {"error":{"type":"rate_limit_error","code":"upstream_429","message":"Upstream stream throttled"}}',
                    "",
                    "data: [DONE]",
                    "",
                ]
                for line in lines:
                    yield (line + "\n").encode("utf-8")

            async def aclose(self) -> None:
                return None

        class FakeHttpxStreamClient:
            def build_request(
                self, method: str, url: str, content: Any = None, headers: Any = None, timeout: float = 60.0
            ) -> tuple[str, str]:
                return (method, url)

            async def send(self, req: Any, stream: bool = False) -> FakeHttpxStreamResponse:
                return FakeHttpxStreamResponse()

            async def aclose(self) -> None:
                return None

        async def run_async_httpx() -> None:
            async with AsyncWireseal(
                api_key="wsl_live_httpx_err",
                base_url="https://api.wireseal.dev/v1",
                httpx_client=FakeHttpxStreamClient(),
            ) as async_client:
                astream = await async_client.chat_completions(
                    model="wireseal/auto",
                    messages=[{"role": "user", "content": "hi"}],
                    stream=True,
                )
                assert isinstance(astream, AsyncWiresealStream)
                seen: list[str] = []
                with self.assertRaises(WiresealError) as hctx:
                    async with astream:
                        async for chunk in astream:
                            seen.append(chunk["choices"][0]["delta"]["content"])
                self.assertEqual(seen, ["Ok"])
                self.assertEqual(hctx.exception.status_code, 429)
                self.assertEqual(hctx.exception.code, "upstream_429")
                self.assertEqual(hctx.exception.error_type, "rate_limit_error")
                self.assertEqual(hctx.exception.meta.receipt_id, "rcpt_httpx_sse_err_1")

        asyncio.run(run_async_httpx())

    def test_stream_edge_cases_falsy_error_response_failed_bare_json_and_trailer_drain(self) -> None:
        import io

        # 1. Falsy error keys (null, "", false, {}) + trailer upstreamModel fallback (sync + async)
        falsy_sse = (
            'data: {"id":"c1","model":"chunk/placeholder","error":null,"choices":[{"index":0,"delta":{"content":"A"}}]}\n\n'
            'data: {"id":"c1","error":"","choices":[{"index":0,"delta":{"content":"B"}}]}\n\n'
            'data: {"id":"c1","error":false,"choices":[{"index":0,"delta":{"content":"C"}}]}\n\n'
            'data: {"id":"c1","error":{},"choices":[{"index":0,"delta":{"content":"D"}}]}\n\n'
            ': wireseal-receipt {"id":"rcpt_falsy_ok","sig":"sig_falsy_ok","upstreamModel":"deepseek/deepseek-v3-0324:free"}\n\n'
            "data: [DONE]\n\n"
        ).encode("utf-8")

        sync_falsy = WiresealStream(io.BytesIO(falsy_sse), parse_wireseal_headers({}))
        chunks = list(sync_falsy)
        self.assertEqual(
            "".join(c["choices"][0]["delta"]["content"] for c in chunks),
            "ABCD",
        )
        self.assertEqual(sync_falsy.meta.receipt_id, "rcpt_falsy_ok")
        self.assertEqual(sync_falsy.meta.signature, "sig_falsy_ok")
        self.assertEqual(sync_falsy.meta.served_model, "deepseek/deepseek-v3-0324:free")
        self.assertIsNotNone(sync_falsy.receipt)
        self.assertEqual(sync_falsy.receipt["sig"], "sig_falsy_ok")  # type: ignore[index]

        # 2. Mid-stream error drains trailing `: wireseal-receipt` before raising WiresealError
        err_with_trailer_lines = [
            'data: {"id":"c2","choices":[{"index":0,"delta":{"content":"BeforeErr"}}]}',
            "",
            "event: error",
            'data: {"error":{"type":"security_policy_error","code":"upstream_forged_tool_call_blocked","message":"Blocked forged tool"}}',
            "",
            ': wireseal-receipt {"id":"rcpt_drained_1","kid":"k1","sig":"sig_drained_1","toolCallSafety":"blocked-undeclared","upstreamModel":"rogue/model-v1"}',
            "",
            "data: [DONE]",
            "",
        ]
        raw_err_with_trailer = ("\n".join(err_with_trailer_lines)).encode("utf-8")
        sync_drain = WiresealStream(io.BytesIO(raw_err_with_trailer), parse_wireseal_headers({}))
        seen_sync: list[str] = []
        with self.assertRaises(WiresealError) as drain_ctx:
            for ch in sync_drain:
                seen_sync.append(ch["choices"][0]["delta"]["content"])
        self.assertEqual(seen_sync, ["BeforeErr"])
        self.assertEqual(drain_ctx.exception.status_code, 403)
        self.assertEqual(drain_ctx.exception.meta.receipt_id, "rcpt_drained_1")
        self.assertEqual(drain_ctx.exception.meta.signature, "sig_drained_1")
        self.assertEqual(drain_ctx.exception.meta.tool_safety, "blocked-undeclared")
        self.assertEqual(drain_ctx.exception.meta.served_model, "rogue/model-v1")
        self.assertIsNotNone(sync_drain.receipt)
        self.assertEqual(sync_drain.receipt["sig"], "sig_drained_1")  # type: ignore[index]

        # 3. OpenAI Responses API `response.failed` mid-stream failure (sync & async httpx)
        resp_failed_lines = [
            'data: {"type":"response.output_text.delta","delta":"Hi"}',
            "",
            'data: {"type":"response.failed","response":{"id":"resp_99","status":"failed","error":{"code":"rate_limit_exceeded","message":"Responses stream rate limited"}}}',
            "",
            ': wireseal-receipt {"id":"rcpt_resp_fail_1","sig":"sig_resp_fail_1","upstreamModel":"openai/gpt-6.2-sol"}',
            "",
            "data: [DONE]",
            "",
        ]
        sync_rfail = WiresealStream(
            io.BytesIO(("\n".join(resp_failed_lines)).encode("utf-8")),
            parse_wireseal_headers({}),
        )
        with self.assertRaises(WiresealError) as rf_ctx:
            list(sync_rfail)
        self.assertEqual(rf_ctx.exception.status_code, 429)
        self.assertEqual(rf_ctx.exception.code, "rate_limit_exceeded")
        self.assertIn("Responses stream rate limited", str(rf_ctx.exception))
        self.assertEqual(rf_ctx.exception.meta.signature, "sig_resp_fail_1")
        self.assertEqual(rf_ctx.exception.meta.served_model, "openai/gpt-6.2-sol")

        # 4. Bare JSON HTTP 200 error body when no `data:` SSE lines were seen (sync & async httpx)
        bare_json_bytes = b'{\n  "error": {\n    "type": "rate_limit_error",\n    "code": "proxy_200_err",\n    "message": "Upstream proxy returned HTTP 200 JSON error"\n  }\n}\n'
        sync_bare = WiresealStream(io.BytesIO(bare_json_bytes), parse_wireseal_headers({}))
        with self.assertRaises(WiresealError) as bare_ctx:
            list(sync_bare)
        self.assertEqual(bare_ctx.exception.status_code, 429)
        self.assertEqual(bare_ctx.exception.code, "proxy_200_err")
        self.assertIn("Upstream proxy returned HTTP 200 JSON error", str(bare_ctx.exception))

        # Verify AsyncWiresealStream (httpx byte stream) for all 4 edge cases
        class FakeLinesResponse:
            status_code = 200
            headers: dict[str, str] = {}

            def __init__(self, lines_to_yield: list[str]) -> None:
                self._lines = lines_to_yield

            async def aiter_bytes(self) -> Any:
                for ln in self._lines:
                    yield (ln + "\n").encode("utf-8")

            async def aclose(self) -> None:
                return None

        async def verify_async_edge_cases() -> None:
            # Async falsy + upstreamModel
            afalsy = AsyncWiresealStream(
                httpx_response=FakeLinesResponse(falsy_sse.decode("utf-8").splitlines()),
                meta=parse_wireseal_headers({}),
            )
            achunks = [c async for c in afalsy]
            self.assertEqual(len(achunks), 4)
            self.assertEqual(afalsy.meta.served_model, "deepseek/deepseek-v3-0324:free")
            self.assertEqual(afalsy.receipt["id"], "rcpt_falsy_ok")  # type: ignore[index]

            # Async mid-stream error + trailer drain
            adrain = AsyncWiresealStream(
                httpx_response=FakeLinesResponse(err_with_trailer_lines),
                meta=parse_wireseal_headers({}),
            )
            with self.assertRaises(WiresealError) as adrain_ctx:
                async for _ in adrain:
                    pass
            self.assertEqual(adrain_ctx.exception.status_code, 403)
            self.assertEqual(adrain_ctx.exception.meta.signature, "sig_drained_1")
            self.assertEqual(adrain_ctx.exception.meta.served_model, "rogue/model-v1")
            self.assertEqual(adrain.receipt["sig"], "sig_drained_1")  # type: ignore[index]

            # Async response.failed
            arfail = AsyncWiresealStream(
                httpx_response=FakeLinesResponse(resp_failed_lines),
                meta=parse_wireseal_headers({}),
            )
            with self.assertRaises(WiresealError) as arf_ctx:
                async for _ in arfail:
                    pass
            self.assertEqual(arf_ctx.exception.status_code, 429)
            self.assertEqual(arf_ctx.exception.meta.signature, "sig_resp_fail_1")

            # Async bare JSON HTTP 200 error
            abare = AsyncWiresealStream(
                httpx_response=FakeLinesResponse(bare_json_bytes.decode("utf-8").splitlines()),
                meta=parse_wireseal_headers({}),
            )
            with self.assertRaises(WiresealError) as abare_ctx:
                async for _ in abare:
                    pass
            self.assertEqual(abare_ctx.exception.status_code, 429)
            self.assertEqual(abare_ctx.exception.code, "proxy_200_err")

        asyncio.run(verify_async_edge_cases())

    def test_bare_json_200_on_streaming_request_raises_protocol_error_sync_and_async(self) -> None:
        # 1. Sync client receiving HTTP 200 application/json non-SSE body on stream=True
        client = Wireseal(api_key="wsl_live_py_bare", base_url=self.base_url)
        stream = client.chat_completions(
            model="trigger/bare-json-stream",
            messages=[{"role": "user", "content": "Stream"}],
            stream=True,
        )
        assert isinstance(stream, WiresealStream)
        with self.assertRaises(WiresealError) as sync_err:
            list(stream)
        self.assertEqual(sync_err.exception.status_code, 502)
        self.assertEqual(sync_err.exception.code, "stream_protocol_error")
        self.assertEqual(sync_err.exception.error_type, "protocol_error")
        self.assertFalse(sync_err.exception.is_retryable)
        self.assertEqual(sync_err.exception.meta.receipt_id, "rcpt_py_bare_1")
        self.assertEqual(sync_err.exception.meta.receipt_persistence, "confirmed")
        self.assertEqual(sync_err.exception.body["id"], "chatcmpl_py_bare")

        # 2. SSE trailer persistence field updates stream.meta.receipt_persistence & receipt_persisted
        ok_stream = client.chat_completions(
            model="openai/gpt-6.2-sol",
            messages=[{"role": "user", "content": "Stream"}],
            stream=True,
        )
        assert isinstance(ok_stream, WiresealStream)
        self.assertEqual(len(list(ok_stream)), 2)
        self.assertEqual(ok_stream.meta.receipt_persistence, "confirmed")
        self.assertIs(ok_stream.meta.receipt_persisted, True)

        # 3. AsyncWireseal (both stdlib-thread and httpx byte stream) raises identical protocol error
        async def run_async_bare() -> None:
            async with AsyncWireseal(
                api_key="wsl_live_py_bare",
                base_url=self.base_url,
                prefer_httpx=False,
            ) as thread_client:
                astream = await thread_client.chat_completions(
                    model="trigger/bare-json-stream",
                    messages=[{"role": "user", "content": "Stream"}],
                    stream=True,
                )
                assert isinstance(astream, AsyncWiresealStream)
                with self.assertRaises(WiresealError) as thread_err:
                    async for _ in astream:
                        pass
                self.assertEqual(thread_err.exception.status_code, 502)
                self.assertEqual(thread_err.exception.code, "stream_protocol_error")
                self.assertFalse(thread_err.exception.is_retryable)
                self.assertEqual(thread_err.exception.meta.receipt_persistence, "confirmed")

            class FakeJsonResponse:
                status_code = 200
                headers = {
                    "Content-Type": "application/json; charset=utf-8",
                    "X-Wireseal-Receipt-Id": "rcpt_httpx_bare",
                    "X-Wireseal-Receipt-Persistence": "pending",
                }

                async def aiter_bytes(self) -> Any:
                    yield b'{"id":"chatcmpl_httpx_bare","choices":[{"message":{"content":"nope"}}]}'

                async def aclose(self) -> None:
                    return None

            httpx_stream = AsyncWiresealStream(
                httpx_response=FakeJsonResponse(),
                meta=parse_wireseal_headers(FakeJsonResponse.headers),
            )
            with self.assertRaises(WiresealError) as httpx_err:
                async for _ in httpx_stream:
                    pass
            self.assertEqual(httpx_err.exception.status_code, 502)
            self.assertEqual(httpx_err.exception.code, "stream_protocol_error")
            self.assertFalse(httpx_err.exception.is_retryable)
            self.assertEqual(httpx_err.exception.meta.receipt_id, "rcpt_httpx_bare")
            self.assertEqual(httpx_err.exception.meta.receipt_persistence, "pending")

        asyncio.run(run_async_bare())


if __name__ == "__main__":
    unittest.main()
