"""Tools · Command contract and registry.

Bước 1: Expose registered metadata and match turn intents.
Bước 2: Prepare and validate model arguments against the command schema.
Bước 3: Execute with caller context and return bounded facts.
"""

import json
import re
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel, ConfigDict, ValidationError

from app.errors import DataUnavailableError
from app.facts import TurnFacts
from app.llm.base import ToolCall, ToolSpec
from app.tools.nearby import Coordinates
from app.tools.presentation import ResultView


class Arguments(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


@dataclass
class ToolResult(TurnFacts):
    """The facts a Command returns. Presenting them is the view's job."""

    @property
    def view(self) -> ResultView:
        return ResultView(self)


@dataclass(frozen=True)
class ToolContext:
    caller: str
    # NFR-06 / NFR-15: per-turn location stays outside Command arguments, results and model messages.
    location: Coordinates | None = field(default=None, repr=False)
    location_denied: bool = False
    question: str = field(default="", repr=False)

    @property
    def missing_location_error(self) -> str:
        return "LOCATION_UNAVAILABLE" if self.location_denied else "LOCATION_REQUIRED"


class Command[A: Arguments]:
    name: str
    description: str
    status: tuple[str, str]
    guidance: str
    intent: re.Pattern[str] | None = None
    arguments: type[A]

    @property
    def spec(self) -> ToolSpec:
        return ToolSpec(self.name, self.description, self.arguments.model_json_schema(by_alias=True))

    def prepare_arguments(self, raw: Any, question: str) -> Any:
        return raw

    async def run(self, context: ToolContext, arguments: A) -> ToolResult:
        raise NotImplementedError


class ToolRegistry:
    def __init__(self, *commands: Command[Any]) -> None:
        self._commands = {command.name: command for command in commands}

    @property
    def specs(self) -> list[ToolSpec]:
        return [command.spec for command in self._commands.values()]

    @property
    def guidance(self) -> str:
        return "\n".join(f"- {command.name}: {command.guidance}" for command in self._commands.values())

    def matching(self, folded_question: str) -> tuple[str, ...]:
        return tuple(
            command.name
            for command in self._commands.values()
            if command.intent and command.intent.search(folded_question)
        )

    def status(self, name: str, vietnamese: bool = True) -> str | None:
        command = self._commands.get(name)
        return command.status[0 if vietnamese else 1] if command else None

    async def execute(self, call: ToolCall, context: ToolContext) -> ToolResult:
        command = self._commands.get(call.name)
        if command is None:
            return ToolResult(error="UNKNOWN_TOOL")
        try:
            raw = json.loads(call.arguments) if isinstance(call.arguments, str) else call.arguments
            args = command.arguments.model_validate(command.prepare_arguments(raw, context.question))
        except ValidationError as failure:
            return ToolResult(error="INVALID_TOOL_ARGUMENTS", argument_issue=_argument_issue(command, failure))
        except ValueError:
            return ToolResult(
                error="INVALID_TOOL_ARGUMENTS", argument_issue={"field": "arguments", "allowed": "JSON object"}
            )
        try:
            return await command.run(context, args)
        except DataUnavailableError:
            return ToolResult(error="TOOL_DATA_UNAVAILABLE")


def _argument_issue(command: Command[Any], failure: ValidationError) -> dict[str, Any]:
    # BR-09 / NFR-15: report schema fields and constraints only. Error inputs can include private data.
    error = failure.errors(include_input=False, include_context=False, include_url=False)[0]
    schema = command.spec.parameters
    names = []
    for part in error["loc"]:
        if isinstance(part, int):
            schema = schema.get("items", {})
            names.append(str(part))
        elif part in schema.get("properties", {}):
            schema = schema["properties"][part]
            names.append(part)
        else:
            return {"field": ".".join(names) or "arguments", "allowedFields": list(schema.get("properties", {}))}
    allowed = {key: value for key, value in schema.items() if key not in ("title", "default")}
    return {"field": ".".join(names) or "arguments", "allowed": allowed or "JSON object"}
