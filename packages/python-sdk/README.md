# wireseal

Official zero-dependency sync and async Python SDK for the [Wireseal AI Gateway](https://wireseal.dev) across all 17 endpoints with PEP 561 type hints (`py.typed`) and offline Ed25519 receipt verification.

- **Zero mandatory runtime dependencies** — uses Python 3.10+ standard library by default.
- **Sync & Async clients** — `Wireseal` and `AsyncWireseal` (`async with AsyncWireseal(...)` using `httpx.AsyncClient` if installed, or `asyncio.to_thread` over stdlib otherwise).
- **All 17 gateway endpoints** — chat completions, Anthropic Messages, Responses API, decisions, embeddings, images, TTS, Whisper STT, rerank, OCR, 3D, video, models, receipts, status, observatory, incidents, and account telemetry/cooldowns.
- **Local Ed25519 verification** requires the optional `cryptography` dependency (`pip install 'wireseal[crypto]'`). Verifying by ID fetches the receipt and public keys.
- **Apache-2.0 licensed**.

## Install

```bash
pip install wireseal
# Optional extras:
pip install 'wireseal[async]'   # native httpx.AsyncClient transport
pip install 'wireseal[crypto]'  # offline Ed25519 receipt verification
pip install 'wireseal[openai]'  # create_openai_client() helper
```

## Sync Quickstart

```python
import os
from wireseal import Wireseal, WiresealError

client = Wireseal(api_key=os.environ["WIRESEAL_API_KEY"])

res = client.chat_completions(
    model="wireseal/never-stop",
    messages=[{"role": "user", "content": "Explain Ed25519 receipts in one line."}],
    zdr=True,
    redact=True,
    extra_headers={"X-Wireseal-Persist-Receipt": "true"},
)
print(res.data["choices"][0]["message"]["content"])
print(res.meta.receipt_id, res.meta.served_provider)

if res.meta.receipt_id:
    try:
        verification = client.verify_receipt(res.meta.receipt_id)
        print(verification.valid, verification.matched_kid, verification.reason)
    except WiresealError as error:
        if error.status_code != 404:
            raise
        print("Receipt unavailable. Retry this ID later.", res.meta.receipt_id)
```

By default the gateway stores a 1% sample of ordinary receipts. The persistence header requests storage for this call. A 404 can mean the write is pending, failed or the receipt expired. Retry the lookup with bounded backoff using the same ID.

## Verify saved material without a lookup

Keep the full signed JSON from `verification.receipt`, `client.receipt(receipt_id).data` or a receipt export, along with a trusted JWKS. The headers give you the ID and signature for comparison. Headers and the SSE summary alone omit signed fields.

```python
from wireseal import verify_receipt_signature

def verify_saved(meta, receipt, jwks):
    if meta.receipt_id != receipt["receiptId"] or meta.signature != receipt["signature"]:
        raise ValueError("Receipt does not match the response headers")
    return verify_receipt_signature(receipt, jwks)
```

`client.verify_receipt(receipt, jwks=jwks)` also verifies the signature offline when passed a complete receipt dictionary. Merkle inclusion is a separate check.

`res.meta.compat_fallback` contains the trimmed `X-Wireseal-Compat-Fallback` header, such as `json_schema, tool_arguments`. It is `None` when the header is absent or blank. Sync and async responses, streams and `WiresealError` expose the same field on `meta`.

## Async Quickstart

```python
import asyncio
from wireseal import AsyncWireseal

async def main() -> None:
    async with AsyncWireseal(api_key="wsl_live_YOUR_KEY") as client:
        res = await client.messages(
            model="wireseal/never-stop",
            max_tokens=256,
            messages=[{"role": "user", "content": "Hello from AsyncWireseal!"}],
        )
        print(res.data["content"])

asyncio.run(main())
```

## Media generation

Both clients return `WiresealBinaryResponse` for GLB and octet-stream output from `generate_3d`. Read the bytes from `res.content` and the MIME type from `res.content_type`. JSON results use `WiresealResponse.data`. For image, video and 3D jobs, `res.status_code == 202` means pending. Read the body from `res.data` and the polling hints from `res.job` (`request_id`, `location`, raw `retry_after`). The SDK never polls automatically.

## Routing, errors and timeouts

Use `provider_routing={"only": ["groq"]}` to restrict routing. Omit `only` to leave it unrestricted. An explicitly empty list raises `ValueError` before dispatch. A separate `X-Wireseal-Provider-Only` header and a JSON allowlist must both permit a route. Set `allow_fallbacks` to `False` to try one route, including with `:never-stop`.

`build_model_id("m:free:cache", cache=False, zdr=True, never_stop=True)` produces `m:free:zdr:never-stop`. Omitting a modifier preserves an existing suffix. Passing `False` explicitly removes it, including `:zdr`. Use `client.models(include_offline=True, connected_only=False)` for the full catalog and inspect `live_available` on each route.

Both clients accept a positive finite `timeout` in seconds (default 60). It applies to transport operations, including requests through an injected HTTPX client. A streaming response can last longer than this timeout if data continues to arrive.

Catch `WiresealError` to read `status_code`, `code`, `retry_after` in seconds, receipt metadata in `meta`, and the routing context in `wireseal`. Each entry in `exhausted_providers` has a provider, reason, retry delay and cooldown expiry, with optional `status` and `kind`. Use `parse_wireseal_error_context` on a decoded HTTP or streaming error body to get the same context.

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
