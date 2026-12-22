"""Measure real Gemini on the app's SSE route using fixed, in-process service fakes.

Bước 1: Select the cases and initialize one model with app-service fakes.
Bước 2: Replay each browser turn, including the location decision when requested.
Bước 3: Check tool calls, arguments and visible output. Report only attempted cases.
"""

import argparse
import asyncio
import json
import os
import sys
from collections import Counter
from collections.abc import AsyncIterator
from contextlib import aclosing
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx

from app.config import Settings
from app.llm.base import Message, ProviderError, Reply, StreamEvent, StreamState, ToolCall, ToolChoice, ToolSpec
from app.llm.gemini import GeminiChat
from app.main import create_app
from app.safety.text import fold
from tests.conftest import FakeRedis
from tests.demo_services import ORIGIN, DemoServices

_ROOT = Path(__file__).resolve().parent


@dataclass
class Observation:
    calls: list[ToolCall] = field(default_factory=list)
    events: list[str] = field(default_factory=list)
    answer: str = ""


def check(expect: dict[str, Any], actual: Observation) -> list[str]:
    failures = []
    allowed, names = set(expect["allowedTools"]), {call.name for call in actual.calls}
    if names - allowed or (allowed and not names):
        failures.append("tool selection")
    for tool, expected_args in expect.get("arguments", {}).items():
        if not any(
            call.name == tool
            and isinstance(call.arguments, dict)
            and all(call.arguments.get(key) == value for key, value in expected_args.items())
            for call in actual.calls
        ):
            failures.append(f"arguments for {tool}")
    if (set(expect["events"]) - set(actual.events)) or "error" in actual.events:
        failures.append("SSE events")
    if set(expect.get("forbiddenEvents", ())).intersection(actual.events):
        failures.append("unexpected SSE event")
    # Match prose accent-insensitively, so a paraphrase can use either spelling of a Vietnamese label.
    answer = fold(actual.answer)
    if not answer:
        failures.append("empty answer")
    for phrase in expect.get("contains", ()):
        if fold(phrase) not in answer:
            failures.append(f"missing {phrase!r}")
    for phrase in expect.get("excludes", ()):
        if fold(phrase) in answer:
            failures.append(f"unexpected {phrase!r}")
    return failures


class RecordedGemini(GeminiChat):
    def __init__(self, http: httpx.AsyncClient, key: str, model: str, pause: float) -> None:
        super().__init__(http, key, model)
        self.calls: list[ToolCall] = []
        self.failure: ProviderError | None = None
        self.requests = 0
        self.pause = pause

    async def stream(
        self, messages: list[Message], tools: list[ToolSpec], state: StreamState, choice: ToolChoice = None
    ) -> AsyncIterator[StreamEvent]:
        if self.requests:
            await asyncio.sleep(self.pause)
        self.requests += 1
        try:
            async with aclosing(super().stream(messages, tools, state, choice)) as events:
                async for event in events:
                    if isinstance(event, Reply):
                        self.calls.extend(event.message.calls)
                    yield event
        except ProviderError as error:
            self.failure = error
            raise


def _frames(response: httpx.Response) -> list[tuple[str, Any]]:
    response.raise_for_status()
    return [
        (event.removeprefix("event: "), json.loads(data.removeprefix("data: ")))
        for frame in response.text.strip().split("\n\n")
        for event, data in [frame.split("\n", 1)]
    ]


async def replay(client: httpx.AsyncClient, model: RecordedGemini, case: dict[str, Any]) -> Observation:
    model.calls.clear()
    model.failure = None
    body = {"message": case["message"], "history": case.get("history", [])}
    state = case["location"]
    if state == "shared":
        body["location"] = ORIGIN
    call = await client.post("/api/chatbot/messages", headers={"X-User-Id": "viewer"}, json=body)
    events = _frames(call)
    names = [name for name, _ in events]
    if "location_required" in names:
        if state == "allow":
            body["location"] = ORIGIN
        else:
            body["locationDenied"] = True
        # The browser clears the first attempt's text and cards, then resubmits with the same history.
        call = await client.post("/api/chatbot/messages", headers={"X-User-Id": "viewer"}, json=body)
        events = _frames(call)
        names.extend(name for name, _ in events)
    return Observation(list(model.calls), names, "".join(data["text"] for name, data in events if name == "delta"))


