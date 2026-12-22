"""Helpers shared by the vendor adapters."""

import logging
from math import isfinite
from random import uniform
from time import monotonic, sleep
from typing import Any

import httpx

from app.ai import deadline
from app.ai.base import AiProviderError
from app.config import Settings

logger = logging.getLogger(__name__)
RETRYABLE_STATUSES = {429, 500, 502, 503, 504}
RETRY_BUDGET_SECONDS = 17.5
MIN_ATTEMPT_SECONDS = 0.5
"""Below this much request budget an attempt cannot finish, so none is made."""


def make_client(settings: Settings) -> httpx.Client:
    """Create the shared vendor client with configurable HTTPX phase timeouts."""
    timeout = httpx.Timeout(settings.ai_read_timeout, connect=settings.ai_connect_timeout)
    return httpx.Client(timeout=timeout)


def post_json(client: httpx.Client, vendor: str, url: str, headers: dict[str, str], body: dict[str, Any]) -> Any:
    """Return parsed JSON or raise a payload-free ``AiProviderError``."""
    # 1. Set the retry deadline, then POST within the remaining phase budget and parse a successful reply.
    # 2. Retry transport failures, throttling and selected 5xx responses because they can clear on their own.
    # 3. Log and back off only when another attempt fits. Otherwise wrap the last failure.
    # Three typical 5 s attempts plus backoff and jitter fit in 17 s. The 17.5 s budget
    # tightens later connect/read limits and leaves headroom before the frontend's 20 s abort.
    # Inside a request scope (app.ai.deadline) the budget is also capped by what is left of the whole request,
    # because many calls share it. A spent budget fails at once, without any HTTP request.
    budget = RETRY_BUDGET_SECONDS
    request_remaining = deadline.remaining_seconds()
    if request_remaining is not None:
        budget = min(budget, request_remaining)
    if budget < MIN_ATTEMPT_SECONDS:
        raise AiProviderError(f"{vendor} request failed: request time budget spent")
    deadline_at = monotonic() + budget
    remaining = budget
    for attempt in range(1, 4):
        try:
            timeout = _attempt_timeout(client.timeout, remaining)
            with client.stream("POST", url, headers=headers, json=body, timeout=timeout) as response:
                response.raise_for_status()
                response.read()
                return response.json()
        except (httpx.HTTPError, ValueError) as failure:
            last_failure = failure
            if attempt == 3:
                break

            retry_after = None
            if isinstance(failure, httpx.HTTPStatusError) and failure.response.status_code in RETRYABLE_STATUSES:
                reason = str(failure.response.status_code)
                retry_after = failure.response.headers.get("Retry-After")
            elif isinstance(failure, httpx.TransportError):  # Includes HTTPX timeouts.
                reason = type(failure).__name__
            else:
                break

            delay = _retry_delay(attempt, retry_after)
            if delay >= deadline_at - monotonic():
                break
            logger.warning("%s retry attempt %d after %s", vendor, attempt + 1, reason)
            sleep(delay)
            remaining = deadline_at - monotonic()
            if remaining <= 0:
                break

    raise AiProviderError(f"{vendor} request failed: {type(last_failure).__name__}") from last_failure


def _attempt_timeout(configured: httpx.Timeout, remaining: float) -> httpx.Timeout:
    # Allow up to 1 s each for pool acquisition and writing the JSON, then divide the rest
    # between connect and read. HTTPX applies these limits per operation, so a slow
    # response with multiple reads can take longer than the phase budget.
    overhead = min(1.0, remaining / 8)
    pool = min(configured.pool if configured.pool is not None else overhead, overhead)
    write = min(configured.write if configured.write is not None else overhead, overhead)
    io_budget = remaining - pool - write
    connect = min(configured.connect if configured.connect is not None else io_budget, io_budget / 3)
    read_budget = io_budget - connect
    read = min(configured.read if configured.read is not None else read_budget, read_budget)
    return httpx.Timeout(connect=connect, read=read, write=write, pool=pool)


def _retry_delay(attempt: int, retry_after: str | None) -> float:
    delay = 0.5 * attempt + uniform(0, 0.25)
    if retry_after is not None:
        try:
            seconds = float(retry_after)
        except ValueError:
            return delay
        if isfinite(seconds) and seconds >= 0:
            return max(delay, min(seconds, 2.0))
    return delay


def embedding_values(values: Any) -> list[float]:
    """Reads the numeric array both vendors return for an embedding."""
    if not isinstance(values, list) or not values:
        raise AiProviderError("Embedding reply had no vector")
    return [float(value) for value in values]
