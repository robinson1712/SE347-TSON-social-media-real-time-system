"""LLM · Decorators · wrap each provider step.

Bước 1: Retry transient failures while no text has been released.
Bước 2: Fall back to the next provider when needed and remember primary outages.
Bước 3: Log token usage and estimated cost.
"""

import asyncio
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import aclosing
from dataclasses import replace
from time import monotonic

from app.llm.base import ChatModel, Message, ProviderError, Reply, StreamEvent, StreamState, ToolChoice, ToolSpec

log = logging.getLogger(__name__)
MAX_RETRY_WAIT = 8
TOTAL_RETRY_WAIT = 15


class Retry:
    def __init__(
        self,
        model: ChatModel,
        *,
        attempts: int = 3,
        delay: float = 1,
        retry_timeouts: bool = True,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._model = model
        self._attempts = max(1, attempts)
        self._delay = delay
        self._retry_timeouts = retry_timeouts
        self._sleep = sleep

    async def chat(self, messages: list[Message], tools: list[ToolSpec], choice: ToolChoice = None) -> Reply:
        async def once():
            yield await self._model.chat(messages, tools, choice=choice)

        async with aclosing(self._retry(once, StreamState())) as events:
            async for event in events:
                if isinstance(event, Reply):
                    return event
        raise ProviderError()

    def stream(
        self, messages: list[Message], tools: list[ToolSpec], state: StreamState, choice: ToolChoice = None
    ) -> AsyncIterator[StreamEvent]:
        return self._retry(lambda: self._model.stream(messages, tools, state, choice=choice), state)

    async def _retry(
        self, run: Callable[[], AsyncIterator[StreamEvent]], state: StreamState
    ) -> AsyncIterator[StreamEvent]:
        remaining_wait = TOTAL_RETRY_WAIT
        for attempt in range(self._attempts):
            try:
                async with aclosing(run()) as events:
                    async for event in events:
                        yield event
                return
            except ProviderError as failure:
                if (
                    state.released
                    or failure.daily_quota
                    or (failure.timed_out and not self._retry_timeouts)
                    or not failure.transient
                    or remaining_wait <= 0
                    or attempt + 1 == self._attempts
                ):
                    raise
                delay = failure.retry_after
                if delay is None:
                    delay = self._delay * 2**attempt
                # A provider-directed wait still has to fit the per-retry and total wait budgets.
                wait = min(delay, MAX_RETRY_WAIT, remaining_wait)
                await self._sleep(wait)
                remaining_wait -= wait
                yield None


class Fallback:
    def __init__(
        self,
        primary: ChatModel,
        secondary: ChatModel,
        *alternatives: ChatModel,
        cooldown: float = 0,
        clock: Callable[[], float] = monotonic,
    ) -> None:
        self._models = (primary, secondary, *alternatives)
        self._cooldown = cooldown
        self._clock = clock
        self._skip_primary_until = float("-inf")

    def _start(self, messages: list[Message]) -> int:
        # Keep a turn on the provider that issued its signed tool call whenever that provider is available.
        previous = max((message.provider_index for message in messages if message.calls), default=0)
        return max(previous, int(self._clock() < self._skip_primary_until))

    def _failed(self, index: int, failure: ProviderError) -> None:
        # Each provider logs its own failure: the last one raised can hide why the earlier ones were skipped.
        log.warning("AI provider %d unavailable (status=%s)", index + 1, failure.status_code)
        status = failure.status_code or 0
        if index == 0 and (status == 429 or 500 <= status < 600 or failure.timed_out):
            self._skip_primary_until = self._clock() + self._cooldown

    async def chat(self, messages: list[Message], tools: list[ToolSpec], choice: ToolChoice = None) -> Reply:
        for index in range(self._start(messages), len(self._models)):
            try:
                reply = await self._models[index].chat(messages, tools, choice=choice)
                return replace(reply, message=replace(reply.message, provider_index=index))
            except ProviderError as failure:
                self._failed(index, failure)
                if index == len(self._models) - 1:
                    raise
        raise ProviderError()

    async def stream(
        self, messages: list[Message], tools: list[ToolSpec], state: StreamState, choice: ToolChoice = None
    ) -> AsyncIterator[StreamEvent]:
        for index in range(self._start(messages), len(self._models)):
            try:
                async with aclosing(self._models[index].stream(messages, tools, state, choice=choice)) as events:
                    async for event in events:
                        if isinstance(event, Reply):
                            event = replace(event, message=replace(event.message, provider_index=index))
                        yield event
                return
            except ProviderError as failure:
                self._failed(index, failure)
                if state.released or index == len(self._models) - 1:
                    raise
                yield None


class CostTracking:
    def __init__(self, model: ChatModel, prices: dict[str, tuple[float, float]]) -> None:
        self._model = model
        self._prices = prices

    async def chat(self, messages: list[Message], tools: list[ToolSpec], choice: ToolChoice = None) -> Reply:
        reply = await self._model.chat(messages, tools, choice=choice)
        self._record(reply)
        return reply

    async def stream(
        self, messages: list[Message], tools: list[ToolSpec], state: StreamState, choice: ToolChoice = None
    ) -> AsyncIterator[StreamEvent]:
        async with aclosing(self._model.stream(messages, tools, state, choice=choice)) as events:
            async for event in events:
                if isinstance(event, Reply):
                    self._record(event)
                yield event

    def _record(self, reply: Reply) -> None:
        prompt, completion = reply.usage.prompt_tokens, reply.usage.completion_tokens
        price = self._prices.get(reply.model)
        # Provider rates are USD per million tokens and differ for prompt and completion.
        cost = "unknown" if price is None else f"{(prompt * price[0] + completion * price[1]) / 1_000_000:.8f}"
        # NFR-06: model and counts only. Messages, tool arguments/results and provider errors can contain private data.
        log.info(
            "model=%s prompt_tokens=%d completion_tokens=%d estimated_cost_usd=%s",
            reply.model,
            prompt,
            completion,
            cost,
        )
