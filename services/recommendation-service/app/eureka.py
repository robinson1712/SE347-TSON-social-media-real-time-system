"""Service discovery.

Bước 1: Warm the unfixed services in a thread alongside the synchronous clients.
Bước 2: Serve the last good address and refresh it ahead of expiry.
Bước 3: Signal and join the worker before closing its HTTP client.
"""

import logging
import random
import socket
import time
from threading import Event, Thread
from urllib.parse import urlsplit

import httpx
import py_eureka_client.eureka_client as eureka_client

from app.config import Settings

log = logging.getLogger(__name__)

_CACHE_SECONDS = 30.0
_REFRESH_SECONDS = 10.0


class ServiceDirectory:
    """Looks up an UP instance of a service in Eureka."""

    def __init__(self, settings: Settings, http: httpx.Client) -> None:
        self._eureka_uri = settings.eureka_uri.rstrip("/")
        self._fixed_post_service = settings.post_service_url.rstrip("/")
        self._enabled = settings.eureka_enabled
        self._http = http
        self._cache: dict[str, tuple[float, str]] = {}
        self._stop = Event()
        self._worker: Thread | None = None

    def start(self, *, needs_user_service: bool) -> None:
        names = {"USER-SERVICE"} if needs_user_service else set()
        if not self._fixed_post_service:
            names.add("POST-SERVICE")
        if self._enabled and names:
            self._worker = Thread(target=self._refresh_loop, args=(names,), name="eureka-refresh")
            self._worker.start()

    def stop(self) -> None:
        self._stop.set()
        if self._worker is not None:
            self._worker.join()

    def _refresh_loop(self, names: set[str]) -> None:
        while not self._stop.is_set():
            self._refresh(names)
            self._stop.wait(_REFRESH_SECONDS)

    def _refresh(self, names: set[str]) -> None:
        for name in names | self._cache.copy().keys():
            if self._stop.is_set():
                return
            try:
                # Bound refresh separately from the read timeout for large post-service responses.
                self._lookup(name, timeout=3)
            except Exception as error:
                log.warning("Eureka refresh failed: %s", type(error).__name__)

    def post_service_url(self) -> str:
        return self._fixed_post_service or self.resolve("POST-SERVICE")

    def resolve(self, app_name: str) -> str:
        cached = self._cache.get(app_name)
        # A failed refresh must never put discovery on the request path again.
        if cached is not None and (self._enabled or time.monotonic() - cached[0] < _CACHE_SECONDS):
            return cached[1]
        return self._lookup(app_name)

    def _lookup(self, app_name: str, *, timeout: float | None = None) -> str:
        response = self._http.get(
            f"{self._eureka_uri}/apps/{app_name}",
            headers={"Accept": "application/json"},
            timeout=self._http.timeout if timeout is None else timeout,
        )
        response.raise_for_status()
        instances = response.json()["application"]["instance"]
        if isinstance(instances, dict):
            instances = [instances]
        up = [instance for instance in instances if instance.get("status") == "UP"]
        if not up:
            raise LookupError(f"no UP instance of {app_name}")
        chosen = random.choice(up)
        host = chosen.get("hostName") or chosen["ipAddr"]
        host = f"[{host}]" if ":" in host else host
        url = f"http://{host}:{chosen['port']['$']}"
        self._cache[app_name] = (time.monotonic(), url)
        return url


def _own_host(settings: Settings) -> str:
    """The address other services (the gateway) use to reach this one."""
    if settings.eureka_instance_host:
        return settings.eureka_instance_host
    eureka_host = urlsplit(settings.eureka_uri).hostname or "localhost"
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect((eureka_host, 80))  # UDP connect sends nothing; it only selects the outgoing interface
            return probe.getsockname()[0]
    except OSError:
        return "127.0.0.1"


async def register(settings: Settings) -> eureka_client.EurekaClient:
    host = _own_host(settings)
    client = await eureka_client.init_async(
        eureka_server=settings.eureka_uri,
        app_name="recommendation-service",
        instance_host=host,
        instance_ip=host,
        instance_port=settings.server_port,
        health_check_url=f"http://{host}:{settings.server_port}/actuator/health",
        status_page_url=f"http://{host}:{settings.server_port}/actuator/info",
        should_discover=False,
    )
    log.info("Registered in Eureka as recommendation-service on port %s", settings.server_port)
    return client
