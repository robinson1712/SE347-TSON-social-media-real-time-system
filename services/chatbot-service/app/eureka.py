"""Service discovery.

Bước 1: Warm the unfixed services in the background.
Bước 2: Serve the last good address and refresh it ahead of expiry.
Bước 3: Cancel refresh before closing the HTTP client.
"""

import asyncio
import logging
import random
import socket
import time
from contextlib import suppress
from urllib.parse import urlsplit

import httpx
import py_eureka_client.eureka_client as eureka_client

from app.config import Settings

log = logging.getLogger(__name__)
_CACHE_SECONDS = 30.0
_REFRESH_SECONDS = 20.0


class ServiceDirectory:
    def __init__(self, settings: Settings, http: httpx.AsyncClient) -> None:
        self._uri = settings.eureka_uri.rstrip("/")
        self._enabled = settings.eureka_enabled
        self._http = http
        self._cache: dict[str, tuple[float, str]] = {}
        self._worker: asyncio.Task[None] | None = None

    def start(self, services: dict[str, str]) -> None:
        names = {name for name, fixed_url in services.items() if not fixed_url}
        if self._enabled and names:
            self._worker = asyncio.create_task(self._refresh_loop(names))

    async def stop(self) -> None:
        if self._worker is not None:
            self._worker.cancel()
            with suppress(asyncio.CancelledError):
                await self._worker

    async def _refresh_loop(self, names: set[str]) -> None:
        while True:
            await self._refresh(names)
            await asyncio.sleep(_REFRESH_SECONDS)

    async def _refresh(self, names: set[str]) -> None:
        await asyncio.gather(*(self._try_refresh(name) for name in names | self._cache.keys()))

    async def _try_refresh(self, name: str) -> None:
        try:
            await self._lookup(name)
        except Exception as error:
            log.warning("Eureka refresh failed: %s", type(error).__name__)

    async def resolve(self, name: str, fixed_url: str) -> str:
        if fixed_url:
            return fixed_url.rstrip("/")
        cached = self._cache.get(name)
        # A failed refresh must never put discovery on the request path again.
        if cached and (self._enabled or time.monotonic() - cached[0] < _CACHE_SECONDS):
            return cached[1]
        return await self._lookup(name)

    async def _lookup(self, name: str) -> str:
        response = await self._http.get(f"{self._uri}/apps/{name}", headers={"Accept": "application/json"})
        response.raise_for_status()
        instances = response.json()["application"]["instance"]
        if isinstance(instances, dict):
            instances = [instances]
        available = [entry for entry in instances if entry.get("status") == "UP"]
        if not available:
            raise LookupError("No active service instance")
        entry = random.choice(available)
        host = entry.get("hostName") or entry["ipAddr"]
        host = f"[{host}]" if ":" in host else host
        url = f"http://{host}:{entry['port']['$']}"
        self._cache[name] = (time.monotonic(), url)
        return url


def _own_host(settings: Settings) -> str:
    if settings.eureka_instance_host:
        return settings.eureka_instance_host
    host = urlsplit(settings.eureka_uri).hostname or "localhost"
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect((host, 80))  # Select the interface without sending traffic.
            return probe.getsockname()[0]
    except OSError:
        return "127.0.0.1"


async def register(settings: Settings) -> eureka_client.EurekaClient:
    host = await asyncio.to_thread(_own_host, settings)
    return await eureka_client.init_async(
        eureka_server=settings.eureka_uri,
        app_name="CHATBOT-SERVICE",
        instance_host=host,
        instance_ip=host,
        instance_port=settings.server_port,
        health_check_url=f"http://{host}:{settings.server_port}/actuator/health",
        status_page_url=f"http://{host}:{settings.server_port}/actuator/info",
        should_discover=False,
    )
