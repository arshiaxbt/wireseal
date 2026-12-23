# SPDX-License-Identifier: Apache-2.0
"""Comprehensive unittest suite for the zero-dependency Wireseal Python SDK."""

from __future__ import annotations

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

from wireseal import (  # noqa: E402
    Wireseal,
    WiresealError,
    WiresealMeta,
    WiresealResponse,
    WiresealStream,
    build_model_id,
    create_openai_client,
    parse_wireseal_headers,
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
                raw = self.rfile.read(length).decode("utf-8")
                state.last_body = json.loads(raw)
                return state.last_body
            state.last_body = None
            return None

        def do_GET(self) -> None:  # noqa: N802
            self._capture_request()
            if self.path.startswith("/v1/models"):
                payload = {
                    "object": "list",
                    "data": [
                        {"id": "openai/gpt-6.2-sol", "object": "model"},
                        {"id": "wireseal/decision", "object": "model"},
                    ],
                }
                body = json.dumps(payload).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if self.path.startswith("/v1/receipts/"):
                receipt_id = self.path.split("/v1/receipts/", 1)[1]
                payload = {
                    "version": "1",
                    "receiptId": receipt_id,
                    "signature": "sig_receipt_lookup",
                }
                body = json.dumps(payload).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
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
                    self.send_header("Content-Length", str(len(err_body)))
                    self.end_headers()
                    self.wfile.write(err_body)
                    return

                if parsed.get("stream") is True:
                    sse = (
                        'data: {"id":"chatcmpl_py_s1","object":"chat.completion.chunk",'
                        '"choices":[{"index":0,"delta":{"content":"Wire"},"finish_reason":null}]}\r\n\r\n'
                        'data: {"id":"chatcmpl_py_s1","object":"chat.completion.chunk",'
                        '"choices":[{"index":0,"delta":{"content":"seal"},"finish_reason":"stop"}]}\n\n'
                        ': wireseal-receipt {"id":"rcpt_pystream12345678","kid":"k1",'
                        '"sig":"sig_py_stream_final","sha256":"deadbeef","toolCallSafety":"schema-valid"}\n\n'
                        "data: [DONE]\n\n"
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("X-Wireseal-Receipt-Id", "rcpt_pystream12345678")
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
                payload = {
                    "model": "wireseal/decision",
                    "provider": "google-ai-studio",
                    "answers": {"approve": True, "risk": "low"},
                }
                body = json.dumps(payload).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("X-Wireseal-Receipt-Id", "rcpt_pydec12345678901")
                self.send_header("X-Wireseal-Structured-Output", "native")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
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


class TestParseWiresealHeaders(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
