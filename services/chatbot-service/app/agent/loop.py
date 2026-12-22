"""Agent · orchestration · run one bounded place-discovery turn.

Bước 1: Refuse off-topic and unsupported requests, then assemble the system instructions and history.
Bước 2: Check the budget, call the model and validate its streamed prose.
Bước 3: Execute the requested Commands and emit their statuses.
Bước 4: Complete a standalone answer or pass the tool results back to the model, then repeat from Bước 2.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import aclosing
from dataclasses import dataclass, field

from anyio import CancelScope

from app.agent.events import ProgressEvent
from app.agent.prompts import system_prompt
from app.llm.base import ChatModel, Message, ProviderError, Reply, StreamState, ToolCall
from app.quota.budget import TurnBudget
from app.safety.access_refusal import allows_access_retry, starts_with_access_refusal
from app.safety.chain import Chain
from app.safety.input_scope import check_input_guardrail
from app.safety.language import is_vietnamese
from app.safety.leak_guard import check_output_guardrail
from app.safety.output_filters import Output
from app.safety.streaming import StreamingOutput
from app.safety.text import fold
from app.safety.unsupported import unsupported_answer
from app.tools.base import ToolContext, ToolRegistry, ToolResult
from app.tools.nearby import Coordinates

MAX_STEPS = 4
MAX_CALLS_PER_STEP = 4


@dataclass
class _Turn:
    """What one turn accumulates between model steps."""

    question: str
    vietnamese: bool
    context: ToolContext
    messages: list[Message]
    tool_names: tuple[str, ...]
    results: list[ToolResult] = field(default_factory=list)
    argument_attempts: dict[str, int] = field(default_factory=dict)
    reply: Reply | None = None
    # A blank line goes before the next text once a step has already said something.
    separator: str = ""

    def say(self, text: str) -> str:
        spoken, self.separator = self.separator + text, ""
        return spoken

    def checked(self, answer: str) -> str:
        """A server-written answer passes the same leak guard as the model's prose."""
        return check_output_guardrail(self.question, answer, self.tool_names) or answer


