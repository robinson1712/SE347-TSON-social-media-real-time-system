from concurrent.futures import ThreadPoolExecutor
from threading import Event
from types import SimpleNamespace

import httpx

from app import eureka
from app.config import Settings
from app.eureka import ServiceDirectory


def test_expiry_does_not_wait_for_slow_eureka_and_failed_refresh_retries(monkeypatch, caplog) -> None:
    clock = SimpleNamespace(now=0.0)
    monkeypatch.setattr(eureka, "time", SimpleNamespace(monotonic=lambda: clock.now))
    started, release = Event(), Event()
    calls = 0

    def handler(_: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 2:
            started.set()
            release.wait(0.15)
            raise httpx.ConnectTimeout("private response details")
        return httpx.Response(
            200, json={"application": {"instance": {"status": "UP", "hostName": "post", "port": {"$": calls}}}}
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as http, ThreadPoolExecutor(max_workers=2) as pool:
        directory = ServiceDirectory(Settings(eureka_enabled=True, post_service_url=""), http)
        assert directory.post_service_url() == "http://post:1"
        clock.now = 20
        refresh = pool.submit(directory._refresh, {"POST-SERVICE"})
        try:
            assert started.wait(0.15)
            clock.now = 31
            assert pool.submit(directory.post_service_url).result(timeout=0.15) == "http://post:1"
            assert calls == 2
        finally:
            release.set()
        refresh.result(timeout=0.15)
        assert directory.post_service_url() == "http://post:1"
        clock.now = 40
        directory._refresh({"POST-SERVICE"})
        assert directory.post_service_url() == "http://post:3"
        assert calls == 3
    assert "ConnectTimeout" in caplog.text and "private response details" not in caplog.text


def test_warmup_bypasses_fixed_urls_and_joins_on_shutdown() -> None:
    seen = []
    handling, release = Event(), Event()

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        handling.set()
        release.wait(0.15)
        return httpx.Response(503)

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        directory = ServiceDirectory(Settings(eureka_enabled=True, post_service_url="http://fixed/"), http)
        directory.start(needs_user_service=True)
        try:
            assert handling.wait(0.15)
            assert directory.post_service_url() == "http://fixed"
        finally:
            release.set()
            directory.stop()
        assert directory._worker is not None and not directory._worker.is_alive()
        assert seen == ["/eureka/apps/USER-SERVICE"]
