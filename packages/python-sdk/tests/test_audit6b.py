# SPDX-License-Identifier: Apache-2.0
"""Audit 6B regressions for both Python transports."""

import asyncio
import io
import json
import os
import sys
import threading
import time
import unittest
from datetime import datetime, timezone
from email.message import Message
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from wireseal import (
    AsyncWireseal,
    AsyncWiresealStream,
    Wireseal,
    WiresealError,
    WiresealMeta,
    WiresealStream,
    canonicalize_receipt_payload,
    parse_wireseal_headers,
    verify_receipt_signature,
)
from wireseal.client import _parse_retry_after


# Signed with WebCrypto over JSON.stringify output. Kept in sync with audit6b-sdk.test.ts.
RECEIPT = {
    "receiptId": "rcpt_signed",
    "numbers": [1.0, 0.00001, 0.000001, 1e-7, 1e21, -0.0, 1e20, 1.2345678901234567, 5e-324],
    "keyId": "k1",
    "signature": "bCrM-msKxh84Bln-IadQADVA6OSakQYB48F8lwrKfCpqKjYKXLtXmBeAyE92LPdFQYoiTaE1h6prpVU5y3rGCg",
}
JWKS = {"keys": [{
    "kty": "OKP", "crv": "Ed25519", "kid": "k1", "x": "ShxYNHk2e0lb8KyoFMHDJKZ7X042zG6vZAxW_jBzTZI",
}]}
ERROR = {"type": "error", "message": "busy", "code": "rate_limit_exceeded", "param": "model"}
ERROR_EVENT = b"data: " + json.dumps(ERROR).encode() + b"\r\r"
TRAILER = b': wireseal-receipt {"id":"late","sig":"ok"}\r'


def sync_reply(data, headers):
    response = io.BytesIO(data.encode())
    response.headers = headers
    return response


def async_client(data, headers):
    reply = SimpleNamespace(status_code=200, text=data, headers=headers)
    return AsyncWireseal(httpx_client=Mock(request=AsyncMock(return_value=reply)))


class ByteResponse:
    def __init__(self, chunks):
        self.chunks = chunks
        self.closed = False

    async def aiter_bytes(self):
        for chunk in self.chunks:
            yield chunk

    async def aclose(self):
        self.closed = True


class TestReceipts(unittest.IsolatedAsyncioTestCase):
    async def test_unexpected_jwks_shape_returns_structured_failure(self):
        for raw in ("null", '["wrong"]', '{"keys":{}}'):
            with self.subTest(raw=raw):
                with patch("urllib.request.urlopen", return_value=sync_reply(raw, {})):
                    sync = Wireseal().verify_receipt(RECEIPT)
                other = await async_client(raw, {"content-type": "application/json"}).verify_receipt(RECEIPT)
                self.assertFalse(sync.valid)
                self.assertFalse(other.valid)
                self.assertEqual(sync.reason, other.reason)

    def test_javascript_number_and_signature_vector(self):
        self.assertEqual(
            canonicalize_receipt_payload({**RECEIPT, "merkleRoot": "excluded", "merkleIndex": 3}),
            '{"keyId":"k1","numbers":[1,0.00001,0.000001,1e-7,1e+21,0,100000000000000000000,'
            '1.2345678901234567,5e-324],"receiptId":"rcpt_signed"}',
        )
        self.assertTrue(verify_receipt_signature(RECEIPT, JWKS).valid)

    def test_nested_numbers_and_nonfinite_rejection(self):
        self.assertEqual(
            canonicalize_receipt_payload({"z": {"n": [-1e-7, -1.2e-6, 1.25e17, True, None, "1e-05"]}}),
            '{"z":{"n":[-1e-7,-0.0000012,125000000000000000,true,null,"1e-05"]}}',
        )
        for n in (float("inf"), float("nan"), -float("inf")):
            self.assertFalse(verify_receipt_signature({**RECEIPT, "numbers": [n]}, JWKS).valid)

    async def test_valid_signature_for_another_id_is_rejected_before_fetching_keys(self):
        data = json.dumps(RECEIPT)
        with patch("urllib.request.urlopen", side_effect=lambda *a, **k: sync_reply(data, {})) as send:
            sync = Wireseal()
            self.assertTrue(sync.verify_receipt(" rcpt_signed ", jwks=JWKS).valid)
            mismatch = sync.verify_receipt("rcpt_other")
            self.assertEqual(send.call_count, 2)
        client = async_client(data, {})
        self.assertTrue((await client.verify_receipt(" rcpt_signed ", jwks=JWKS)).valid)
        async_mismatch = await client.verify_receipt("rcpt_other")
        for result in (mismatch, async_mismatch):
            self.assertFalse(result.valid)
            self.assertIsNone(result.matched_kid)
            self.assertIn("mismatch", result.reason.lower())
            self.assertEqual(result.receipt_id, "rcpt_signed")

    async def test_missing_and_malformed_receipt_ids(self):
        for value in (None, 42, "  "):
            data = json.dumps({**RECEIPT, "receiptId": value})
            with patch("urllib.request.urlopen", return_value=sync_reply(data, {})):
                result = Wireseal().verify_receipt("rcpt_signed", jwks=JWKS)
            other = await async_client(data, {}).verify_receipt("rcpt_signed", jwks=JWKS)
            for outcome in (result, other):
                self.assertFalse(outcome.valid)
                self.assertIn("mismatch", outcome.reason.lower())


