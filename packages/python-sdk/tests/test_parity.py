# SPDX-License-Identifier: Apache-2.0
"""Gateway wire-format regressions shared by the sync and async clients."""

import asyncio
import io
import json
import sys
import unittest
from email.utils import formatdate
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
from urllib.error import HTTPError, URLError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wireseal import (
    AsyncWireseal,
    Wireseal,
    WiresealError,
    WiresealExhaustedProviderInfo,
    WiresealMeta,
    WiresealStream,
    build_model_id,
    parse_wireseal_error_context,
    parse_wireseal_headers,
)


def response(body, headers=None):
    raw = io.BytesIO(json.dumps(body).encode())
    raw.headers = headers or {}
    return raw


PROVIDER = {
    "provider": "groq",
    "reason": "busy",
    "retryAfterSeconds": 0,
    "cooldownUntilMs": 42,
}
CONTEXT = {
    "code": "provider_cooldown_exhausted",
    "exhaustedProviders": [{**PROVIDER, "status": 504, "kind": "timeout"}],
    "requiredProviders": ["groq"],
    "suggestedModifiers": [":never-stop"],
    "supportsOAuth": False,
}
ERROR = {"code": "upstream_429", "message": "busy", "type": "rate_limit_error", "wireseal": CONTEXT}


class TestParity(unittest.TestCase):
    def test_modifier_removal_requires_explicit_false(self):
        slug = " m:free:REDACT:ZDR:cache:online:CACHE "
        self.assertEqual(build_model_id(slug), "m:free:zdr:redact:online:cache")
        self.assertEqual(
            build_model_id(slug, cache=False, never_stop=True, online=False),
            "m:free:zdr:never-stop:redact",
        )

    def test_decisions_modifiers_are_not_upstream_json_fields(self):
        with patch("urllib.request.urlopen", return_value=response({})) as send:
            Wireseal().decisions(
                "m:free", "text", {}, zdr=True, never_stop=True, redact=True, online=True, cache=True
            )
        req = send.call_args.args[0]
        self.assertEqual(json.loads(req.data), {
            "model": "m:free:zdr:never-stop:redact:online:cache", "input": "text", "questions": {},
        })
        headers = {k.lower(): v for k, v in req.header_items()}
        for name in ("zdr-only", "never-stop", "redact", "online", "cache"):
            self.assertEqual(headers["x-wireseal-" + name], "true")

    def test_sync_and_thread_fallback_keep_catalog_filters_and_timeout(self):
        model = {"live_available": True, "routes": [{"provider": "groq", "live_available": False}]}
        with patch("urllib.request.urlopen", side_effect=lambda *a, **k: response({"data": [model]})) as send:
            for client in (Wireseal(timeout=0.25), AsyncWireseal(prefer_httpx=False, timeout=0.25)):
                result = client.models(include_offline=True, connected_only=False)
                if isinstance(client, AsyncWireseal):
                    result = asyncio.run(result)
                self.assertEqual(result.data["data"][0], model)
                self.assertTrue(send.call_args.args[0].full_url.endswith(
                    "/models?include_offline=true&connected_only=false"
                ))
                self.assertEqual(send.call_args.kwargs["timeout"], 0.25)

    def test_rejects_invalid_timeouts_before_opening_transport(self):
        for timeout in (0, -1, float("nan"), float("inf")):
            for cls in (Wireseal, AsyncWireseal):
                with self.subTest(timeout=timeout, cls=cls), self.assertRaisesRegex(ValueError, "timeout"):
                    cls(timeout=timeout)

    def test_transport_timeout_retains_cause(self):
        failure = URLError(TimeoutError("read timed out"))
        with patch("urllib.request.urlopen", side_effect=failure):
            with self.assertRaises(TimeoutError) as caught:
                Wireseal().models()
        self.assertIs(caught.exception.__cause__, failure)

    def test_malformed_headers_and_blank_trailers_do_not_replace_receipt(self):
        meta = parse_wireseal_headers([
            ("x-wireseal-RECEIPT-id", "  rcpt_test  "),
            ("X-Wireseal-Signature", " signed "),
            ("X-Wireseal-Receipt-Persisted", "false"),
            ("X-Wireseal-Cache-Read-Tokens", "1_000"),
            ("X-Wireseal-Failover-Count", "1, 2"),
            ("X-Wireseal-Queued-Ms", "9007199254740992"),
            ("X-Wireseal-Compacted-Ratio", "NaN%"),
            ("X-Wireseal-Zdr-Enforced", "maybe"),
        ])
        stream = WiresealStream(io.BytesIO(
            b': wireseal-receipt {broken}\n: wireseal-receipt {"id":" ","sig":123}\n'
            b'data: [DONE]\n\n'
        ), meta)
        self.assertEqual(list(stream), [])
        self.assertEqual(meta, WiresealMeta(receipt_id="rcpt_test", signature="signed", receipt_persisted=False))

    def test_context_filters_malformed_items_and_accepts_legacy_entries(self):
        entries = [
            PROVIDER, None, {**PROVIDER, "kind": "bad"}, {**PROVIDER, "status": True},
            {**PROVIDER, "retryAfterSeconds": float("inf")}, {**PROVIDER, "cooldownUntilMs": -1},
        ]
        kinds = ["rate_limited", "quota_exhausted", "timeout", "upstream_error"]
        entries.extend({**PROVIDER, "kind": k} for k in kinds)
        ctx = parse_wireseal_error_context({"wireseal": {**CONTEXT, "exhaustedProviders": entries}})
        self.assertIsNotNone(ctx)
        self.assertEqual([item.kind for item in ctx.exhausted_providers], [None, *kinds])
        self.assertIsNone(parse_wireseal_error_context({"error": {"wireseal": []}}))

    def test_http_and_stream_errors_preserve_provider_information(self):
        raw = io.BytesIO(json.dumps({"error": ERROR}).encode())
        failure = HTTPError("https://example.test", 429, "busy", {
            "retry-after": formatdate(1010, usegmt=True), "X-Wireseal-Receipt-Id": "rcpt_error",
        }, raw)
        with patch("urllib.request.urlopen", side_effect=failure), patch("wireseal.client.time.time", return_value=1000.5):
            with self.assertRaises(WiresealError) as http:
                Wireseal().models()
        self.assertTrue(raw.closed)
        self.assertEqual(http.exception.retry_after, 10)
        self.assertEqual(http.exception.meta.receipt_id, "rcpt_error")

        event = {"type": "response.failed", "response": {"error": ERROR}}
        stream = WiresealStream(io.BytesIO(f"data: {json.dumps(event)}\n\n".encode()), WiresealMeta())
        with self.assertRaises(WiresealError) as sse:
            list(stream)
        for err in (http.exception, sse.exception):
            self.assertEqual(err.code, "upstream_429")
            self.assertTrue(err.is_retryable)
            self.assertEqual(err.status_code, 429)
            self.assertEqual(err.wireseal.code, CONTEXT["code"])
            self.assertFalse(err.wireseal.supports_oauth)
            self.assertEqual(err.wireseal.suggested_modifiers, (":never-stop",))
            self.assertEqual(err.exhausted_providers, (
                WiresealExhaustedProviderInfo("groq", "busy", 0, 42, 504, "timeout"),
            ))
            self.assertEqual(parse_wireseal_error_context(err), err.wireseal)


