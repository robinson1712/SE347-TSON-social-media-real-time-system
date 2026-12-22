"""PB-38: X-User-Id is trusted only with the api-gateway signature, and outgoing calls carry that signature."""

import httpx
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.client.recommendation_inputs import PostRecommendationClient
from app.errors import install_error_handlers
from app.gateway_trust import GatewayTrust, from_secret
from app.identity import current_user_id

NOW = 1_800_000_000
TRUST = GatewayTrust("shared-secret", clock=lambda: NOW)


def _client(trust: GatewayTrust | None) -> TestClient:
    app = FastAPI()
    install_error_handlers(app)
    app.state.gateway_trust = trust

    @app.get("/me")
    def me(user_id: str = Depends(current_user_id)) -> dict[str, str]:
        return {"id": user_id}

    return TestClient(app)


def test_signed_identity_is_accepted_and_forged_or_stale_is_rejected():
    client = _client(TRUST)
    signed = TRUST.headers("u1")

    assert client.get("/me", headers=signed).json() == {"id": "u1"}
    assert client.get("/me", headers={"X-User-Id": "u1"}).status_code == 401
    assert client.get("/me", headers={**signed, "X-User-Id": "someone-else"}).status_code == 401
    stale = GatewayTrust("shared-secret", clock=lambda: NOW - 301).headers("u1")
    assert client.get("/me", headers=stale).status_code == 401


def test_without_a_secret_the_header_is_trusted_as_before():
    assert from_secret(SecretStr("")) is None
    assert _client(None).get("/me", headers={"X-User-Id": "u1"}).json() == {"id": "u1"}


def test_post_service_reads_are_signed_for_the_caller():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen.update(request.headers)
        return httpx.Response(200, json={"data": {"primaryCategoryId": "cafe"}})

    http = httpx.Client(transport=httpx.MockTransport(handler))
    PostRecommendationClient(http, lambda: "http://post", TRUST).place_category("p1", "u1")

    assert TRUST.verify("u1", None, seen["x-gateway-timestamp"], seen["x-gateway-auth"])
    assert seen["x-user-id"] == "u1"
