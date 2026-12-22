"""LLM · provider HTTP transport · turn remote failures into safe retry metadata."""

import json
import re
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import Any

import httpx

from app.llm.base import ProviderError


def _retry_after(value: str) -> float | None:
    """Read a delay in seconds or an HTTP date, as specified by Retry-After."""
    value = value.strip()
    try:
        if value.isascii() and value.isdecimal():
            return int(value)
        when = parsedate_to_datetime(value)
        if when.tzinfo is None:
            when = when.replace(tzinfo=UTC)
        return max(0.0, (when - datetime.now(UTC)).total_seconds())
    except (ValueError, OverflowError):
        return None


async def request_json(
    http: httpx.AsyncClient, url: str, headers: dict[str, str], body: dict[str, Any]
) -> dict[str, Any]:
    try:
        response = await http.post(url, headers=headers, json=body)
    except httpx.TimeoutException:
        raise ProviderError(transient=True, timed_out=True) from None
    except httpx.TransportError:
        raise ProviderError(transient=True) from None

    _check_status(response)
    try:
        data = response.json()
    except ValueError:
        raise ProviderError(status_code=response.status_code) from None
    if not isinstance(data, dict):
        raise ProviderError(status_code=response.status_code)
    return data


# Gemini's QuotaFailure may use GenerateRequestsPerDayPerProjectPerModel or a daily quota metric.
_DAILY_QUOTA = re.compile(r"per[\s_-]*day|daily|per[\s_-]*24[\s_-]*hour", re.IGNORECASE)


def _check_status(response: httpx.Response) -> None:
    status = response.status_code
    if not response.is_success:
        transient = status in {408, 429} or 500 <= status < 600
        daily_quota = (
            status == 429
            and response.request.url.host == "generativelanguage.googleapis.com"
            and bool(_DAILY_QUOTA.search(response.text))
        )
        retry_after = response.headers.get("Retry-After")
        raise ProviderError(
            transient=transient,
            status_code=status,
            retry_after=_retry_after(retry_after) if transient and retry_after is not None else None,
            timed_out=status in {408, 504},
            daily_quota=daily_quota,
        )


async def stream_json(
    http: httpx.AsyncClient, url: str, headers: dict[str, str], body: dict[str, Any]
) -> AsyncIterator[dict[str, Any]]:
    try:
        async with http.stream("POST", url, headers=headers, json=body) as response:
            if response.status_code == 429:
                await response.aread()
            _check_status(response)
            lines = []
            async for line in response.aiter_lines():
                if line.startswith("data:"):
                    lines.append(line[5:].removeprefix(" "))
                elif not line and lines:
                    data = json.loads("\n".join(lines))
                    lines.clear()
                    if not isinstance(data, dict):
                        raise ProviderError()
                    yield data
            if lines:
                raise ProviderError(transient=True)
    except httpx.TimeoutException:
        raise ProviderError(transient=True, timed_out=True) from None
    except httpx.TransportError:
        raise ProviderError(transient=True) from None
    except (httpx.DecodingError, ValueError):
        raise ProviderError() from None