class TestInjectedTransport(unittest.IsolatedAsyncioTestCase):
    async def test_application_errors_on_success_preserve_context_in_every_transport(self):
        for name, args in (
            ("chat_completions", ("m", [])), ("messages", ("m", [])),
            ("responses", ("m", "text")), ("decisions", ("m", "text", {})),
            ("embeddings", ("m", "text")),
        ):
            body = {"error": ERROR}
            headers = {"Retry-After": "4", "X-Wireseal-Receipt-Id": "rcpt_failure"}
            reply = SimpleNamespace(status_code=200, text=json.dumps(body), headers=headers)
            for client in (Wireseal(), AsyncWireseal(prefer_httpx=False),
                           AsyncWireseal(httpx_client=Mock(request=AsyncMock(return_value=reply)))):
                raw = response(body, headers)
                with self.subTest(method=name, client=type(client).__name__):
                    with patch("urllib.request.urlopen", return_value=raw) as send, self.assertRaises(WiresealError) as caught:
                        result = getattr(client, name)(*args)
                        if isinstance(client, AsyncWireseal):
                            await result
                    if send.called:
                        self.assertTrue(raw.closed)
                    error = caught.exception
                    self.assertEqual((error.status_code, error.retry_after), (429, 4))
                    self.assertEqual(error.meta.receipt_id, "rcpt_failure")
                    self.assertEqual(error.exhausted_providers[0].kind, "timeout")

    async def test_successful_http_response_can_contain_an_explicit_failure(self):
        replies = [
            {"type": "response.failed", "response": {"error": {"code": "zdr_route_unavailable"}}},
            {"object": "response", "status": "failed", "error": None},
            {"status": "completed", "error": {"message": " "}},
        ]
        for reply, status in zip(replies, (422, 502, None)):
            http = SimpleNamespace(status_code=200, text=json.dumps(reply), headers={})
            client = AsyncWireseal(httpx_client=Mock(request=AsyncMock(return_value=http)))
            if status is not None:
                with self.assertRaises(WiresealError) as caught:
                    await client.responses("m", "text")
                self.assertEqual(caught.exception.status_code, status)
            else:
                self.assertEqual((await client.responses("m", "text")).data, reply)

    async def test_timeout_and_modifiers_on_json_binary_and_stream_requests(self):
        reply = SimpleNamespace(status_code=200, text="{}", content=b"audio", headers={})
        transport = Mock(request=AsyncMock(return_value=reply), send=AsyncMock(side_effect=TimeoutError))
        async with AsyncWireseal(timeout=1.5, httpx_client=transport) as client:
            await client.images_generate("hi", model="m:cache", zdr=True, redact=True, never_stop=True, cache=False)
            req = transport.request.call_args.kwargs
            self.assertEqual(req["timeout"], 1.5)
            self.assertEqual(json.loads(req["content"]), {"model": "m:zdr:never-stop:redact", "prompt": "hi"})
            self.assertEqual(req["headers"]["X-Wireseal-Never-Stop"], "true")
            self.assertNotIn("X-Wireseal-Cache", req["headers"])
            await client.audio_speech("hi")
            self.assertEqual(transport.request.call_args.kwargs["timeout"], 1.5)
            with self.assertRaises(TimeoutError):
                await client.chat_completions("m", [], stream=True)
            self.assertEqual(transport.build_request.call_args.kwargs["timeout"], 1.5)

    async def test_httpx_errors_retain_retry_and_receipt_metadata(self):
        for delay, expected in (("2.5", 2.5), ("-1", None), ("inf", None), ("NaN", None), ("junk", None)):
            reply = SimpleNamespace(
                status_code=429, text=json.dumps({"error": ERROR}),
                headers={
                    "retry-after": delay,
                    "x-wireseal-receipt-id": "rcpt_httpx",
                    "x-wireseal-compat-fallback": "json_schema",
                },
            )
            client = AsyncWireseal(httpx_client=Mock(request=AsyncMock(return_value=reply)))
            with self.subTest(delay=delay), self.assertRaises(WiresealError) as caught:
                await client.models()
            self.assertEqual(caught.exception.meta.receipt_id, "rcpt_httpx")
            self.assertEqual(caught.exception.meta.compat_fallback, "json_schema")
            self.assertEqual(caught.exception.retry_after, expected)
            self.assertEqual(caught.exception.exhausted_providers[0].kind, "timeout")

    async def test_closes_failed_stream_even_when_read_times_out(self):
        reply = SimpleNamespace(status_code=503, aread=AsyncMock(side_effect=TimeoutError), aclose=AsyncMock())
        client = AsyncWireseal(httpx_client=Mock(send=AsyncMock(return_value=reply)))
        with self.assertRaises(TimeoutError):
            await client.chat_completions("m", [], stream=True)
        reply.aclose.assert_awaited_once()

    async def test_stream_error_does_not_accept_success_status_or_retry_zdr(self):
        reply = SimpleNamespace(
            status_code=200,
            headers={},
            aclose=AsyncMock(),
        )

        async def chunks():
            yield b'data: {"error":{"status":200,"code":"zdr_route_unavailable"}}\n\n'

        reply.aiter_bytes = chunks
        transport = Mock(send=AsyncMock(return_value=reply))
        client = AsyncWireseal(httpx_client=transport)
        stream = await client.chat_completions("m:zdr", [], stream=True)
        with self.assertRaises(WiresealError) as caught:
            await anext(stream)
        self.assertEqual(caught.exception.status_code, 422)
        self.assertFalse(caught.exception.is_retryable)
        transport.send.assert_awaited_once()
        reply.aclose.assert_awaited_once()


