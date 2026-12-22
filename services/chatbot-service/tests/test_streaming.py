"""Acceptance tests for the provider stream, SSE guardrails and parallel tool steps."""

import asyncio
import json
import logging
from contextlib import aclosing

import httpx
import pytest
from fastapi import FastAPI, Request

from app.agent.loop import Agent
from app.chat.router import ChatBody, messages
from app.facts import PlaceFacts
from app.llm.base import Message, ProviderError, Reply, ToolCall, ToolSpec
from app.llm.decorators import CostTracking, Fallback, Retry
from app.llm.fake import FakeChat
from app.llm.gemini import GeminiChat
from app.llm.openai import OpenAIChat
from app.quota.budget import TurnBudget
from app.safety.chain import Chain, Handler
from app.safety.input_filters import Input
from app.safety.output_filters import (
    GroundedNumbers,
    Output,
    PlaceLinks,
    PlaceMentions,
    ReviewAttribution,
    ScopeAndLeakGuard,
)
from app.safety.streaming import StreamingOutput
from app.tools.base import ToolRegistry, ToolResult
from tests.helpers import answer


def output_chain():
    return Chain(PlaceLinks(), ScopeAndLeakGuard(), GroundedNumbers(), PlaceMentions(), ReviewAttribution())


def test_streaming_releases_escaped_bracketed_place_link_before_finish():
    async def run():
        place = PlaceFacts(place_id="q223-cafe-1", name="Cà Phê [Góc] (Nhỏ) QA", rating=None, review_count=0)
        stream = StreamingOutput("Tìm quán", [ToolResult(places=[place])], output_chain())
        assert await stream.push("Gợi ý [Cà Phê [Góc] (Nhỏ)") == ""
        tail = " QA](/places/q223-cafe-1).\n"
        assert await stream.push(tail) == r"Gợi ý [Cà Phê \[Góc\] (Nhỏ) QA](/places/q223-cafe-1)."
        assert await stream.finish("Gợi ý [Cà Phê [Góc] (Nhỏ)" + tail, truncated=False) == ""

    asyncio.run(run())


class Admit(Handler[Input]):
    async def handle(self, context):
        context.budget = TurnBudget(0, 1000)


async def sse(agent):
    app = FastAPI()
    app.state.chat_inputs = Chain(Admit())
    app.state.chat_agent = agent
    response = await messages(ChatBody(message="Tìm quán"), "viewer", Request({"type": "http", "app": app}))
    async with aclosing(response.body_iterator) as events:
        async for event in events:
            yield event


def frame(event, data):
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


class ParallelTools(ToolRegistry):
    def __init__(self):
        super().__init__()
        self.first_started = asyncio.Event()
        self.second_finished = asyncio.Event()
        self.finished = []

    @property
    def specs(self):
        return [ToolSpec("first", "", {}), ToolSpec("second", "", {})]

    def status(self, name, vietnamese=True):
        return name

    async def execute(self, call, caller):
        if call.name == "first":
            self.first_started.set()
            await self.second_finished.wait()
            self.finished.append("first")
            return ToolResult("places")
        await self.first_started.wait()
        self.finished.append("second")
        self.second_finished.set()
        return ToolResult("comparison")


def test_tools_overlap_but_status_and_results_follow_call_order():
    async def run():
        calls = (ToolCall("a", "first", {}), ToolCall("b", "second", {}))
        model = FakeChat(
            [
                Reply("fake", Message("assistant", "Private tool preamble.", calls)),
                answer("Có thể tìm theo khu vực."),
            ]
        )
        tools = ParallelTools()
        async with asyncio.timeout(2), aclosing(sse(Agent(model, tools, output_chain()))) as events:
            assert await anext(events) == frame("status", {"message": "first"})
            assert await anext(events) == frame("status", {"message": "second"})
            assert not tools.first_started.is_set()
            rest = [event async for event in events]
        assert tools.finished == ["second", "first"]
        assert [item.tool_call.id for item in model.requests[1][0] if item.tool_call] == ["a", "b"]
        assert rest[:2] == [frame("places", {"places": []}), frame("comparison", {"places": []})]
        assert "Private tool preamble" not in "".join(rest)

    asyncio.run(run())


