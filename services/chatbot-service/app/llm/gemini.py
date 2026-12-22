"""LLM · Gemini Adapter · translate each chat step to and from generateContent."""

import json
from collections.abc import AsyncIterator, Iterable, Iterator
from contextlib import aclosing
from itertools import groupby
from typing import Any
from urllib.parse import quote
from uuid import uuid4

import httpx

from app.llm.base import Message, ProviderError, Reply, StreamEvent, StreamState, ToolCall, ToolChoice, ToolSpec, Usage
from app.llm.http import request_json, stream_json

_PENDING_REASONS = (None, "", "FINISH_REASON_UNSPECIFIED")


def _tool_part(message: Message) -> dict[str, Any]:
    call = message.tool_call
    assert call is not None
    response = {"name": call.name, "response": json.loads(message.text)}
    if call.provider_id:
        response["id"] = call.provider_id
    return {"functionResponse": response}


def _contents(messages: list[Message]) -> list[dict[str, Any]]:
    contents = []
    for role, group in groupby(messages, key=lambda message: message.role):
        if role == "system":
            continue
        if role == "tool":
            # Gemini expects parallel function responses together and in call order.
            contents.append({"role": "user", "parts": [_tool_part(message) for message in group]})
            continue
        for message in group:
            contents.append(
                {
                    "role": "model" if role == "assistant" else "user",
                    "parts": list(message.gemini_parts) or [{"text": message.text}],
                }
            )
    return contents


class GeminiChat:
    def __init__(self, http: httpx.AsyncClient, key: str, model: str) -> None:
        self._http = http
        self._key = key
        self._model = model

    def _url(self, operation: str) -> str:
        return f"https://generativelanguage.googleapis.com/v1beta/models/{quote(self._model, safe='')}:{operation}"

    @staticmethod
    def _body(messages: list[Message], tools: list[ToolSpec], choice: ToolChoice = None) -> dict[str, Any]:
        body: dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": messages[0].text}]},
            "contents": _contents(messages),
            "generationConfig": {"maxOutputTokens": 1024},
        }
        if tools:
            body["tools"] = [
                {
                    "functionDeclarations": [
                        {"name": tool.name, "description": tool.description, "parametersJsonSchema": tool.parameters}
                        for tool in tools
                    ]
                }
            ]
        if tools and choice:
            body["toolConfig"] = {"functionCallingConfig": {"mode": "ANY", "allowedFunctionNames": list(choice)}}
        return body

    async def chat(self, messages: list[Message], tools: list[ToolSpec], choice: ToolChoice = None) -> Reply:
        data = await request_json(
            self._http,
            self._url("generateContent"),
            {"x-goog-api-key": self._key},
            self._body(messages, tools, choice),
        )
        try:
            candidate = _candidate(data)
            if candidate is None:
                raise ProviderError("Gemini returned no candidates")
            return self._reply(
                tuple((candidate.get("content") or {}).get("parts", ())),
                candidate.get("finishReason"),
                data.get("usageMetadata", {}),
            )
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            raise ProviderError() from None

    async def stream(
        self, messages: list[Message], tools: list[ToolSpec], state: StreamState, choice: ToolChoice = None
    ) -> AsyncIterator[StreamEvent]:
        parts: list[dict[str, Any]] = []
        finish_reason = None
        stats = None
        try:
            async with aclosing(
                stream_json(
                    self._http,
                    self._url("streamGenerateContent?alt=sse"),
                    {"x-goog-api-key": self._key},
                    self._body(messages, tools, choice),
                )
            ) as chunks:
                async for data in chunks:
                    stats = data.get("usageMetadata", stats)
                    candidate = _candidate(data)
                    if candidate is None:
                        continue
                    new_parts = (candidate.get("content") or {}).get("parts", ())
                    if finish_reason is not None and new_parts:
                        raise ProviderError()
                    parts.extend(new_parts)
                    if not tools and any(part.get("functionCall") is not None for part in new_parts):
                        raise ProviderError("Gemini returned an unexpected function call")
                    reason = candidate.get("finishReason")
                    if reason not in _PENDING_REASONS:
                        finish_reason = reason
                    for chunk in _visible_chunks(new_parts):
                        yield chunk
            if finish_reason is None or stats is None:
                raise ProviderError("Gemini stream ended before completion", transient=True)
            yield self._reply(tuple(parts), finish_reason, stats)
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            raise ProviderError() from None

    def _reply(self, parts: tuple[dict[str, Any], ...], reason: str | None, stats: dict[str, Any]) -> Reply:
        calls = tuple(
            ToolCall(str(call.get("id") or uuid4()), call["name"], call.get("args", {}), call.get("id"))
            for part in parts
            if (call := part.get("functionCall")) is not None
        )
        text = "".join(_visible_chunks(parts))
        if not calls and not text.strip():
            raise ProviderError("Gemini did not return usable content")
        prompt = stats["promptTokenCount"]
        completion = stats.get("candidatesTokenCount", 0) + stats.get("thoughtsTokenCount", 0)
        usage = Usage(prompt, stats.get("totalTokenCount", prompt + completion) - prompt)
        # Preserve signed parts verbatim so Gemini can validate tool follow-ups.
        return Reply(self._model, Message("assistant", text, calls, gemini_parts=parts), usage, reason)


def _candidate(data: dict[str, Any]) -> dict[str, Any] | None:
    if (data.get("promptFeedback") or {}).get("blockReason"):
        raise ProviderError("Gemini blocked the prompt")
    if not (candidates := data.get("candidates")):
        return None
    candidate = candidates[0]
    if candidate.get("finishReason") not in (*_PENDING_REASONS, "STOP", "MAX_TOKENS"):
        raise ProviderError("Gemini did not return usable content")
    return candidate


def _visible_chunks(parts: Iterable[dict[str, Any]]) -> Iterator[str]:
    for part in parts:
        if part.get("thought"):
            continue
        text = part.get("text", "")
        if not isinstance(text, str):
            raise ProviderError()
        if text:
            yield text