class TestMediaResponses(unittest.IsolatedAsyncioTestCase):
    async def responses(self, method, status, content, headers):
        headers["X-Wireseal-Receipt-Id"] = "mesh"
        results = []
        for client in (Wireseal(), AsyncWireseal(prefer_httpx=False)):
            reply = io.BytesIO(content)
            reply.headers = headers
            reply.status = status
            with patch("urllib.request.urlopen", return_value=reply):
                call = getattr(client, method)("lighthouse")
                results.append(await call if isinstance(client, AsyncWireseal) else call)
            self.assertTrue(reply.closed)
        reply = SimpleNamespace(status_code=status, content=content, headers=headers,
                                text=content.decode(errors="replace"))
        transport = Mock(request=AsyncMock(return_value=reply))
        results.append(await getattr(AsyncWireseal(httpx_client=transport), method)("lighthouse"))
        transport.request.assert_awaited_once()
        for result in results:
            self.assertEqual(result.status_code, status)
            self.assertEqual(result.meta.receipt_id, "mesh")
        return results

    async def test_binary_mesh_preserves_bytes(self):
        content = b"glTF\x00\xff"
        for media_type in ("model/gltf-binary", "Application/Octet-Stream; version=1"):
            for result in await self.responses("generate_3d", 200, content, {"content-type": media_type}):
                self.assertEqual(result.content, content)
                self.assertEqual(result.content_type, media_type)

    async def test_completed_json_mesh(self):
        for result in await self.responses("generate_3d", 200, b'{"glb_b64":"Z2xi"}', {}):
            self.assertEqual(result.data, {"glb_b64": "Z2xi"})

    async def test_async_job_headers_with_empty_text_and_json_bodies(self):
        for method in ("generate_3d", "images_generate", "generate_video"):
            for body in (b"", b"queued", b'{"status":"pending","id":"abc"}'):
                headers = {"Content-Type": "application/json", "Retry-After": "4",
                           "Location": "/jobs/abc", "nvcf-reqid": "job-1"}
                for result in await self.responses(method, 202, body, headers):
                    self.assertEqual(result.job.request_id, "job-1")
                    self.assertEqual(result.job.location, "/jobs/abc")
                    self.assertEqual(result.job.retry_after, "4")
                    self.assertEqual(result.data["status"], "pending")
                    if body.startswith(b"{"):
                        self.assertEqual(result.data["id"], "abc")

    async def test_job_id_in_body(self):
        for result in await self.responses("generate_3d", 202, b'{"nvcf-reqid":"body-id"}', {}):
            self.assertEqual(result.job.request_id, "body-id")