def test_cancelled_step_waits_for_both_tools_to_exit():
    async def run():
        started = {"first": asyncio.Event(), "second": asyncio.Event()}
        stopped = set()
        wait_forever = asyncio.Event()

        class WaitingTools(ParallelTools):
            async def execute(self, call, caller):
                started[call.name].set()
                try:
                    await wait_forever.wait()
                finally:
                    stopped.add(call.name)

        model = FakeChat(
            [Reply("fake", Message("assistant", calls=(ToolCall("a", "first", {}), ToolCall("b", "second", {}))))]
        )

        async def consume():
            async with aclosing(sse(Agent(model, WaitingTools(), output_chain()))) as events:
                async for _ in events:
                    pass

        async with asyncio.timeout(2):
            pending = asyncio.create_task(consume())
            try:
                await asyncio.gather(*(event.wait() for event in started.values()))
            finally:
                pending.cancel()
                with pytest.raises(asyncio.CancelledError):
                    await pending
        assert stopped == {"first", "second"}

    asyncio.run(run())


class GeminiWire(httpx.AsyncByteStream):
    def __init__(self, advance, chunks):
        self.advance = advance
        self.chunks = chunks

    async def __aiter__(self):
        for index, chunk in enumerate(self.chunks):
            if index:
                await self.advance[index - 1].wait()
            packet = ("data: " + json.dumps(chunk, ensure_ascii=False) + "\r\n\r\n").encode()
            for byte in packet:
                yield bytes([byte])


def candidate(*parts, **fields):
    return {"candidates": [{"content": {"parts": parts}, **fields}]}


@pytest.mark.parametrize("tool_enabled", [False, True])
def test_gemini_sse_releases_two_validated_deltas_before_stream_ends(caplog, tool_enabled):
    async def run():
        advance = [asyncio.Event(), asyncio.Event()]
        text = "Quán yên tĩnh. Có chỗ học nhóm."
        stats = {"promptTokenCount": 10, "totalTokenCount": 16}
        wire = GeminiWire(
            advance,
            [
                {**candidate({"text": "Quán yên tĩnh. "}), "usageMetadata": {"promptTokenCount": 1}},
                candidate({"text": "Có chỗ học nhóm. "}),
                {**candidate(finishReason="STOP"), "usageMetadata": stats},
            ],
        )

        def handle(request):
            if request.url.path.endswith(":generateContent"):
                return httpx.Response(200, json={**candidate({"text": text}), "usageMetadata": stats})
            assert request.url.path.endswith(":streamGenerateContent")
            assert request.url.params["alt"] == "sse"
            return httpx.Response(200, stream=wire)

        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            model = GeminiChat(http, "key", "gemini")
            expected = await model.chat([Message("system", "instructions")], [])
            tools = ParallelTools() if tool_enabled else ToolRegistry()
            agent = Agent(CostTracking(model, {}), tools, output_chain())
            async with asyncio.timeout(2), aclosing(sse(agent)) as events:
                first = await anext(events)
                assert first == frame("delta", {"text": "Quán yên tĩnh."})
                advance[0].set()
                second = await anext(events)
                assert second == frame("delta", {"text": " Có chỗ học nhóm."})
                released = ""
                for delta in (first, second):
                    released += json.loads(delta.splitlines()[1].removeprefix("data: "))["text"]
                    output = Output("Tìm quán", released, [])
                    await output_chain().run(output)
                    assert output.answer == released and not output.blocked
                advance[1].set()
                assert await anext(events) == frame(
                    "done", {"usage": {"promptTokens": 10, "completionTokens": 6, "totalTokens": 16}}
                )
                assert [event async for event in events] == []
            assert expected.message.text == released

    with caplog.at_level(logging.INFO, logger="app.llm.decorators"):
        asyncio.run(run())
    assert sum(record.name == "app.llm.decorators" for record in caplog.records) == 1


