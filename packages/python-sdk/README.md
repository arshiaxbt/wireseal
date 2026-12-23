# wireseal (Python SDK)

Official zero-dependency Python 3.10+ SDK for the [Wireseal AI Gateway](https://wireseal.dev).

- **Zero mandatory dependencies** — pure Python stdlib (`urllib.request`, `json`, `dataclasses`).
- **All 8 composable routing & privacy modifiers** (`:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache`).
- **Granular provider routing** (`order`, `ignore`, `only`, `sort`, `allow_fallbacks`).
- **Sync & SSE streaming** chat completions with automatic `: wireseal-receipt` signature trailer capture.
- **Optional `create_openai_client()`** helper for drop-in `openai.OpenAI` compatibility.
- **Apache-2.0 licensed**.

## Install

```bash
pip install wireseal
# Optional OpenAI SDK integration:
pip install "wireseal[openai]"
```

## Quickstart

```python
import os
from wireseal import Wireseal, build_model_id

client = Wireseal(
    api_key=os.environ["WIRESEAL_API_KEY"],
    session_id="py_demo_01",
)

res = client.chat_completions(
    model=build_model_id("openai/gpt-6.2-sol", zdr=True, redact=True),
    messages=[{"role": "user", "content": "Explain Ed25519 receipts in one line."}],
    provider_routing={"order": ["groq", "openrouter"], "sort": "latency", "allow_fallbacks": True},
    cache=True,
)

print(res.data["choices"][0]["message"]["content"])
print(res.meta.receipt_id, res.meta.served_provider, res.meta.signature)
```

## Streaming with Final Receipt Metadata

```python
with client.chat_completions(
    model="wireseal/auto",
    messages=[{"role": "user", "content": "Stream a short haiku."}],
    never_stop=True,
    stream=True,
) as stream:
    for chunk in stream:
        delta = chunk.get("choices", [{}])[0].get("delta", {})
        if delta.get("content"):
            print(delta["content"], end="", flush=True)

print("\nReceipt:", stream.meta.receipt_id, stream.meta.signature)
```

## Decisions & Models

```python
decision = client.decisions(
    model="wireseal/decision",
    input_text="Order #8821 matches verified invoice.",
    questions={"approve": {"type": "boolean", "description": "Approve payout?"}},
)
print(decision.data, decision.meta.structured_output)

catalog = client.models()
print(len(catalog.data["data"]), "models available")
```

## Optional OpenAI Client Helper

```python
from wireseal import create_openai_client

openai_client = create_openai_client(
    api_key=os.environ["WIRESEAL_API_KEY"],
    redact=True,
    compact=True,
    cache=True,
    never_stop=True,
    session_id="agent_42",
    provider_routing={"sort": "latency", "allow_fallbacks": True},
)
```

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
