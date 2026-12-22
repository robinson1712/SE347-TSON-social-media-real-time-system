import asyncio

import httpx
import pytest

from app.clients.http import ServiceReader
from app.errors import DataUnavailableError


async def _base() -> str:
    return "http://downstream"


def test_reader_timeout_maps_to_data_unavailable() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            await ServiceReader(http, _base).get("/api/places", "caller")

    with pytest.raises(DataUnavailableError):
        asyncio.run(run())


def test_reader_signs_the_caller_identity_for_gateway_trusted_services() -> None:
    from app.gateway_trust import GatewayTrust

    seen: dict[str, str] = {}

    def handle(request: httpx.Request) -> httpx.Response:
        seen.update(request.headers)
        return httpx.Response(200, json={"data": {}})

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            await ServiceReader(http, _base, GatewayTrust("secret", clock=lambda: 1_800_000_000)).get("/x", "u1")

    asyncio.run(run())
    assert seen["x-user-id"] == "u1" and seen["x-gateway-timestamp"] == "1800000000"
    # Signature computed by the Java GatewayTrustSignature scheme: HMAC-SHA256("u1||1800000000") under the derived key.
    import base64
    import hashlib
    import hmac

    expected = hmac.new(b"socialapp-gateway-trust:secret", b"u1||1800000000", hashlib.sha256).digest()
    assert seen["x-gateway-auth"] == base64.urlsafe_b64encode(expected).rstrip(b"=").decode()
