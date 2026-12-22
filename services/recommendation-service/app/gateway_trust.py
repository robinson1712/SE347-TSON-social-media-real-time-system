"""Gateway trust signature (PB-38): proof that X-User-Id was written by api-gateway, not by a direct caller.

Same scheme as the Java services (GatewayTrustSignature): HMAC-SHA256 over ``userId|roles|timestamp`` with a key
derived from the shared JWT secret, sent in X-Gateway-Auth / X-Gateway-Timestamp.
"""

import base64
import hashlib
import hmac
import time
from collections.abc import Callable

from pydantic import SecretStr

SIGNATURE_HEADER = "X-Gateway-Auth"
TIMESTAMP_HEADER = "X-Gateway-Timestamp"
MAX_SKEW_SECONDS = 300
_KEY_CONTEXT = "socialapp-gateway-trust:"


class GatewayTrust:
    def __init__(self, shared_secret: str, clock: Callable[[], float] = time.time) -> None:
        self._key = (_KEY_CONTEXT + shared_secret).encode()
        self._clock = clock

    def sign(self, user_id: str, roles: str, epoch_seconds: int) -> str:
        digest = hmac.new(self._key, f"{user_id}|{roles}|{epoch_seconds}".encode(), hashlib.sha256).digest()
        return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()

    def headers(self, user_id: str) -> dict[str, str]:
        """Identity headers for a service-to-service call made on behalf of ``user_id`` (no roles claimed)."""
        issued = int(self._clock())
        return {"X-User-Id": user_id, SIGNATURE_HEADER: self.sign(user_id, "", issued), TIMESTAMP_HEADER: str(issued)}

    def verify(self, user_id: str, roles: str | None, timestamp: str | None, signature: str | None) -> bool:
        if timestamp is None or signature is None:
            return False
        try:
            issued = int(timestamp.strip())
        except ValueError:
            return False
        if abs(self._clock() - issued) > MAX_SKEW_SECONDS:
            return False
        return hmac.compare_digest(self.sign(user_id, roles or "", issued), signature.strip())


def from_secret(secret: SecretStr) -> GatewayTrust | None:
    """None (check disabled, like the Java filter) when no JWT secret is configured."""
    value = secret.get_secret_value()
    return GatewayTrust(value) if value.strip() else None


def identity_headers(trust: GatewayTrust | None, user_id: str) -> dict[str, str]:
    return trust.headers(user_id) if trust else {"X-User-Id": user_id}
