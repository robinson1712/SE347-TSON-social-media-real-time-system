import asyncio
from types import SimpleNamespace

import httpx

from app import eureka
from app.config import Settings
from app.eureka import ServiceDirectory


def test_service_directory_prefers_hostname_and_falls_back_to_ip() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/apps/POST-SERVICE"):
            return httpx.Response(
                200,
                json={
                    "application": {
                        "instance": [
                            {"status": "UP", "hostName": "127.0.0.1", "ipAddr": "10.0.0.4", "port": {"$": 8084}},
                        ]
                    }
                },
            )
        if request.url.path.endswith("/apps/USER-SERVICE"):
            return httpx.Response(
                200,
                json={
                    "application": {
                        "instance": [
                            {"status": "UP", "ipAddr": "10.0.0.5", "port": {"$": 8082}},
                        ]
                    }
                },
            )
        return httpx.Response(404)

    async def run() -> tuple[str, str]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            directory = ServiceDirectory(Settings(eureka_uri="http://eureka:8761/eureka/"), http)
            post_url = await directory.resolve("POST-SERVICE", "")
            user_url = await directory.resolve("USER-SERVICE", "")
            return post_url, user_url

    post_url, user_url = asyncio.run(run())
    assert post_url == "http://127.0.0.1:8084"
    assert user_url == "http://10.0.0.5:8082"


def test_expiry_does_not_wait_for_slow_eureka_and_failed_refresh_retries(monkeypatch, caplog) -> None:
    clock = SimpleNamespace(now=0.0)
    monkeypatch.setattr(eureka, "time", SimpleNamespace(monotonic=lambda: clock.now))

    async def run() -> None:
        started, release = asyncio.Event(), asyncio.Event()
        calls = 0

        async def handler(_: httpx.Request) -> httpx.Response:
            nonlocal calls
            calls += 1
            if calls == 2:
                started.set()
                await release.wait()
                raise httpx.ConnectTimeout("private response details")
            return httpx.Response(
                200, json={"application": {"instance": {"status": "UP", "hostName": "post", "port": {"$": calls}}}}
            )

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            directory = ServiceDirectory(Settings(eureka_enabled=True), http)
            assert await directory.resolve("POST-SERVICE", "") == "http://post:1"
            clock.now = 20
            refresh = asyncio.create_task(directory._refresh({"POST-SERVICE"}))
            try:
                await asyncio.wait_for(started.wait(), 0.15)
                clock.now = 31
                assert await asyncio.wait_for(directory.resolve("POST-SERVICE", ""), 0.15) == "http://post:1"
                assert calls == 2
            finally:
                release.set()
                await refresh
            assert await directory.resolve("POST-SERVICE", "") == "http://post:1"
            clock.now = 40
            await directory._refresh({"POST-SERVICE"})
            assert await directory.resolve("POST-SERVICE", "") == "http://post:3"
            assert calls == 3

    asyncio.run(run())
    assert "ConnectTimeout" in caplog.text and "private response details" not in caplog.text


def test_warmup_bypasses_fixed_urls_and_stops_before_client_closes() -> None:
    async def run() -> None:
        seen = []
        handling, cancelled = asyncio.Event(), asyncio.Event()

        async def handler(request: httpx.Request) -> httpx.Response:
            seen.append(request.url.path)
            handling.set()
            try:
                await asyncio.Future()
            finally:
                cancelled.set()

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            directory = ServiceDirectory(Settings(eureka_enabled=True), http)
            directory.start({"POST-SERVICE": "http://fixed/", "USER-SERVICE": ""})
            try:
                await asyncio.wait_for(handling.wait(), 0.15)
                assert await directory.resolve("POST-SERVICE", "http://fixed/") == "http://fixed"
            finally:
                await directory.stop()
            assert cancelled.is_set()
            assert seen == ["/eureka/apps/USER-SERVICE"]

    asyncio.run(run())
