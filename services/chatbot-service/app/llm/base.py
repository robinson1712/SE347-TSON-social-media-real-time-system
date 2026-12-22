"""LLM · Strategy contract · share provider-neutral messages, tool calls and usage."""

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol


@dataclass(frozen=True)
class Usage:
    prompt_tokens: int = 0
    completion_tokens: int = 0

    @property
    def total(self) -> int:
        return self.prompt_tokens + self.completion_tokens

    def __add__(self, other: "Usage") -> "Usage":
        return Usage(self.prompt_tokens + other.prompt_tokens, self.completion_tokens + other.completion_tokens)


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    parameters: dict[str, Any]


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: Any
    provider_id: str | None = None


@dataclass(frozen=True)
class Message:
    role: Literal["system", "user", "assistant", "tool"]
    text: str = ""
    calls: tuple[ToolCall, ...] = ()
    tool_call: ToolCall | None = None
    gemini_parts: tuple[dict[str, Any], ...] = ()
    provider_index: int = 0


@dataclass(frozen=True)
class Reply:
    model: str
    message: Message
    usage: Usage = field(default_factory=Usage)
    finish_reason: str | None = None


@dataclass
class StreamState:
    released: bool = False


# Text is eligible for validation as it arrives, including before tool calls.
# None discards buffered text on a retry or fallback. Reply ends the step and carries its total usage.
type StreamEvent = str | Reply | None


type ToolChoice = tuple[str, ...] | None


class ChatModel(Protocol):
    """Strategy so the loop can use any provider with the same tool-message semantics."""

    async def chat(self, messages: list[Message], tools: list[ToolSpec], choice: ToolChoice = None) -> Reply: ...

    def stream(
        self, messages: list[Message], tools: list[ToolSpec], state: StreamState, choice: ToolChoice = None
    ) -> AsyncIterator[StreamEvent]: ...


class ProviderError(Exception):
    """Provider failures expose safe retry metadata and a service-defined message."""

    def __init__(
        self,
        message: str = "AI provider request failed",
        *,
        transient: bool = False,
        status_code: int | None = None,
        retry_after: float | None = None,
        timed_out: bool = False,
        daily_quota: bool = False,
    ) -> None:
        self.transient = transient
        self.status_code = status_code
        self.retry_after = retry_after
        self.timed_out = timed_out
        self.daily_quota = daily_quota
        super().__init__(message)