class Agent:
    def __init__(self, model: ChatModel, tools: ToolRegistry, safety: Chain[Output]) -> None:
        self._model = model
        self._tools = tools
        self._safety = safety

    async def run(
        self,
        caller: str,
        question: str,
        history: list[Message],
        budget: TurnBudget,
        *,
        location: Coordinates | None = None,
        location_denied: bool = False,
    ) -> AsyncIterator[ProgressEvent | str]:
        # Bước 1: Nothing reaches the model for a request the assistant refuses.
        if (refusal := check_input_guardrail(question) or unsupported_answer(question)) is not None:
            yield refusal
            return
        context = ToolContext(caller, location, location_denied=location_denied, question=question)
        turn = self._start(context, history)
        for step in range(MAX_STEPS + 1):
            # Bước 2: Stream the model's prose. A reply without tool calls ends the turn.
            async with aclosing(self._ask_model(turn, step, budget)) as texts:
                async for text in texts:
                    yield text
            message = turn.reply.message
            if not message.calls:
                return

            # Bước 3: Announce the tools, then run them in parallel. Results keep the order of the calls.
            turn.messages.append(message)
            calls = message.calls[:MAX_CALLS_PER_STEP]
            for call in calls:
                if status := self._tools.status(call.name, turn.vietnamese):
                    yield ProgressEvent("status", {"message": status})
            completed = await self._execute_tools(calls, turn.context, turn.argument_attempts)
            if any(result.error == "LOCATION_REQUIRED" for result in completed):
                yield ProgressEvent("location_required", {})
                return

            # Bước 4: Verified data or permission state may answer without another model call.
            if (answer := self._direct_answer(turn, message.calls, completed)) is not None:
                for item in answer:
                    yield item
                return
            for event in self._pass_back(turn, message.calls, completed):
                yield event

    def _start(self, context: ToolContext, history: list[Message]) -> _Turn:
        question = context.question
        vietnamese = is_vietnamese(question)
        prompt = system_prompt(
            vietnamese=vietnamese, guidance=self._tools.guidance, has_location=context.location is not None
        )
        messages = [Message("system", prompt), *history, Message("user", question)]
        tool_names = tuple(spec.name for spec in self._tools.specs)
        return _Turn(question, vietnamese, context, messages, tool_names)

    async def _ask_model(self, turn: _Turn, step: int, budget: TurnBudget) -> AsyncIterator[str]:
        """Bước 2: one model step, asked a second time when the first reply only denies access.

        Yields validated prose as it becomes stable and leaves the reply in ``turn.reply``.
        """
        # A previous model step may have spent the remaining allowance.
        budget.check()
        # The last call offers no tools, and a tool with two failed attempts is no longer offered.
        specs = [spec for spec in self._tools.specs if turn.argument_attempts.get(spec.name, 0) < 2]
        specs = specs if step < MAX_STEPS else []
        may_retry_access = step == 0 and allows_access_retry(turn.question)
        choice = (self._tools.matching(fold(turn.question)) or None) if may_retry_access else None
        guard_access = may_retry_access and bool(turn.tool_names)
        while True:
            state = StreamState()
            output = StreamingOutput(
                turn.question,
                turn.results,
                self._safety,
                tool_names=turn.tool_names,
                hold=starts_with_access_refusal if guard_access else None,
            )
            async with aclosing(self._model.stream(turn.messages, specs, state, choice=choice)) as stream:
                async for event in stream:
                    if isinstance(event, Reply):
                        reply = event
                        break
                    if event is None:
                        output.reset()
                    elif delta := await output.push(event):
                        state.released = True
                        yield turn.say(delta)
                else:
                    raise ProviderError("AI stream ended without a reply")

            budget.usage += reply.usage
            message = reply.message
            denied_access = (
                guard_access and not state.released and not message.calls and starts_with_access_refusal(message.text)
            )
            if not denied_access:
                break
            # Discard the first access denial and spend at most one extra model call, under the same budget.
            budget.check()
            choice = turn.tool_names
            guard_access = False
        if message.calls and step == MAX_STEPS:
            raise ProviderError("AI returned unexpected function calls")
        # Prose before a tool call is shown only if part of it has already streamed.
        if (not message.calls or state.released) and (
            delta := await output.finish(
                message.text, truncated=reply.finish_reason == "MAX_TOKENS", preamble=bool(message.calls)
            )
        ):
            yield turn.say(delta)
        if state.released:
            turn.separator = "\n\n"
        turn.reply = reply

    async def _execute_tools(
        self, calls: tuple[ToolCall, ...], context: ToolContext, argument_attempts: dict[str, int]
    ) -> list[ToolResult]:
        async def execute(call: ToolCall) -> ToolResult:
            if argument_attempts.get(call.name, 0) >= 2:
                return ToolResult(error="TOOL_ARGUMENT_RETRY_EXHAUSTED")
            return await self._tools.execute(call, context)

        tasks = [asyncio.create_task(execute(call)) for call in calls]
        try:
            # Gather preserves call order for Gemini's grouped function responses.
            return await asyncio.gather(*tasks)
        except BaseException:
            for task in tasks:
                if not task.done():
                    task.cancel()
            with CancelScope(shield=True):
                await asyncio.gather(*tasks, return_exceptions=True)
            raise

    def _direct_answer(
        self, turn: _Turn, requested: tuple[ToolCall, ...], completed: list[ToolResult]
    ) -> list[ProgressEvent | str] | None:
        """Bước 4: the card and the server-written answer, or None when the model has to continue."""
        standalone = len(requested) == 1
        if not (standalone or all(result.error == "LOCATION_UNAVAILABLE" for result in completed)):
            return None
        result = completed[0]
        if not (answer := result.view.server_answer(turn.vietnamese, turn.question)):
            return None
        card = []
        if result.view.shows_event(standalone=standalone):
            card = [ProgressEvent(result.kind, result.view.event_payload())]
        return [*card, turn.say(turn.checked(answer))]

    def _pass_back(
        self, turn: _Turn, requested: tuple[ToolCall, ...], completed: list[ToolResult]
    ) -> list[ProgressEvent]:
        """Bước 4: give every call its result, keep the successful facts and return the cards to show."""
        skipped = [ToolResult(error="TOO_MANY_TOOL_CALLS") for _ in requested[len(completed) :]]
        events, invalid_names = [], set()
        for call, result in zip(requested, [*completed, *skipped], strict=True):
            turn.messages.append(Message("tool", result.view.model_text(), tool_call=call))
            if result.error is None:
                turn.results.append(result)
            if result.view.shows_event(standalone=False):
                events.append(ProgressEvent(result.kind, result.view.event_payload()))
            if result.argument_issue is not None:
                invalid_names.add(call.name)
        # Parallel invalid calls count as one failed step. Give their tool one subsequent repair step.
        for name in invalid_names:
            turn.argument_attempts[name] = turn.argument_attempts.get(name, 0) + 1
        return events
