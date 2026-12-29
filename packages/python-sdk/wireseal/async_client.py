# SPDX-License-Identifier: Apache-2.0
"""Async Python 3.10+ client for Wireseal AI Gateway.

Uses ``httpx.AsyncClient`` when ``httpx`` is installed, and falls back seamlessly to
``asyncio.to_thread`` over the zero-dependency sync :class:`Wireseal` client otherwise.
"""

from __future__ import annotations

import asyncio
import json
import os
import urllib.parse
from collections.abc import AsyncIterator, Mapping
from typing import Any

from .client import (
    DEFAULT_BASE_URL,
    SDK_VERSION,
    ReceiptVerificationResult,
    Wireseal,
    WiresealBinaryResponse,
    WiresealError,
    WiresealMeta,
    WiresealResponse,
    WiresealStream,
    _MediaModifiers,
    _ModelModifiers,
    _SSEDecoder,
    _THREE_D_ACCEPT,
    _check_inference_data,
    _decode_3d,
    _decode_generation,
    _decode_transcription,
    _encode_multipart_form_data,
    _http_error_from_response,
    _normalize_headers_map,
    _receipt_id_mismatch,
    _read_binary_file,
    _resolve_origin,
    build_model_id,
    build_wireseal_headers,
    parse_wireseal_headers,
    verify_receipt_signature,
)


def _build_httpx_error(response: Any) -> WiresealError:
    return _http_error_from_response(response.status_code, response.headers, response.text)