class TestStreams(unittest.IsolatedAsyncioTestCase):
    async def test_stream_error_status_and_retry_hint(self):
        for error, status in (
            ({"type": "invalid_request_error", "code": "zdr_route_unavailable"}, 422),
            ({"type": "error", "code": "upstream_429"}, 429),
            ({"type": "invalid_request_error", "code": "upstream_429", "status": 409}, 409),
        ):
            payload = json.dumps({"error": error}).encode()
            for raw in (payload, b"data: " + payload + b"\n\n" + TRAILER):
                with self.subTest(status=status, stream=raw != payload):
                    source = io.BytesIO(raw)
                    reply = ByteResponse([raw])
                    source.headers = reply.headers = {"Retry-After": "8"}
                    with self.assertRaises(WiresealError) as sync:
                        next(WiresealStream(source, WiresealMeta()))
                    with self.assertRaises(WiresealError) as async_:
                        await anext(AsyncWiresealStream(httpx_response=reply, meta=WiresealMeta()))
                    for exc in (sync.exception, async_.exception):
                        self.assertEqual((exc.status_code, exc.retry_after), (status, 8))
                        if raw != payload:
                            self.assertEqual(exc.meta.receipt_id, "late")

    async def test_aclose_discards_an_in_flight_httpx_read_before_decoding(self):
        for failure in (False, True):
            started = asyncio.Event()
            resume = asyncio.Event()

            async def chunks():
                started.set()
                await resume.wait()
                if failure:
                    raise ConnectionError("read interrupted by close")
                yield TRAILER + b'data: {"model":"late"}\r\r'

            reply = SimpleNamespace(aiter_bytes=chunks, aclose=AsyncMock())
            stream = AsyncWiresealStream(httpx_response=reply, meta=WiresealMeta())
            read = asyncio.create_task(anext(stream, None))
            await asyncio.wait_for(started.wait(), 2)
            await stream.aclose()
            resume.set()
            with self.subTest(failure=failure):
                self.assertIsNone(await asyncio.wait_for(read, 2))
                self.assertIsNone(stream.receipt)
                self.assertIsNone(stream.meta.served_model)
                reply.aclose.assert_awaited_once()

    async def test_aclose_discards_an_in_flight_thread_read_before_decoding(self):
        started = threading.Event()
        resume = threading.Event()

        def read1(_):
            started.set()
            if not resume.wait(2):
                raise TimeoutError("close did not release reader")
            return TRAILER + b'data: {"model":"late"}\r\r'

        raw = SimpleNamespace(read1=read1, close=Mock(side_effect=resume.set))
        meta = WiresealMeta()
        stream = AsyncWiresealStream(sync_stream=WiresealStream(raw, meta), meta=meta)
        read = asyncio.create_task(anext(stream, None))
        self.assertTrue(await asyncio.to_thread(started.wait, 2))
        await stream.aclose()
        self.assertIsNone(await asyncio.wait_for(read, 2))
        self.assertIsNone(stream.receipt)
        self.assertIsNone(stream.meta.served_model)
        raw.close.assert_called_once()

    async def test_cancelling_a_pending_reader_still_propagates_cancellation(self):
        started = asyncio.Event()

        async def chunks():
            started.set()
            await asyncio.Event().wait()
            yield b""

        reply = SimpleNamespace(aiter_bytes=chunks, aclose=AsyncMock())
        stream = AsyncWiresealStream(httpx_response=reply, meta=WiresealMeta())
        read = asyncio.create_task(anext(stream))
        await asyncio.wait_for(started.wait(), 2)
        read.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await read
        reply.aclose.assert_awaited_once()

    async def test_close_discards_buffered_chunks_and_retains_anthropic_served_model(self):
        first = {"type": "message_start", "message": {"model": " actual "}}
        data = b"data: " + json.dumps(first).encode() + b'\n\ndata: {"type":"message_stop"}\n\n'
        sync = WiresealStream(io.BytesIO(data), WiresealMeta())
        self.assertEqual(next(sync), first)
        sync.close()
        self.assertEqual(list(sync), [])
        self.assertEqual(sync.meta.served_model, "actual")
        for stream in (
            AsyncWiresealStream(httpx_response=ByteResponse([data]), meta=WiresealMeta()),
            AsyncWiresealStream(sync_stream=WiresealStream(io.BytesIO(data), WiresealMeta()), meta=WiresealMeta()),
        ):
            self.assertEqual(await anext(stream), first)
            self.assertEqual(stream.meta.served_model, "actual")
            await stream.aclose()
            self.assertEqual([event async for event in stream], [])

    async def test_multiline_data_bom_unicode_and_all_delimiters_byte_by_byte(self):
        for eol in ("\r", "\r\n", "\n"):
            data = eol.join([
                '\ufeffdata: {"text":', 'data: "a\u2028b\u2029c😀"}', "",
                'data: {"id":2}', "", ': wireseal-receipt {"sig":"ok"}', "",
                "data: [DONE]", "", 'data: {"ignored":true}', "", "",
            ]).encode()
            chunks = [bytes([byte]) for byte in data]
            sync = WiresealStream(iter(chunks), WiresealMeta())
            response = ByteResponse(chunks)
            stream = AsyncWiresealStream(httpx_response=response, meta=WiresealMeta())
            expected = [{"text": "a\u2028b\u2029c😀"}, {"id": 2}]
            with self.subTest(eol=eol):
                self.assertEqual(list(sync), expected)
                self.assertEqual([event async for event in stream], expected)
                self.assertEqual(sync.meta.signature, "ok")
                self.assertEqual(stream.meta.signature, "ok")
                self.assertTrue(response.closed)

    async def test_only_one_bom_at_start_is_removed_and_eof_flushes(self):
        raw = '\ufeff\ufeffdata: {"ignored":1}\r\r\ufeffdata: {"ignored":2}\r\rdata: {"ok":1}'.encode()
        sync = WiresealStream(io.BytesIO(raw), WiresealMeta())
        stream = AsyncWiresealStream(httpx_response=ByteResponse([raw]), meta=WiresealMeta())
        self.assertEqual(list(sync), [{"ok": 1}])
        self.assertEqual([event async for event in stream], [{"ok": 1}])

    def test_sync_cr_does_not_wait_for_lf_or_another_read(self):
        response = SimpleNamespace(read1=Mock(side_effect=[b'data: {"id":1}\r\r', AssertionError()]))
        stream = WiresealStream(response, WiresealMeta())
        self.assertEqual(next(stream), {"id": 1})
        stream.close()

    async def test_top_level_error_preserves_body_status_and_trailer(self):
        raw = ERROR_EVENT + TRAILER + b"data: [DONE]\r\r"
        sync = WiresealStream(io.BytesIO(raw), WiresealMeta())
        stream = AsyncWiresealStream(httpx_response=ByteResponse([raw]), meta=WiresealMeta())
        with self.assertRaises(WiresealError) as first:
            next(sync)
        with self.assertRaises(WiresealError) as second:
            await anext(stream)
        for error in (first.exception, second.exception):
            self.assertEqual(error.code, ERROR["code"])
            self.assertEqual(error.status_code, 429)
            self.assertEqual(error.body, ERROR)
            self.assertIn("busy", str(error))
            self.assertEqual(error.meta.signature, "ok")

    async def test_transport_reset_is_secondary_to_the_application_error(self):
        def chunks(exc):
            yield ERROR_EVENT
            yield TRAILER
            raise exc

        reset = OSError("reset")
        try:
            import httpx
            read_error = httpx.ReadError("reset")
        except ImportError:
            read_error = OSError("reset")
        sync = WiresealStream(chunks(reset), WiresealMeta())
        response = ByteResponse(chunks(read_error))
        stream = AsyncWiresealStream(httpx_response=response, meta=WiresealMeta())
        with self.assertRaises(WiresealError) as first:
            next(sync)
        with self.assertRaises(WiresealError) as second:
            await anext(stream)
        self.assertIs(first.exception.__cause__, reset)
        self.assertIs(second.exception.__cause__, read_error)
        self.assertTrue(response.closed)
        for error in (first.exception, second.exception):
            self.assertEqual(error.status_code, 429)
            self.assertEqual(error.meta.receipt_id, "late")

    async def test_drain_is_bounded_and_never_yields_after_error(self):
        def chunks():
            yield ERROR_EVENT
            for _ in range(100):
                yield b'data: {"ignored":true}\r\r'
            self.fail("read past the trailer drain budget")

        sync = WiresealStream(chunks(), WiresealMeta())
        response = ByteResponse(chunks())
        stream = AsyncWiresealStream(httpx_response=response, meta=WiresealMeta())
        with self.assertRaises(WiresealError) as first:
            next(sync)
        with self.assertRaises(WiresealError) as second:
            await anext(stream)
        self.assertIsNone(first.exception.__cause__)
        self.assertIsNone(second.exception.__cause__)
        self.assertTrue(response.closed)

    async def test_transport_failure_without_a_typed_error_is_still_raised(self):
        def broken():
            yield b'data: {"id":1}\r\r'
            raise OSError("reset")

        sync = WiresealStream(broken(), WiresealMeta())
        response = ByteResponse(broken())
        stream = AsyncWiresealStream(httpx_response=response, meta=WiresealMeta())
        self.assertEqual(next(sync), {"id": 1})
        self.assertEqual(await anext(stream), {"id": 1})
        with self.assertRaisesRegex(OSError, "reset"):
            next(sync)
        with self.assertRaisesRegex(OSError, "reset"):
            await anext(stream)
        self.assertTrue(response.closed)


