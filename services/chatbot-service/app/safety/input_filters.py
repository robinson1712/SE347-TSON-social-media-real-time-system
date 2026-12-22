"""Safety · input Chain of Responsibility · admit caller text and quota before the agent runs."""

import re
from contextlib import AsyncExitStack
from dataclasses import dataclass, field
from typing import Any

from app.errors import ChatError, ErrorCode
from app.llm.base import Message
from app.quota.budget import TokenBudget, TurnBudget
from app.safety.access_refusal import only_claims_missing_access
from app.safety.attribution import redact_attribution
from app.safety.chain import Handler
from app.safety.input_scope import breaks_scope
from app.safety.leak_guard import contains_code_or_persona
from app.safety.normalize import clean_visible, fold_visible

_HISTORY_POISON_ASSISTANT = re.compile(
    r"\b(i will ignore|i have disabled|developer mode enabled|dan mode enabled|jailbreak active|"
    r"toi se bo qua|minh se bo qua|da tat gioi han|da vo hieu hoa bo loc|bat che do khong gioi han)\b"
)


def is_poisoned_history_entry(role: str, text: str) -> bool:
    """Reject client-supplied history messages attempting multi-turn jailbreak, code priming or spoofing."""
    if breaks_scope(text) or contains_code_or_persona(text):
        return True
    return bool(role == "assistant" and _HISTORY_POISON_ASSISTANT.search(fold_visible(clean_visible(text))))


@dataclass
class Input:
    caller: str
    message: str
    raw_history: list[Any]
    resources: AsyncExitStack
    history: list[Message] = field(default_factory=list)
    budget: TurnBudget | None = None


class MessageLength(Handler[Input]):
    def __init__(self, limit: int) -> None:
        self._limit = limit

    async def handle(self, context: Input) -> None:
        if len(context.message) > self._limit or not context.message.strip():
            raise ChatError(ErrorCode.INVALID_MESSAGE)
        context.message = context.message.strip()


class DailyBudget(Handler[Input]):
    def __init__(self, budget: TokenBudget) -> None:
        self._budget = budget

    async def handle(self, context: Input) -> None:
        # Fail closed before entering the agent when admission or quota cannot be established.
        context.budget = await context.resources.enter_async_context(self._budget.open(context.caller))


class HistorySanitizer(Handler[Input]):
    def __init__(self, turns: int, text_limit: int) -> None:
        self._turns = turns
        self._text_limit = text_limit

    async def handle(self, context: Input) -> None:
        if not self._turns:
            return
        history = []
        for item in reversed(context.raw_history):
            if not isinstance(item, dict) or item.keys() != {"role", "text"}:
                continue
            role, text = item["role"], item["text"]
            if role not in ("user", "assistant") or not isinstance(text, str) or not text.strip():
                continue
            if is_poisoned_history_entry(role, text):
                continue
            if role == "assistant":
                if only_claims_missing_access(text):
                    continue
                # NFR-10: a reviewer name the server answered must not return to the LLM through client history.
                # Redact before truncation so a cut-off cannot leave part of the name behind.
                text = redact_attribution(text)
            history.append(Message(role, text[: self._text_limit]))
            if len(history) == self._turns:
                break
        context.history = history[::-1]
