# SPDX-License-Identifier: Apache-2.0
"""Official zero-dependency sync and async Python SDK for Wireseal AI Gateway."""

from .async_client import AsyncWireseal, AsyncWiresealStream
from .client import (
    DEFAULT_BASE_URL,
    WIRESEAL_HEADERS,
    ReceiptVerificationResult,
    Wireseal,
    WiresealBinaryResponse,
    WiresealError,
    WiresealErrorContext,
    WiresealExhaustedProviderInfo,
    WiresealExhaustedProviderKind,
    WiresealMediaJob,
    WiresealMeta,
    WiresealResponse,
    WiresealStream,
    build_model_id,
    build_wireseal_headers,
    canonicalize_receipt_payload,
    create_openai_client,
    parse_wireseal_error_context,
    parse_wireseal_headers,
    verify_receipt_signature,
)

__version__ = "2.5.1"

__all__ = [
    "__version__",
    "DEFAULT_BASE_URL",
    "WIRESEAL_HEADERS",
    "AsyncWireseal",
    "AsyncWiresealStream",
    "ReceiptVerificationResult",
    "Wireseal",
    "WiresealBinaryResponse",
    "WiresealError",
    "WiresealErrorContext",
    "WiresealExhaustedProviderInfo",
    "WiresealExhaustedProviderKind",
    "WiresealMediaJob",
    "WiresealMeta",
    "WiresealResponse",
    "WiresealStream",
    "build_model_id",
    "build_wireseal_headers",
    "canonicalize_receipt_payload",
    "create_openai_client",
    "parse_wireseal_error_context",
    "parse_wireseal_headers",
    "verify_receipt_signature",
]