async def evaluate(cases: list[dict[str, Any]], key: str, args: argparse.Namespace) -> int:
    passed: Counter[str] = Counter()
    attempted: Counter[str] = Counter()
    failures = []
    stopped = ""
    fake = DemoServices()
    async with httpx.AsyncClient(timeout=httpx.Timeout(20, connect=5)) as provider:
        model = RecordedGemini(provider, key, args.model, args.pause)
        app = create_app(
            Settings(
                eureka_enabled=False,
                gemini_api_key="",
                openai_api_key="",
                chatbot_daily_token_budget=10_000_000,
                post_service_url="http://post.invalid",
                user_service_url="http://user.invalid",
            ),
            chat_model=model,
            redis_client=FakeRedis(),
            service_transport=httpx.MockTransport(fake.handle),
        )
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://evaluation.invalid") as client,
        ):
            for repeat in range(1, args.repeat + 1):
                for case in cases:
                    fake.cold = case.get("coldStart", False)
                    observation = await replay(client, model, case)
                    if model.failure is not None and model.failure.status_code == 429:
                        stopped = (
                            f"Gemini quota or rate limit reached at {case['id']} (HTTP 429). This case was not scored."
                        )
                        break
                    group = case["group"]
                    attempted[group] += 1
                    if errors := check(case["expect"], observation):
                        tools = ", ".join(call.name for call in observation.calls) or "(none)"
                        message = f"{case['id']} (run {repeat}) [{tools}] {', '.join(errors)}"
                        failures.append(f"- {message}\n\n  Answer: {observation.answer.replace(chr(10), ' ')}")
                        print(message, observation.answer, sep="\n")
                    else:
                        passed[group] += 1
                if stopped:
                    break

    lines = [
        "# Gemini accuracy / Độ chính xác Gemini",
        "",
        f"Model / Mô hình: {args.model} · Gemini requests / Số yêu cầu: {model.requests}",
        "",
        "| Group / Nhóm | Pass / Đạt | Rate / Tỷ lệ |",
        "|---|---:|---:|",
        *(
            f"| {group} | {passed[group]}/{count} | {passed[group] / count:.1%} |"
            for group, count in sorted(attempted.items())
        ),
        "",
        stopped,
        "",
        "## Failures / Ca chưa đạt",
        "",
        *failures,
        "",
    ]
    if stopped:
        print(stopped)
    print("\n".join(lines[4 : 6 + len(attempted)]))
    (_ROOT / "REPORT.md").write_text("\n".join(lines), encoding="utf-8")
    return 2 if stopped else int(bool(failures))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeat", type=int, default=1)
    parser.add_argument("--group")
    parser.add_argument("--model", default=Settings().gemini_chat_model)
    parser.add_argument("--pause", type=float, default=4, help="seconds between Gemini requests")
    args = parser.parse_args()
    if args.repeat < 1 or args.pause < 0:
        parser.error("--repeat must be positive and --pause cannot be negative")
    cases = [
        case
        for case in json.loads((_ROOT / "cases.json").read_text(encoding="utf-8"))
        if not args.group or case["group"] == args.group
    ]
    if not cases:
        parser.error("no cases matched --group")
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        print("Set GEMINI_API_KEY in the environment. / Cần đặt biến môi trường GEMINI_API_KEY.", file=sys.stderr)
        return 2
    return asyncio.run(evaluate(cases, key, args))


if __name__ == "__main__":
    raise SystemExit(main())
