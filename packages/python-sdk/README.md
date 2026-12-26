# wireseal

Official zero-dependency sync and async Python SDK for the [Wireseal AI Gateway](https://wireseal.dev) across all 17 endpoints with PEP 561 type hints (`py.typed`) and offline Ed25519 receipt verification.

- **Zero mandatory runtime dependencies** — uses Python 3.10+ standard library by default.
- **Sync & Async clients** — `Wireseal` and `AsyncWireseal` (`async with AsyncWireseal(...)` using `httpx.AsyncClient` if installed, or `asyncio.to_thread` over stdlib otherwise).
- **All 17 gateway endpoints** — chat completions, Anthropic Messages, Responses API, decisions, embeddings, images, TTS, Whisper STT, rerank, OCR, 3D, video, models, receipts, status, observatory, incidents, and account telemetry/cooldowns.
- **Offline Ed25519 verification** — `client.verify_receipt(receipt_or_id)` verifies signed receipts against `/v1/jwks` when optional `cryptography` is installed (`pip install 'wireseal[crypto]'`).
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
from wireseal import Wireseal

client = Wireseal(api_key="wsl_live_YOUR_KEY")

res = client.chat_completions(
    model="wireseal/never-stop",
    messages=[{"role": "user", "content": "Explain Ed25519 receipts in one line."}],
    zdr=True,
    redact=True,
)
print(res.data["choices"][0]["message"]["content"])
print(res.meta.receipt_id, res.meta.served_provider)

verification = client.verify_receipt(res.meta.receipt_id)
print(verification.valid, verification.cryptography_installed)
```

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

## Routing, errors and timeouts

`build_model_id("m:free:cache", cache=False, zdr=True, never_stop=True)` produces `m:free:zdr:never-stop`. Omitting a modifier preserves an existing suffix. Passing `False` explicitly removes it, including `:zdr`. Use `client.models(include_offline=True, connected_only=False)` for the full catalog and inspect `live_available` on each route.

Both clients accept a positive finite `timeout` in seconds (default 60). It applies to transport operations, including requests through an injected HTTPX client. A streaming response can last longer than this timeout if data continues to arrive.

Catch `WiresealError` to read `status_code`, `code`, `retry_after` in seconds, receipt metadata in `meta`, and the routing context in `wireseal`. Each entry in `exhausted_providers` has a provider, reason, retry delay and cooldown expiry, with optional `status` and `kind`. Use `parse_wireseal_error_context` on a decoded HTTP or streaming error body to get the same context.

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