def test_gemini_sse_streams_preamble_cards_and_linked_list_in_order():
    async def run():
        before_call = {"text": "Mình sẽ tìm quán phù hợp. ", "thoughtSignature": "opaque-text"}
        thought = {"text": "Hidden reasoning.", "thought": True, "thoughtSignature": "opaque-thought"}
        signed = {"functionCall": {"name": "first", "id": "a", "args": {}}, "thoughtSignature": "opaque-call"}
        second = {"functionCall": {"name": "second", "id": "b", "args": {}}}
        stats = {"usageMetadata": {"promptTokenCount": 10, "thoughtsTokenCount": 4}}
        places = ToolResult(
            places=[
                PlaceFacts(place_id="cafe-a", name="Mây", rating=None, review_count=0),
                PlaceFacts(place_id="cafe-b", name="Lá", rating=None, review_count=0),
            ]
        )
        comparison = ToolResult("comparison")
        first_line = "1. **[Mây](/places/cafe-a)** — yên tĩnh"
        second_line = "2. [Lá](/places/cafe-b) — có chỗ học nhóm"
        answer_text = "\n".join((first_line, second_line))
        call_gate = asyncio.Event()
        answer_gates = [asyncio.Event(), asyncio.Event()]
        requests = []

        class PlaceTools(ParallelTools):
            async def execute(self, call, caller):
                return places if call.name == "first" else comparison

        def handle(request):
            requests.append(json.loads(request.content))
            assert requests[-1]["tools"]
            if len(requests) == 1:
                chunks = [candidate(before_call, thought), candidate(signed, second, finishReason="STOP"), stats]
                gates = [call_gate, call_gate]
            else:
                chunks = [
                    candidate({"text": first_line[:8]}),
                    candidate({"text": first_line[8:] + "\n"}),
                    candidate({"text": second_line[:8]}),
                    candidate({"text": second_line[8:] + "\n"}),
                    {**candidate(finishReason="STOP"), **stats},
                ]
                gates = [call_gate, answer_gates[0], answer_gates[0], answer_gates[1]]
            return httpx.Response(200, stream=GeminiWire(gates, chunks))

        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as http:
            agent = Agent(GeminiChat(http, "key", "gemini"), PlaceTools(), output_chain())
            async with asyncio.timeout(2), aclosing(sse(agent)) as events:
                assert await anext(events) == frame("delta", {"text": before_call["text"].strip()})
                call_gate.set()
                assert await anext(events) == frame("status", {"message": "first"})
                assert await anext(events) == frame("status", {"message": "second"})
                assert await anext(events) == frame("places", places.view.event_payload())
                assert await anext(events) == frame("comparison", comparison.view.event_payload())
                assert await anext(events) == frame("delta", {"text": "\n\n" + first_line})
                answer_gates[0].set()
                assert await anext(events) == frame("delta", {"text": "\n" + second_line})
                answer_gates[1].set()
                assert [event async for event in events] == [
                    frame("done", {"usage": {"promptTokens": 20, "completionTokens": 8, "totalTokens": 28}})
                ]
        output = Output("Tìm quán", answer_text, [places, comparison])
        await output_chain().run(output)
        assert output.answer == answer_text
        assert requests[1]["contents"][-2]["parts"] == [before_call, thought, signed, second]
        responses = requests[1]["contents"][-1]["parts"]
        assert [item["functionResponse"]["id"] for item in responses] == ["a", "b"]

    asyncio.run(run())


@pytest.mark.parametrize(
    "chunk",
    [
        {"promptFeedback": {"blockReason": "SAFETY"}},
        candidate({"text": "private text. "}, finishReason="SAFETY"),
    ],
)
def test_gemini_stream_rejects_blocked_responses_without_deltas(chunk):
    async def run():
        transport = httpx.MockTransport(lambda _: httpx.Response(200, text=f"data: {json.dumps(chunk)}\n\n"))
        async with httpx.AsyncClient(transport=transport) as http:
            model = GeminiChat(http, "key", "gemini")
            async with aclosing(sse(Agent(model, ToolRegistry(), output_chain()))) as events:
                assert [event async for event in events] == [frame("error", {"code": "AI_PROVIDER_ERROR"})]

    asyncio.run(run())


class StreamFake(FakeChat):
    def __init__(self, chunks, terminal):
        super().__init__([])
        self.chunks = chunks
        self.terminal = terminal

    async def stream(self, messages, tools, state, choice=None):
        self.requests.append((list(messages), list(tools)))
        for chunk in self.chunks:
            yield chunk
        if isinstance(self.terminal, Exception):
            raise self.terminal
        yield self.terminal


