"""
title: Wireseal Free Verified AI Gateway
author: Wireseal (https://wireseal.dev)
author_url: https://github.com/arshiaxbt/wireseal
funding_url: https://github.com/arshiaxbt/wireseal
version: 1.0.0
license: Apache-2.0
description: Route Open WebUI through Wireseal (https://api.wireseal.dev/v1) with Never-Stop 402/429 failover, fail-closed :zdr, RAM-only :redact secret scrubbing, and Ed25519 receipt verification links.
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Generator, Iterator, Union

from pydantic import BaseModel, Field

RECEIPT_ID_RE = re.compile(r"^rcpt_[A-Za-z0-9_-]{16,64}$")
SAFE_PROVIDER_RE = re.compile(r"[^A-Za-z0-9._:/-]")


class Pipe:
    class Valves(BaseModel):
        WIRESEAL_API_KEY: str = Field(
            default="",
            description="Your personal Wireseal API key (wsl_live_...) from https://wireseal.dev/keys",
        )
        WIRESEAL_BASE_URL: str = Field(
            default="https://api.wireseal.dev/v1",
            description="Wireseal OpenAI-compatible base URL.",
        )
        MODIFIER_SUFFIX: str = Field(
            default=":never-stop:redact",
            description="Composable Wireseal modifiers appended to model IDs (e.g. :never-stop:redact, :zdr, :fast, :online, :cache).",
        )
        SHOW_RECEIPT_FOOTER: bool = Field(
            default=False,
            description="Append a receipt verification link (/verify/<id>) at the end of non-streaming replies.",
        )
        VERIFY_RECEIPT_PROOF: bool = Field(
            default=False,
            description="When SHOW_RECEIPT_FOOTER is enabled and the 'wireseal' Python SDK (with 'cryptography') is installed, verify the persisted Ed25519 receipt locally before labeling it 'Verified'.",
        )
        TIMEOUT_SECONDS: int = Field(
            default=90,
            description="HTTP timeout in seconds for upstream inference requests.",
        )

    def __init__(self) -> None:
        self.valves = self.Valves()

    def _base_url(self) -> str:
        return self.valves.WIRESEAL_BASE_URL.rstrip("/")

    def _verify_persisted_receipt(self, receipt_id: str, api_key: str) -> bool:
        """Return True strictly when a cryptographic Ed25519 receipt check succeeds."""
        if not self.valves.VERIFY_RECEIPT_PROOF:
            return False
        try:
            from wireseal import Wireseal  # type: ignore[import-not-found]

            client = Wireseal(api_key=api_key, base_url=self._base_url())
            result = client.verify_receipt(receipt_id)
            return bool(getattr(result, "valid", False) is True)
        except Exception:
            return False

    def _format_receipt_footer(
        self,
        receipt_id: str,
        served_provider: str | None,
        api_key: str,
    ) -> str:
        clean_id = receipt_id.strip()
        if not RECEIPT_ID_RE.match(clean_id):
            return ""
        quoted_id = urllib.parse.quote(clean_id, safe="")
        verify_url = f"https://wireseal.dev/verify/{quoted_id}"
        clean_provider = (
            SAFE_PROVIDER_RE.sub("", served_provider.strip()) if served_provider else ""
        )
        prov = f" via `{clean_provider}`" if clean_provider else ""
        label = (
            "Verified"
            if self._verify_persisted_receipt(clean_id, api_key)
            else "Receipt available · Verify"
        )
        return f"\n\n---\n_[{label}]({verify_url}) (`{clean_id}`{prov})_"

    def pipes(self) -> list[dict[str, str]]:
        """Discover live verified $0 models directly from Wireseal /v1/models."""
        defaults = [
            {"id": "wireseal/never-stop", "name": "Wireseal Never-Stop (Auto Failover)"},
            {"id": "wireseal/auto", "name": "Wireseal Auto (Prompt-Aware)"},
            {"id": "wireseal/auto-code", "name": "Wireseal Auto-Code"},
            {"id": "wireseal/flagship", "name": "Wireseal Flagship"},
            {"id": "wireseal/fast", "name": "Wireseal Fast (Lowest TTFT)"},
        ]
        try:
            req = urllib.request.Request(
                f"{self._base_url()}/models",
                headers={"Accept": "application/json", "User-Agent": "openwebui-wireseal-pipe/1.0"},
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            rows = data.get("data", []) if isinstance(data, dict) else []
            discovered = [
                {"id": str(item["id"]), "name": f"Wireseal / {item['id']}"}
                for item in rows
                if isinstance(item, dict) and isinstance(item.get("id"), str)
            ]
            return defaults + discovered[:40]
        except Exception:
            return defaults

    def _apply_modifiers(self, model_id: str) -> str:
        clean = model_id.split(".", 1)[-1] if model_id.startswith("wireseal.") else model_id
        suffix = self.valves.MODIFIER_SUFFIX.strip()
        if not suffix:
            return clean
        for mod in [m for m in suffix.split(":") if m]:
            token = f":{mod}"
            if token not in clean:
                clean = f"{clean}{token}"
        return clean

    def pipe(self, body: dict[str, Any]) -> Union[str, Generator[str, None, None], Iterator[str]]:
        api_key = self.valves.WIRESEAL_API_KEY.strip()
        if not api_key:
            return "Error: Set WIRESEAL_API_KEY in Pipe Valves (get a free key at https://wireseal.dev/keys)."

        payload = dict(body)
        payload["model"] = self._apply_modifiers(str(payload.get("model", "wireseal/never-stop")))
        is_stream = bool(payload.get("stream", False))

        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream" if is_stream else "application/json",
            "User-Agent": "openwebui-wireseal-pipe/1.0",
        }
        if self.valves.SHOW_RECEIPT_FOOTER:
            headers["X-Wireseal-Persist-Receipt"] = "true"

        req = urllib.request.Request(
            f"{self._base_url()}/chat/completions",
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )

        if is_stream:
            return self._stream_response(req)

        try:
            with urllib.request.urlopen(req, timeout=self.valves.TIMEOUT_SECONDS) as resp:
                raw = resp.read().decode("utf-8")
                receipt_id = resp.headers.get("X-Wireseal-Receipt-Id")
                served_provider = resp.headers.get("X-Wireseal-Upstream-Provider")
            data = json.loads(raw)
            content = (
                data.get("choices", [{}])[0]
                .get("message", {})
                .get("content", "")
            )
            if self.valves.SHOW_RECEIPT_FOOTER and receipt_id:
                content = f"{content}{self._format_receipt_footer(receipt_id, served_provider, api_key)}"
            return str(content)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:400]
            return f"Wireseal HTTP {exc.code}: {detail}"
        except Exception as exc:
            return f"Wireseal request error: {exc}"

    def _stream_response(self, req: urllib.request.Request) -> Generator[str, None, None]:
        try:
            with urllib.request.urlopen(req, timeout=self.valves.TIMEOUT_SECONDS) as resp:
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line or line.startswith(":"):
                        continue
                    if not line.startswith("data:"):
                        continue
                    chunk_str = line[5:].strip()
                    if chunk_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(chunk_str)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(chunk, dict) and chunk.get("error"):
                        err_msg = chunk["error"].get("message", "Upstream stream error")
                        yield f"\n[Wireseal Error: {err_msg}]"
                        break
                    delta = chunk.get("choices", [{}])[0].get("delta", {})
                    text = delta.get("content")
                    if isinstance(text, str) and text:
                        yield text
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:400]
            yield f"Wireseal HTTP {exc.code}: {detail}"
        except Exception as exc:
            yield f"Wireseal stream error: {exc}"
