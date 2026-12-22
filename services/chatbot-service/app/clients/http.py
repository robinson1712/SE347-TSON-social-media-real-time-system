"""Clients · app HTTP transport · forward caller identity with downstream reads."""

from collections.abc import Awaitable, Callable
from typing import Any

import httpx

from app.errors import DataUnavailableError
from app.gateway_trust import GatewayTrust, identity_headers


class ServiceReader:
    def __init__(
        self, http: httpx.AsyncClient, base_url: Callable[[], Awaitable[str]], trust: GatewayTrust | None = None
    ) -> None:
        self._http = http
        self._base_url = base_url
        self._trust = trust

    async def get(self, path: str, caller: str, **params: Any) -> Any:
        try:
            response = await self._http.get(
                f"{await self._base_url()}{path}", params=params, headers=identity_headers(self._trust, caller)
            )
            if response.status_code == 404:
                return None
            response.raise_for_status()
            return response.json()["data"]
        except (httpx.HTTPError, LookupError, TypeError, ValueError):
            raise DataUnavailableError() from None