@pytest.mark.parametrize(
    "chunks",
    [
        ["Quán yên tĩnh. ", "``", "`python\nprint(1)\n```"],
        ["Quán yên tĩnh. ", "~~", "~\nprint(1)\n~~~"],
        ["Quán yên tĩnh. ", "\nSELECT title.\n", "FROM places WHERE ready;"],
        ["Quán yên tĩnh. ", "system_", "prompt: private"],
        ["Quán yên tĩnh. ", "\npham vi &\n", "quy tac bat bien. "],
        ["Quán yên tĩnh. ", "Quán có 99", ".8 sao. "],
    ],
)
def test_late_filter_rewrite_preserves_only_validated_prefix(chunks):
    async def run():
        model = StreamFake(chunks, answer("".join(chunks)))
        agent = Agent(model, ToolRegistry(), output_chain())
        async with aclosing(sse(agent)) as events:
            frames = [event async for event in events]
        output = Output("Tìm quán", "Quán yên tĩnh.", [])
        await output_chain().run(output)
        assert frames == [frame("delta", {"text": output.answer}), frame("error", {"code": "AI_UNAVAILABLE"})]

    asyncio.run(run())


def test_open_link_holds_its_sentence_and_closed_unknown_link_streams_as_plain_text():
    async def run():
        finish = asyncio.Event()
        chunks = ["Quán yên tĩnh. Thử [Mây. ", "Học nhóm](/places/unknown). "]

        class ControlledLink(StreamFake):
            async def stream(self, messages, tools, state, choice=None):
                for chunk in self.chunks:
                    yield chunk
                await finish.wait()
                yield self.terminal

        model = ControlledLink(chunks, answer("".join(chunks)))
        async with asyncio.timeout(2), aclosing(sse(Agent(model, ToolRegistry(), output_chain()))) as events:
            assert await anext(events) == frame("delta", {"text": "Quán yên tĩnh."})
            assert await anext(events) == frame("delta", {"text": " Thử Mây. Học nhóm."})
            finish.set()
            assert (await anext(events)).startswith("event: done\n")

    asyncio.run(run())


def test_table_waits_for_the_final_validation():
    class BufferedMarkup(StreamFake):
        async def stream(self, messages, tools, state, choice=None):
            for chunk in self.chunks:
                yield chunk
                assert not state.released
            yield self.terminal

    async def run():
        chunks = ["| Quán | Gợi ý. ", "|\n| --- | --- |\n| Mây | Học nhóm |"]
        text = "".join(chunks)
        model = BufferedMarkup(chunks, answer(text))
        async with aclosing(sse(Agent(model, ToolRegistry(), output_chain()))) as events:
            output = Output("Tìm quán", text, [])
            await output_chain().run(output)
            assert await anext(events) == frame("delta", {"text": output.answer})
            assert (await anext(events)).startswith("event: done\n")

    asyncio.run(run())


@pytest.mark.parametrize(("timed_out", "code"), [(False, "AI_PROVIDER_ERROR"), (True, "AI_TIMEOUT")])
def test_stream_failure_after_release_emits_error_without_retry_or_fallback(timed_out, code):
    async def run():
        primary = StreamFake(["Quán yên tĩnh. "], ProviderError(transient=True, timed_out=timed_out))
        secondary = FakeChat([answer("Không được phát.")])
        model = Fallback(Retry(primary, delay=0), secondary)
        async with aclosing(sse(Agent(model, ToolRegistry(), output_chain()))) as events:
            assert [event async for event in events] == [
                frame("delta", {"text": "Quán yên tĩnh."}),
                frame("error", {"code": code}),
            ]
        assert len(primary.requests) == 1 and not secondary.requests

    asyncio.run(run())


def test_stream_can_retry_and_fall_back_to_openai_before_release():
    async def run():
        primary = StreamFake(["discarded"], ProviderError(transient=True, timed_out=True))
        transport = httpx.MockTransport(
            lambda _: httpx.Response(
                200,
                json={
                    "choices": [{"message": {"content": "Quán yên tĩnh."}}],
                    "usage": {"prompt_tokens": 2, "completion_tokens": 4},
                },
            )
        )
        async with httpx.AsyncClient(transport=transport) as http:
            model = Fallback(Retry(primary, attempts=2, delay=0), OpenAIChat(http, "key", "gpt"))
            async with aclosing(sse(Agent(model, ToolRegistry(), output_chain()))) as events:
                assert [event async for event in events] == [
                    frame("delta", {"text": "Quán yên tĩnh."}),
                    frame("done", {"usage": {"promptTokens": 2, "completionTokens": 4, "totalTokens": 6}}),
                ]
        assert len(primary.requests) == 2

    asyncio.run(run())
