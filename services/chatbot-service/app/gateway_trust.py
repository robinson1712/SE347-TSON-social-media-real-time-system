"""Shared · gateway trust signature (PB-38) · sign X-User-Id on calls to post-service and user-service.

Same scheme as the Java services (GatewayTrustSignature): HMAC-SHA256 over ``userId|roles|timestamp`` with a key
derived from the shared JWT secret, sent in X-Gateway-Auth / X-Gateway-Timestamp. Without JWT_SECRET only X-User-Id is
sent, which services started with require-gateway-auth=false still accept.
"""

import base64
import hashlib
import hmac
import time
from collections.abc import Callable


class GatewayTrust:
    def __init__(self, shared_secret: str, clock: Callable[[], float] = time.time) -> None:
        self._key = ("socialapp-gateway-trust:" + shared_secret).encode()
        self._clock = clock

    def headers(self, user_id: str) -> dict[str, str]:
        issued = int(self._clock())
        digest = hmac.new(self._key, f"{user_id}||{issued}".encode(), hashlib.sha256).digest()
        signature = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
        return {"X-User-Id": user_id, "X-Gateway-Auth": signature, "X-Gateway-Timestamp": str(issued)}


def identity_headers(trust: GatewayTrust | None, user_id: str) -> dict[str, str]:
    return trust.headers(user_id) if trust else {"X-User-Id": user_id}
