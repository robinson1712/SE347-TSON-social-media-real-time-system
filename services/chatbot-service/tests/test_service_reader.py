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