class AsyncWiresealStream(AsyncIterator[dict[str, Any]]):
    """Async SSE stream yielding parsed JSON chunks and capturing Wireseal receipt trailers."""

    def __init__(
        self,
        *,
        sync_stream: WiresealStream | None = None,
        httpx_response: Any = None,
        meta: WiresealMeta,
        content_type: str | None = None,
    ) -> None:
        self._sync_stream = sync_stream
        self._httpx_response = httpx_response
        self.meta = meta
        inferred_ct = content_type
        if inferred_ct is None and httpx_response is not None:
            raw_headers = getattr(httpx_response, "headers", None)
            if raw_headers is not None:
                inferred_ct = _normalize_headers_map(raw_headers).get("content-type")
        self._decoder = _SSEDecoder(meta, content_type=inferred_ct)
        self._closed = False
        self._aiter = self._iter_events()

    @property
    def receipt_trailer(self) -> dict[str, Any] | None:
        if self._sync_stream is not None:
            return self._sync_stream.receipt_trailer
        return self._decoder.receipt_trailer

    @property
    def receipt(self) -> dict[str, Any] | None:
        """Alias for :attr:`receipt_trailer` decoded from the stream."""
        return self.receipt_trailer

    async def _iter_events(self) -> AsyncIterator[dict[str, Any]]:
        if self._sync_stream is not None:
            sentinel = object()

            def _next_or_sentinel(stream: WiresealStream) -> Any:
                try:
                    return next(stream)
                except StopIteration:
                    return sentinel

            try:
                while True:
                    item = await asyncio.to_thread(_next_or_sentinel, self._sync_stream)
                    if self._closed or item is sentinel:
                        break
                    self.meta = self._sync_stream.meta
                    yield item
            finally:
                self.meta = self._sync_stream.meta
                await self.aclose()
            return

        decoder = self._decoder
        try:
            try:
                chunks = self._httpx_response.aiter_bytes()
                while not decoder.done:
                    try:
                        if decoder.error is None:
                            chunk = await anext(chunks, None)
                        else:
                            remaining = decoder.drain_remaining
                            if not remaining:
                                break
                            chunk = await asyncio.wait_for(anext(chunks, None), remaining)
                    except Exception:
                        if self._closed:
                            return
                        raise
                    # Closing the response can wake an outstanding read with
                    # one buffered chunk. It cannot update metadata after close.
                    if self._closed:
                        return
                    if chunk is None:
                        for event in decoder.feed(b"", final=True):
                            yield event
                        break
                    for event in decoder.feed(chunk):
                        yield event
            finally:
                await self.aclose()
        except Exception as cause:
            if decoder.error is not None:
                raise decoder.error from cause
            raise
        if decoder.error is not None:
            raise decoder.error

    async def aclose(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self._sync_stream is not None:
            await asyncio.to_thread(self._sync_stream.close)
        if self._httpx_response is not None:
            aclose_fn = getattr(self._httpx_response, "aclose", None)
            if callable(aclose_fn):
                await aclose_fn()

    def __aiter__(self) -> AsyncWiresealStream:
        return self

    async def __anext__(self) -> dict[str, Any]:
        if self._closed:
            raise StopAsyncIteration
        item = await self._aiter.__anext__()
        if self._closed:
            raise StopAsyncIteration
        return item

    async def __aenter__(self) -> AsyncWiresealStream:
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        await self.aclose()


class AsyncWireseal:
    """Async Python client for Wireseal AI Gateway across all 17 endpoints.

    Automatically uses ``httpx.AsyncClient`` when ``httpx`` is installed; otherwise uses
    ``asyncio.to_thread`` over the zero-dependency standard-library :class:`Wireseal` client.
    """

    def __init__(
        self,
        api_key: str = "",
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = 60.0,
        session_id: str | None = None,
        *,
        default_provider_routing: Mapping[str, Any] | None = None,
        default_headers: Mapping[str, str] | None = None,
        prefer_httpx: bool = True,
        httpx_client: Any | None = None,
    ) -> None:
        self._sync = Wireseal(
            api_key=api_key,
            base_url=base_url,
            timeout=timeout,
            session_id=session_id,
            default_provider_routing=default_provider_routing,
            default_headers=default_headers,
        )
        self.api_key = self._sync.api_key
        self.base_url = self._sync.base_url
        self.timeout = self._sync.timeout
        self.session_id = self._sync.session_id
        self.default_provider_routing = self._sync.default_provider_routing
        self.default_headers = self._sync.default_headers

        self._owns_httpx_client = False
        self._httpx_client: Any | None = httpx_client
        if self._httpx_client is None and prefer_httpx:
            try:
                import httpx  # type: ignore[import-not-found]

                self._httpx_client = httpx.AsyncClient(timeout=self.timeout)
                self._owns_httpx_client = True
            except ImportError:
                self._httpx_client = None

    @property
    def backend(self) -> str:
        """Returns ``'httpx'`` when backed by ``httpx.AsyncClient``, or ``'stdlib-thread'``."""
        return "httpx" if self._httpx_client is not None else "stdlib-thread"

    async def aclose(self) -> None:
        if self._httpx_client is not None and self._owns_httpx_client:
            await self._httpx_client.aclose()
            self._httpx_client = None
            self._owns_httpx_client = False

    async def __aenter__(self) -> AsyncWireseal:
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        await self.aclose()

    def _build_httpx_headers(
        self,
        *,
        headers: Mapping[str, str] | None = None,
        accept: str = "application/json",
        content_type: str | None = None,
    ) -> dict[str, str]:
        req_headers: dict[str, str] = {
            "Accept": accept,
            "User-Agent": f"wireseal-python/{SDK_VERSION}",
        }
        if self.api_key:
            req_headers["Authorization"] = f"Bearer {self.api_key}"
        req_headers.update(self.default_headers)
        if headers:
            req_headers.update(headers)
        if content_type:
            req_headers["Content-Type"] = content_type
        return req_headers

    async def _httpx_json(
        self,
        method: str,
        path: str,
        *,
        absolute_url: str | None = None,
        payload: dict[str, Any] | None = None,
        raw_body: bytes | None = None,
        content_type: str | None = None,
        response_format: str | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        assert self._httpx_client is not None
        url = absolute_url or f"{self.base_url}{path}"
        req_headers = self._build_httpx_headers(
            headers=headers,
            content_type=content_type or ("application/json" if payload is not None else None),
        )
        content = raw_body if raw_body is not None else (json.dumps(payload).encode("utf-8") if payload is not None else None)
        response = await self._httpx_client.request(
            method, url, content=content, headers=req_headers, timeout=self.timeout
        )
        if not 200 <= response.status_code < 300:
            raise _build_httpx_error(response)
        if response.status_code == 202 and path in ("/images/generations", "/videos/generations"):
            return _decode_generation(response.text, response.headers, response.status_code)
        meta = parse_wireseal_headers(response.headers)
        raw = response.text
        ct = _normalize_headers_map(response.headers).get("content-type", "")
        if path == "/audio/transcriptions":
            data = _decode_transcription(raw, ct, response_format)
        else:
            data = json.loads(raw) if "application/json" in ct or raw.lstrip().startswith("{") else {"text": raw}
        if path in ("/chat/completions", "/responses", "/messages", "/decisions", "/embeddings"):
            _check_inference_data(data, meta, response.headers)
        return WiresealResponse(data=data, meta=meta, status_code=int(response.status_code))

    async def _httpx_stream(
        self,
        method: str,
        path: str,
        *,
        payload: dict[str, Any],
        headers: Mapping[str, str] | None = None,
    ) -> AsyncWiresealStream:
        assert self._httpx_client is not None
        url = f"{self.base_url}{path}"
        req_headers = self._build_httpx_headers(
            headers=headers,
            accept="text/event-stream",
            content_type="application/json",
        )
        req = self._httpx_client.build_request(
            method,
            url,
            content=json.dumps(payload).encode("utf-8"),
            headers=req_headers,
            timeout=self.timeout,
        )
        response = await self._httpx_client.send(req, stream=True)
        if not 200 <= response.status_code < 300:
            try:
                await response.aread()
                raise _build_httpx_error(response)
            finally:
                await response.aclose()
        meta = parse_wireseal_headers(response.headers)
        return AsyncWiresealStream(httpx_response=response, meta=meta)

    async def chat_completions(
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
    ) -> WiresealResponse | AsyncWiresealStream:
        modifiers = _ModelModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, compact=compact, online=online, cache=cache,
        )
        if self._httpx_client is None:
            res = await asyncio.to_thread(
                self._sync.chat_completions,
                model,
                messages,
                provider_routing=provider_routing,
                **modifiers,
                response_format=response_format,
                tools=tools,
                stream=stream,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
            if isinstance(res, WiresealStream):
                return AsyncWiresealStream(sync_stream=res, meta=res.meta)
            return res

        effective_model = build_model_id(model, **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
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
        if stream:
            return await self._httpx_stream("POST", "/chat/completions", payload=payload, headers=req_headers)
        return await self._httpx_json("POST", "/chat/completions", payload=payload, headers=req_headers)

    async def messages(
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
    ) -> WiresealResponse | AsyncWiresealStream:
        modifiers = _ModelModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, compact=compact, online=online, cache=cache,
        )
        if self._httpx_client is None:
            res = await asyncio.to_thread(
                self._sync.messages,
                model,
                messages,
                max_tokens=max_tokens,
                system=system,
                tools=tools,
                provider_routing=provider_routing,
                **modifiers,
                stream=stream,
                session_id=session_id,
                anthropic_version=anthropic_version,
                extra_headers=extra_headers,
                **kwargs,
            )
            if isinstance(res, WiresealStream):
                return AsyncWiresealStream(sync_stream=res, meta=res.meta)
            return res

        effective_model = build_model_id(model, **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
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
        if stream:
            return await self._httpx_stream("POST", "/messages", payload=payload, headers=req_headers)
        return await self._httpx_json("POST", "/messages", payload=payload, headers=req_headers)

    async def responses(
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
    ) -> WiresealResponse | AsyncWiresealStream:
        modifiers = _ModelModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, compact=compact, online=online, cache=cache,
        )
        if self._httpx_client is None:
            res = await asyncio.to_thread(
                self._sync.responses,
                model,
                input_data,
                provider_routing=provider_routing,
                **modifiers,
                tools=tools,
                stream=stream,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
            if isinstance(res, WiresealStream):
                return AsyncWiresealStream(sync_stream=res, meta=res.meta)
            return res

        effective_model = build_model_id(model, **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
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
        if stream:
            return await self._httpx_stream("POST", "/responses", payload=payload, headers=req_headers)
        return await self._httpx_json("POST", "/responses", payload=payload, headers=req_headers)

    async def decisions(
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
        modifiers = _ModelModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, compact=compact, online=online, cache=cache,
        )
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.decisions,
                model,
                input_text,
                questions,
                provider_routing=provider_routing,
                **modifiers,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
        effective_model = build_model_id(model or "wireseal/decision", **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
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
        return await self._httpx_json("POST", "/decisions", payload=payload, headers=req_headers)

    async def embeddings(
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
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.embeddings,
                model,
                input_data,
                dimensions=dimensions,
                provider_routing=provider_routing,
                **modifiers,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
        effective_model = build_model_id(model or "wireseal/embed", **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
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
        return await self._httpx_json("POST", "/embeddings", payload=payload, headers=req_headers)

    async def images_generate(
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
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.images_generate,
                prompt,
                model=model,
                size=size,
                n=n,
                provider_routing=provider_routing,
                **modifiers,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
        effective_model = build_model_id(model or "wireseal/image", **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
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
        return await self._httpx_json("POST", "/images/generations", payload=payload, headers=req_headers)

    async def audio_speech(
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
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.audio_speech,
                input_text,
                model=model,
                voice=voice,
                response_format=response_format,
                speed=speed,
                provider_routing=provider_routing,
                **modifiers,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
        effective_model = build_model_id(model or "wireseal/tts", **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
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
        full_headers = self._build_httpx_headers(
            headers=req_headers,
            accept="audio/*, application/octet-stream, */*",
            content_type="application/json",
        )
        response = await self._httpx_client.request(
            "POST",
            f"{self.base_url}/audio/speech",
            content=json.dumps(payload).encode("utf-8"),
            headers=full_headers,
            timeout=self.timeout,
        )
        if not 200 <= response.status_code < 300:
            raise _build_httpx_error(response)
        meta = parse_wireseal_headers(response.headers)
        return WiresealBinaryResponse(
            content=bytes(response.content),
            content_type=_normalize_headers_map(response.headers).get("content-type") or "audio/mpeg",
            meta=meta,
            status_code=int(response.status_code),
        )

    async def audio_transcriptions(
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
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.audio_transcriptions,
                file,
                model=model,
                filename=filename,
                content_type=content_type,
                language=language,
                prompt=prompt,
                response_format=response_format,
                temperature=temperature,
                provider_routing=provider_routing,
                **modifiers,
                session_id=session_id,
                extra_headers=extra_headers,
            )
        file_bytes, inferred_name = await asyncio.to_thread(
            _read_binary_file, file, filename or "audio.mp3"
        )
        effective_model = build_model_id(model or "wireseal/stt", **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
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
        return await self._httpx_json(
            "POST",
            "/audio/transcriptions",
            raw_body=body_bytes,
            content_type=multipart_ct,
            response_format=response_format,
            headers=req_headers,
        )

    async def rerank(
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
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.rerank,
                query,
                documents,
                model=model,
                top_n=top_n,
                provider_routing=provider_routing,
                **modifiers,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
        effective_model = build_model_id(model or "wireseal/rerank", **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {"model": effective_model, "query": query, "documents": documents, **kwargs}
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
        return await self._httpx_json("POST", "/rerank", payload=payload, headers=req_headers)

    async def ocr(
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
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.ocr,
                image_url,
                model=model,
                prompt=prompt,
                provider_routing=provider_routing,
                **modifiers,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
        effective_model = build_model_id(model or "wireseal/ocr", **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {"model": effective_model, "image_url": image_url, **kwargs}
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
        return await self._httpx_json("POST", "/ocr", payload=payload, headers=req_headers)

    async def generate_3d(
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
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.generate_3d,
                prompt,
                image=image,
                model=model,
                provider_routing=provider_routing,
                **modifiers,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
        effective_model = build_model_id(model or "wireseal/3d", **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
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
        response = await self._httpx_client.request(
            "POST",
            f"{self.base_url}/3d/generations",
            content=json.dumps(payload).encode("utf-8"),
            headers=self._build_httpx_headers(
                headers=req_headers, accept=_THREE_D_ACCEPT, content_type="application/json",
            ),
            timeout=self.timeout,
        )
        if not 200 <= response.status_code < 300:
            raise _build_httpx_error(response)
        return _decode_3d(response.content, response.headers, response.status_code)

    async def generate_video(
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
        modifiers = _MediaModifiers(
            zdr=zdr, fast=fast, fallback=fallback, never_stop=never_stop,
            redact=redact, cache=cache,
        )
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.generate_video,
                prompt,
                model=model,
                provider_routing=provider_routing,
                **modifiers,
                session_id=session_id,
                extra_headers=extra_headers,
                **kwargs,
            )
        effective_model = build_model_id(model or "nvidia/cosmos-3", **modifiers)
        effective_routing = self._sync._merge_provider_routing(provider_routing)
        payload: dict[str, Any] = {"model": effective_model, "prompt": prompt, **kwargs}
        if effective_routing:
            payload["provider"] = effective_routing
        req_headers = build_wireseal_headers(
            **modifiers,
            provider_routing=effective_routing,
            session_id=session_id or self.session_id,
            extra_headers=extra_headers,
        )
        return await self._httpx_json("POST", "/videos/generations", payload=payload, headers=req_headers)

    async def models(
        self,
        *,
        modality: str | None = None,
        tab: str | None = None,
        include_media: bool | None = None,
        include_offline: bool | None = None,
        connected_only: bool | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.models,
                modality=modality,
                tab=tab,
                include_media=include_media,
                include_offline=include_offline,
                connected_only=connected_only,
                extra_headers=extra_headers,
            )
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
        return await self._httpx_json("GET", f"/models?{qs}" if qs else "/models", headers=extra_headers)

    async def receipt(
        self,
        receipt_id: str,
        *,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        if self._httpx_client is None:
            return await asyncio.to_thread(self._sync.receipt, receipt_id, extra_headers=extra_headers)
        trimmed = receipt_id.strip()
        if not trimmed:
            raise ValueError("receipt_id must be a non-empty string")
        encoded = urllib.parse.quote(trimmed, safe="")
        return await self._httpx_json("GET", f"/receipts/{encoded}", headers=extra_headers)

    async def verify_receipt(
        self,
        receipt_or_id: str | Mapping[str, Any],
        *,
        jwks: Mapping[str, Any] | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> ReceiptVerificationResult:
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.verify_receipt,
                receipt_or_id,
                jwks=jwks,
                extra_headers=extra_headers,
            )
        receipt_obj: Mapping[str, Any] = (
            (await self.receipt(receipt_or_id, extra_headers=extra_headers)).data
            if isinstance(receipt_or_id, str)
            else receipt_or_id
        )
        if isinstance(receipt_or_id, str):
            mismatch = _receipt_id_mismatch(receipt_or_id, receipt_obj)
            if mismatch is not None:
                return mismatch
        if jwks is not None:
            jwks_obj = jwks
        else:
            try:
                jwks_obj = (await self._httpx_json("GET", "/jwks", headers=extra_headers)).data
            except WiresealError as err:
                if err.status_code == 404:
                    origin = _resolve_origin(self.base_url)
                    if origin:
                        jwks_obj = (
                            await self._httpx_json(
                                "GET",
                                "/.well-known/wireseal-jwks.json",
                                absolute_url=f"{origin}/.well-known/wireseal-jwks.json",
                                headers=extra_headers,
                            )
                        ).data
                    else:
                        raise
                else:
                    raise
        return verify_receipt_signature(receipt_obj, jwks_obj)

    async def status(self, *, extra_headers: Mapping[str, str] | None = None) -> WiresealResponse:
        if self._httpx_client is None:
            return await asyncio.to_thread(self._sync.status, extra_headers=extra_headers)
        return await self._httpx_json("GET", "/status", headers=extra_headers)

    async def observatory(self, *, extra_headers: Mapping[str, str] | None = None) -> WiresealResponse:
        if self._httpx_client is None:
            return await asyncio.to_thread(self._sync.observatory, extra_headers=extra_headers)
        return await self._httpx_json("GET", "/observatory", headers=extra_headers)

    async def incidents(
        self,
        *,
        limit: int | None = None,
        include_retired: bool | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.incidents,
                limit=limit,
                include_retired=include_retired,
                extra_headers=extra_headers,
            )
        params: dict[str, str] = {}
        if limit is not None:
            params["limit"] = str(limit)
        if include_retired is not None:
            params["include_retired"] = "true" if include_retired else "false"
        qs = urllib.parse.urlencode(params)
        return await self._httpx_json("GET", f"/incidents?{qs}" if qs else "/incidents", headers=extra_headers)

    async def account_telemetry(
        self,
        *,
        window: str | None = None,
        days: int | None = None,
        day: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.account_telemetry,
                window=window,
                days=days,
                day=day,
                extra_headers=extra_headers,
            )
        params: dict[str, str] = {}
        if window:
            params["window"] = window
        if days is not None:
            params["days"] = str(days)
        if day:
            params["day"] = day
        qs = urllib.parse.urlencode(params)
        return await self._httpx_json(
            "GET",
            f"/account/telemetry?{qs}" if qs else "/account/telemetry",
            headers=extra_headers,
        )

    async def clear_cooldowns(
        self,
        provider: str,
        *,
        key_label: str | None = None,
        extra_headers: Mapping[str, str] | None = None,
    ) -> WiresealResponse:
        if self._httpx_client is None:
            return await asyncio.to_thread(
                self._sync.clear_cooldowns,
                provider,
                key_label=key_label,
                extra_headers=extra_headers,
            )
        trimmed_provider = provider.strip()
        if not trimmed_provider:
            raise ValueError("provider must be a non-empty string")
        payload: dict[str, Any] = {"provider": trimmed_provider}
        if key_label and key_label.strip():
            payload["keyLabel"] = key_label.strip()
        return await self._httpx_json(
            "POST",
            "/account/cooldowns/clear",
            payload=payload,
            headers=extra_headers,
        )
