# SPDX-License-Identifier: Apache-2.0
"""Official zero-dependency Python SDK for Wireseal AI Gateway."""

from .client import (
    DEFAULT_BASE_URL,
    WIRESEAL_HEADERS,
    Wireseal,
    WiresealError,
    WiresealMeta,
    WiresealResponse,
    WiresealStream,
    build_model_id,
    build_wireseal_headers,
    create_openai_client,
    parse_wireseal_headers,
)

__version__ = "1.0.1"

__all__ = [
    "__version__",
    "DEFAULT_BASE_URL",
    "WIRESEAL_HEADERS",
    "Wireseal",
    "WiresealError",
    "WiresealMeta",
    "WiresealResponse",
    "WiresealStream",
    "build_model_id",
    "build_wireseal_headers",
    "create_openai_client",
    "parse_wireseal_headers",
]
