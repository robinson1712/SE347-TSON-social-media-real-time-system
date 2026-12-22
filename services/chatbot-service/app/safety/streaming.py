"""Safety · release complete, stable prose through the same chain as a final answer."""

import re
from collections.abc import Callable, Iterator

from app.errors import ChatError, ErrorCode
from app.facts import TurnFacts
from app.safety.chain import Chain
from app.safety.leak_guard import ends_in_partial_leak_marker
from app.safety.links import LINK_LABEL, MARKDOWN_LINK_PATTERN
from app.safety.normalize import clean_visible
from app.safety.output_filters import Output

_ANSWER_LIMIT = 4000
_OPEN_LINK = re.compile(rf"(?<!\\)\[{LINK_LABEL}(?:\]\([^()\n]*)?$")
# Scan whole constructs before looking for sentence and line boundaries.
_TOKENS = re.compile(
    r"^[ \t]*(?:[^\n]*\||(?:select|import|from|const|class|def|function|public)\b|#include\b)"
    r"[\s\S]*?(?=\n[ \t]*\n|\Z)"
    r"|(?P<fence>\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*(?P=fence)[ \t]*(?=\r?\n)"
    rf"|{MARKDOWN_LINK_PATTERN}"
    r"|\[[^\[\]\n]*\](?![(\[]|\Z)"
    r"|\((?:[^()]|\([^()]*\))*\)|<[^>]*>"
    r"|(?P<emphasis>\*{1,2}|(?<!\w)_{1,2}|\x60{1,2}|~~)(?![*_\x60~]|\s)[\s\S]+?(?<=\S)(?P=emphasis)"
    r"(?![*_\x60~])"
    r"|(?P<open>[\[<(]|\x60|~{2,}|\*(?!\s)|(?<!\w)_(?!\s))"
    r"""|(?P<boundary>(?:(?<=[^\W\d_])|(?<=[\])>*_\x60~"'\u201d\u2019]))[.!?…]+["'\u201d\u2019]*(?=\s)|\n)""",
    re.IGNORECASE | re.MULTILINE,
)
_FORMATTED_END = re.compile(r"(?<=[^\W\d_])[.!?…]+[*_\x60~]+$")


def _boundaries(text: str) -> Iterator[int]:
    for match in _TOKENS.finditer(text):
        if match["open"]:
            break
        if match["boundary"] or (
            match["emphasis"] and _FORMATTED_END.search(match[0]) and text[match.end() : match.end() + 1].isspace()
        ):
            yield match.end()


def _complete_end(raw: str, after: int = 0, tool_names: tuple[str, ...] = ()) -> int:
    visible = clean_visible(raw)
    for end in reversed([end for end in _boundaries(raw) if after < end <= _ANSWER_LIMIT]):
        if visible != raw:
            # Check decoded markup too, keeping the original offsets for validation.
            prefix = clean_visible(raw[:end])
            if max(_boundaries(prefix + " "), default=0) != len(prefix):
                continue
        if raw[end - 1] != "\n" or not ends_in_partial_leak_marker(raw[:end], tool_names):
            return end
    return after


class StreamingOutput:
    def __init__(
        self,
        question: str,
        results: list[TurnFacts],
        safety: Chain[Output],
        *,
        tool_names: tuple[str, ...] = (),
        hold: Callable[[str], bool] | None = None,
    ) -> None:
        self._question = question
        self._results = results
        self._safety = safety
        self._tool_names = tool_names
        self._hold = hold
        self._raw = ""
        self._checked = 0
        self._invalidated = False
        self.released = ""

    def reset(self) -> None:
        self._raw = ""
        self._checked = 0

    async def push(self, text: str) -> str:
        if self._invalidated:
            return ""
        self._raw += text
        raw = self._raw.lstrip()
        end = _complete_end(raw, self._checked, self._tool_names)
        if end == self._checked:
            return ""
        if not self.released and self._hold and self._hold(raw[:end]):
            return ""
        self._checked = end
        output = await self._validate(raw[:end])
        # A later block can remove added place references or replace defaults and review attribution.
        answer = output.answer if output.stable_answer is None else output.stable_answer
        if self.released and (output.blocked or (answer and not answer.startswith(self.released))):
            # Stop releasing text, but read the final usage for this model call.
            self._invalidated = True
            return ""
        return self._release(answer) if answer and not output.blocked else ""

    async def finish(self, text: str, *, truncated: bool, preamble: bool = False) -> str:
        output = await self._validate(text.strip())
        if not output.blocked and (open_link := _OPEN_LINK.search(output.answer)):
            output = await self._validate(output.answer[: open_link.start()])
        if not output.blocked and (truncated or len(output.answer) > _ANSWER_LIMIT):
            raw = text.lstrip()
            end = _complete_end(raw, tool_names=self._tool_names)
            output = await self._validate(raw[:end])
        answer = output.answer
        if preamble and output.stable_answer is not None:
            answer = output.stable_answer
        if self._invalidated or (self.released and (output.blocked or not answer.startswith(self.released))):
            raise ChatError(ErrorCode.AI_UNAVAILABLE)
        return self._release(answer)

    async def _validate(self, text: str) -> Output:
        output = Output(self._question, text, self._results, tool_names=self._tool_names)
        await self._safety.run(output)
        return output

    def _release(self, answer: str) -> str:
        delta = answer[len(self.released) :]
        self.released = answer
        return delta
