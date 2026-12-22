"""API errors and the response envelope shared with the Java services ({success, message, data, timestamp})."""

import logging
from datetime import UTC, datetime
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger(__name__)


class ApiError(Exception):
    def __init__(self, status: int, message: str, *, headers: dict[str, str] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.headers = headers


class UnauthorizedError(ApiError):
    def __init__(self, message: str = "Authentication required") -> None:
        super().__init__(401, message)


class NotFoundError(ApiError):
    def __init__(self, message: str) -> None:
        super().__init__(404, message)


class ServiceUnavailableError(ApiError):
    def __init__(self, message: str, *, headers: dict[str, str] | None = None) -> None:
        super().__init__(503, message, headers=headers)


def _timestamp() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


def success(data: Any = None) -> dict[str, Any]:
    """``data`` is omitted when empty, like the Java envelope (NON_NULL)."""
    body: dict[str, Any] = {"success": True, "message": "OK", "timestamp": _timestamp()}
    if data is not None:
        body["data"] = data
    return body


def _error(status: int, message: str, *, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse(
        status_code=status, content={"success": False, "message": message, "timestamp": _timestamp()}, headers=headers
    )


def _validation_message(error: RequestValidationError) -> str:
    """``hidden: must not be null`` — same wording as the Java bean validation."""
    parts = []
    for item in error.errors():
        field = str(item["loc"][-1]) if item["loc"] else "body"
        missing = item["type"] in {"missing", "bool_type", "none_required"} or item.get("input") is None
        parts.append(f"{field}: {'must not be null' if missing else item['msg']}")
    return ", ".join(parts)


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_: Request, error: ApiError) -> JSONResponse:
        return _error(error.status, error.message, headers=error.headers)

    @app.exception_handler(RequestValidationError)
    async def _invalid_request(_: Request, error: RequestValidationError) -> JSONResponse:
        return _error(400, _validation_message(error))

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_: Request, error: StarletteHTTPException) -> JSONResponse:
        return _error(error.status_code, str(error.detail))

    @app.exception_handler(Exception)
    async def _unexpected(request: Request, error: Exception) -> JSONResponse:
        # Log class name and route path server-side (omit error message per NFR-06); never expose exception internals.
        log.error("Unhandled %s on %s %s", type(error).__name__, request.method, request.url.path)
        return _error(500, "Internal server error")
