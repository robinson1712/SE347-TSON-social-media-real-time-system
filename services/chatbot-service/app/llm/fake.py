"""LLM · scripted Strategy · supply deterministic replies in tests."""

from collections import deque
from collections.abc import AsyncIterator, Iterable

from app.llm.base import Message, Reply, StreamEvent, StreamState, ToolChoice, ToolSpec


class FakeChat:
    def __init__(self, replies: Iterable[Reply | Exception]) -> None:
        self._replies = deque(replies)
        self.choices: list[ToolChoice] = []
        self.requests: list[tuple[list[Message], list[ToolSpec]]] = []

    async def chat(self, messages: list[Message], tools: list[ToolSpec], choice: ToolChoice = None) -> Reply:
        self.choices.append(choice)
        self.requests.append((list(messages), list(tools)))
        reply = self._replies.popleft()
        if isinstance(reply, Exception):
            raise reply
        return reply

    async def stream(
        self, messages: list[Message], tools: list[ToolSpec], state: StreamState, choice: ToolChoice = None
    ) -> AsyncIterator[StreamEvent]:
        yield await self.chat(messages, tools, choice=choice)
