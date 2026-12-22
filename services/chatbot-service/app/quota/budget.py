"""Quota · Redis lease and daily budget · admit turns and account for actual usage on exit."""

from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, time, timedelta
from hashlib import sha256

from anyio import CancelScope
from redis.asyncio import Redis

from app.errors import ChatError, ErrorCode
from app.llm.base import Usage

TURN_TIMEOUT_SECONDS = 110


@dataclass
class TurnBudget:
    spent: int
    limit: int
    usage: Usage = field(default_factory=Usage)

    def check(self) -> None:
        # Check the remaining daily allowance before any provider call, including later steps in this turn.
        if self.spent + self.usage.total >= self.limit:
            raise ChatError(ErrorCode.QUOTA_EXCEEDED)


class TokenBudget:
    def __init__(self, redis: Redis, limit: int, clock: Callable[[], datetime] | None = None) -> None:
        self._redis = redis
        self._limit = limit
        self._clock = clock or (lambda: datetime.now(UTC))

    @asynccontextmanager
    async def open(self, caller: str) -> AsyncIterator[TurnBudget]:
        # A shared lease prevents concurrent turns from both passing a stale quota check.
        caller_key = sha256(caller.encode()).hexdigest()
        lock = self._redis.lock(f"chatbot:turn:{caller_key}", timeout=TURN_TIMEOUT_SECONDS + 20)
        if not await lock.acquire(blocking=False):
            raise ChatError(ErrorCode.TURN_IN_PROGRESS)
        try:
            date = self._clock().astimezone(UTC).date()
            key = f"chatbot:tokens:{caller_key}:{date.isoformat()}"
            midnight = datetime.combine(date + timedelta(days=1), time(), tzinfo=UTC)
            turn = TurnBudget(int(await self._redis.get(key) or 0), self._limit)
            turn.check()
            try:
                yield turn
            finally:
                if turn.usage.total:
                    # Count successful calls even when a later provider step fails or the SSE client disconnects.
                    with CancelScope(shield=True):
                        async with self._redis.pipeline(transaction=True) as pipeline:
                            pipeline.incrby(key, turn.usage.total).expireat(key, midnight)
                            await pipeline.execute()
        finally:
            with CancelScope(shield=True):
                await lock.release()
