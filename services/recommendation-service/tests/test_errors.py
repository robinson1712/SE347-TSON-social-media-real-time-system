"""HTTP error envelope and server-side logging guarantees."""

import logging

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.errors import install_error_handlers


def test_unexpected_exception_returns_generic_500_without_class_name_and_logs_server_side(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app = FastAPI()
    install_error_handlers(app)

    @app.get("/boom")
    def boom() -> None:
        raise RuntimeError("sensitive review text should never leak")

    with (
        caplog.at_level(logging.ERROR, logger="app.errors"),
        TestClient(app, raise_server_exceptions=False) as client,
    ):
        response = client.get("/boom?lat=10.77&lng=106.70")

    assert response.status_code == 500
    body = response.json()
    assert body["success"] is False
    assert body["message"] == "Internal server error"
    assert "RuntimeError" not in response.text
    assert "sensitive review text" not in response.text
    assert any(
        record.levelno == logging.ERROR
        and "RuntimeError" in record.getMessage()
        and "/boom" in record.getMessage()
        and "sensitive review text" not in record.getMessage()
        and "10.77" not in record.getMessage()
        for record in caplog.records
    )
