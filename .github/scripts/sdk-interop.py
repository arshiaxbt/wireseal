# SPDX-License-Identifier: AGPL-3.0-only
"""Run by sdk-interop.test.mjs against its isolated loopback server."""
import asyncio
import json
import os

from wireseal import AsyncWireseal, Wireseal

config = dict(
    base_url=os.environ["TEST_BASE_URL"],
    api_key=os.environ["TEST_API_KEY"],
    timeout=5,
    default_headers={"X-Wireseal-Persist-Receipt": "true"},
)
model = os.environ["TEST_MODEL"]
messages = [{"role": "user", "content": "hello"}]
cases = [("chat_completions", messages), ("messages", messages), ("responses", "hello")]


def check(result, output):
    assert "世界" in json.dumps(output, ensure_ascii=False)
    assert result.meta.receipt_persistence == "confirmed"
    assert result.meta.receipt_id
    return result.meta.receipt_id


def sync_calls():
    client = Wireseal(**config)
    for name, value in cases:
        for stream in (False, True):
            result = getattr(client, name)(model, value, stream=stream)
            receipt_id = check(result, list(result) if stream else result.data)
            assert client.verify_receipt(receipt_id).valid, (name, stream)


async def async_calls():
    async with AsyncWireseal(**config) as client:
        for name, value in cases:
            for stream in (False, True):
                result = await getattr(client, name)(model, value, stream=stream)
                receipt_id = check(result, [event async for event in result] if stream else result.data)
                assert (await client.verify_receipt(receipt_id)).valid, (name, stream)


if __name__ == "__main__":
    sync_calls()
    asyncio.run(async_calls())
