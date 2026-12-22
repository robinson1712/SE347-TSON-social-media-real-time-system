"""LLM · OpenAI Adapter · translate each chat step to and from Chat Completions."""

import json
from collections.abc import AsyncIterator
from typing import Any

import httpx

from app.llm.base import Message, ProviderError, Reply, StreamEvent, StreamState, ToolCall, ToolChoice, ToolSpec, Usage
from app.llm.http import request_json


def _message(message: Message) -> dict[str, Any]:
    if message.tool_call is not None:
        return {"role": "tool", "content": message.text, "tool_call_id": message.tool_call.id}
    result: dict[str, Any] = {"role": message.role, "content": message.text}
    if message.calls:
        result["tool_calls"] = [
            {
                "id": call.id,
                "type": "function",
                "function": {
                    "name": call.name,
                    "arguments": call.arguments if isinstance(call.arguments, str) else json.dumps(call.arguments),
                },
            }
            for call in message.calls
        ]
    return result


class OpenAIChat:
    def __init__(self, http: httpx.AsyncClient, key: str, model: str) -> None:
        self._http = http
        self._key = key
        self._model = model

    async def stream(
        self, messages: list[Message], tools: list[ToolSpec], state: StreamState, choice: ToolChoice = None
    ) -> AsyncIterator[StreamEvent]:
        yield await self.chat(messages, tools, choice)

    async def chat(self, messages: list[Message], tools: list[ToolSpec], choice: ToolChoice = None) -> Reply:
        body: dict[str, Any] = {
            "model": self._model,
            "messages": [_message(message) for message in messages],
            "max_completion_tokens": 1024,
        }
        if choice:
            tools = [tool for tool in tools if tool.name in choice]
        if tools:
            body["tools"] = [
                {
                    "type": "function",
                    "function": {
                        "name": tool.name,
                        "description": tool.description,
                        "parameters": tool.parameters,
                    },
                }
                for tool in tools
            ]
        if tools and choice:
            body["tool_choice"] = "required"
        data = await request_json(
            self._http, "https://api.openai.com/v1/chat/completions", {"Authorization": f"Bearer {self._key}"}, body
        )
        try:
            completion = data["choices"][0]
            message = completion["message"]
            calls = tuple(
                ToolCall(call["id"], call["function"]["name"], call["function"]["arguments"])
                for call in message.get("tool_calls", [])
            )
            stats = data["usage"]
            usage = Usage(stats["prompt_tokens"], stats["completion_tokens"])
            reason = "MAX_TOKENS" if completion.get("finish_reason") == "length" else completion.get("finish_reason")
            return Reply(self._model, Message("assistant", message.get("content") or "", calls), usage, reason)
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            raise ProviderError() from None
