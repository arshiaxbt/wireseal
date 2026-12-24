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

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
