// SPDX-License-Identifier: AGPL-3.0-only

// Keep the copyable examples aligned with both SDKs. A 202 can have an
// empty body, and the SDK leaves the polling location to the caller.
export const TS_IMAGE_OUTPUT = `if ("job" in res) {
  console.log("Pending image job:", res.job.requestId);
} else {
  console.log(res.data.data[0]?.url ?? res.data.data[0]?.b64_json?.slice(0, 48), res.meta.receiptId);
}`;

export const PY_IMAGE_OUTPUT = `if res.job:
    print("Pending image job:", res.job.request_id)
else:
    item = res.data["data"][0]
    print(item.get("url") or item.get("b64_json", "")[:48], res.meta.receipt_id)`;

export const TS_3D_OUTPUT = `if ("job" in res) {
  console.log("Pending 3D job:", res.job.requestId);
} else if (res.data instanceof Uint8Array) {
  console.log(res.data.byteLength, res.meta.receiptId);
} else {
  console.log(res.data, res.meta.receiptId);
}`;

export const PY_3D_OUTPUT = `if isinstance(res, WiresealBinaryResponse):
    print(len(res.content), res.meta.receipt_id)
elif res.job:
    print("Pending 3D job:", res.job.request_id)
else:
    print(res.data, res.meta.receipt_id)`;

export const TS_VIDEO_OUTPUT = `if ("job" in res) {
  console.log("Pending video job:", res.job.requestId);
} else {
  console.log(res.data, res.meta.receiptId);
}`;

export const PY_VIDEO_OUTPUT = `if res.job:
    print("Pending video job:", res.job.request_id)
else:
    print(res.data, res.meta.receipt_id)`;