class TestHTTP(unittest.IsolatedAsyncioTestCase):
    def test_only_http_urls_are_listed_and_counted_as_web_sources(self):
        for header in (
            "https://one.test, data:text/plain, invalid, https://two.test",
            json.dumps(["https://one.test", {"url": "file:///local"}, {"url": "https://two.test"}]),
        ):
            meta = parse_wireseal_headers({"x-wireseal-web-sources": header})
            self.assertEqual(list(meta.web_source_urls), ["https://one.test", "https://two.test"])
            self.assertEqual(meta.web_sources, 2)

    async def test_speech_preserves_case_insensitive_media_type(self):
        headers = {"content-type": "audio/ogg"}
        with patch("urllib.request.urlopen", return_value=sync_reply("audio", headers)):
            sync = Wireseal().audio_speech("text")
        reply = SimpleNamespace(status_code=200, content=b"audio", headers=headers)
        client = AsyncWireseal(httpx_client=Mock(request=AsyncMock(return_value=reply)))
        other = await client.audio_speech("text")
        self.assertEqual(sync.content_type, "audio/ogg")
        self.assertEqual(other.content_type, "audio/ogg")

    async def test_transcriptions_follow_media_type_and_requested_format(self):
        for content_type, fmt, raw, expected in (
            ("text/plain; charset=UTF-8", None, "{spoken", {"text": "{spoken"}),
            ("text/plain", "text", '{"a":1}', {"text": '{"a":1}'}),
            ("", "srt", "{time}", {"text": "{time}"}),
            ("application/octet-stream", "vtt", '{"a":1}', {"text": '{"a":1}'}),
            ("", "text", '{"a":1}', {"text": '{"a":1}'}),
            ("application/json; charset=utf-8", None, '{"text":"ok"}', {"text": "ok"}),
            ("", None, '{"text":"ok"}', {"text": "ok"}),
            ("application/octet-stream", None, "{literal", {"text": "{literal"}),
        ):
            headers = {"content-type": content_type} if content_type else {}
            with self.subTest(content_type=content_type, fmt=fmt):
                with patch("urllib.request.urlopen", return_value=sync_reply(raw, headers)):
                    sync = Wireseal().audio_transcriptions(b"audio", response_format=fmt)
                other = await async_client(raw, headers).audio_transcriptions(b"audio", response_format=fmt)
                self.assertEqual(sync.data, expected)
                self.assertEqual(other.data, expected)

    def test_asctime_is_always_gmt(self):
        now = datetime(1994, 11, 6, 8, 49, 30, tzinfo=timezone.utc).timestamp()
        try:
            with patch.dict(os.environ, TZ="America/Los_Angeles"), patch("time.time", return_value=now):
                if hasattr(time, "tzset"):
                    time.tzset()
                self.assertEqual(_parse_retry_after("Sun Nov  6 08:49:37 1994"), 7)
                self.assertEqual(_parse_retry_after("Sun, 06 Nov 1994 08:49:37 GMT"), 7)
        finally:
            if hasattr(time, "tzset"):
                time.tzset()

    def test_repeated_headers_keep_all_attempts_and_separate_singletons(self):
        fields = [
            ("X-Wireseal-Attempted-Providers", "a, b"), ("x-wireseal-attempted-providers", "c"),
            ("X-Wireseal-Receipt-Id", "old"), ("x-wireseal-receipt-id", "id"),
            ("X-Wireseal-Signature", "sig"),
        ]
        message = Message()
        for k, v in fields:
            message[k] = v
        cases = [message, fields]
        try:
            import httpx
            cases.append(httpx.Headers(fields))
        except ImportError:
            pass
        for headers in cases:
            with self.subTest(headers=type(headers)):
                meta = parse_wireseal_headers(headers)
                self.assertEqual(meta.attempted_providers, ["a", "b", "c"])
                self.assertEqual(meta.receipt_id, "id")
                self.assertEqual(meta.signature, "sig")
