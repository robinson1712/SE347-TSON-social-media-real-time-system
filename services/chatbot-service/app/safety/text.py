"""Safety · prose boundaries · preserve Markdown while verifying the model answer."""

import re
import unicodedata

from app.safety.links import LINK_OR_URL, MARKDOWN_LINK_PATTERN

# Matches "# " in "# Heading" or "1. " in "1. Item". Skips plain "Heading".
_LINE_PREFIX = re.compile(r"^[ \t]*(?:(?P<heading>#{1,6})|[-+*]|\d+[.)])(?:[ \t]+|$)")
# Matches "**Highlights:**" as a full line. Skips "Highlights".
_SECTION_TITLE = re.compile(r"(?:\*\*.+:\*\*|__.+:__|[^*_].+:)")
# Matches "**Cafe!**" and "[Cafe](/places/cafe)". Skips "* Cafe".
_INLINE_MARKDOWN = re.compile(rf"{MARKDOWN_LINK_PATTERN}|(?P<marker>\*\*|__|`+|\*|_)(?=\S).+?(?<=\S)(?P=marker)")
# Matches punctuation in “Nice!” including the closing quote. Skips "Nice".
_SENTENCE_END = r"""[.!?…]+["'”\u2019)\]]*"""
# Matches "!" at the end of "Nice!". Skips the inner "!" in "Nice! Quiet".
_INLINE_END = re.compile(rf"{_SENTENCE_END}$")
# Matches "Quiet." in "Quiet. Nice". Skips a line of only spaces.
_SENTENCE = re.compile(rf"\s*\S.*?(?:{_SENTENCE_END}[*_`]*(?=\s|$)|$)")
# Matches folded "ban co muon". Skips "quan rat yen tinh".
_FOLLOW_UP = re.compile(r"\b(?:neu ban|ban (?:co )?muon|cho minh biet|minh co the tim them)\b")
# Matches "**" in "**Cafe**". Skips the single "*" in "*Cafe*".
_INLINE_FORMAT_MARKER = re.compile(r"\*\*|__|`+")


def fold(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text.casefold().replace("đ", "d"))
    return "".join(char for char in folded if not unicodedata.combining(char))


def _mask_inline_markdown(match: re.Match[str]) -> str:
    # Keep offsets for slicing the original line. A formatted span stays whole when a sentence is removed.
    if (marker := match["marker"]) and (end := _INLINE_END.search(match[0][: -len(marker)])):
        return "x" * end.start() + match[0][end.start() :]
    return "x" * len(match[0])


def line_body_start(line: str) -> int:
    prefix = _LINE_PREFIX.match(line)
    return prefix.end() if prefix else len(line) - len(line.lstrip(" \t"))


def sentences(body: str) -> list[str]:
    scan = _INLINE_MARKDOWN.sub(_mask_inline_markdown, body)
    return [body[match.start() : match.end()] for match in _SENTENCE.finditer(scan)]


def remove_empty_sections(lines: list[str]) -> str:
    kept = []
    following = ""
    # Walk backward so an empty child section does not keep its parent heading alive.
    for line in reversed(lines):
        if not line:
            if kept and kept[-1]:
                kept.append("")
            continue
        prefix = _LINE_PREFIX.match(line)
        heading = prefix and prefix["heading"]
        body = line[prefix.end() :] if prefix else line
        next_prefix = _LINE_PREFIX.match(following)
        next_heading = next_prefix and next_prefix["heading"]
        if heading:
            if not following or (next_heading and len(next_heading) <= len(heading)):
                continue
        elif _SECTION_TITLE.fullmatch(body.strip()):
            indent = len(line) - len(line.lstrip())
            next_indent = len(following) - len(following.lstrip())
            if not following or next_heading or (prefix and next_indent <= indent):
                continue
        kept.append(line)
        following = line
    return "\n".join(reversed(kept)).strip("\n")


def visible_prose(text: str) -> str:
    # URL lengths and Markdown headings must not decide whether most of the answer survived.
    lines = []
    for line in text.splitlines():
        prefix = _LINE_PREFIX.match(line)
        body = line[line_body_start(line) :]
        if (prefix and prefix["heading"]) or _SECTION_TITLE.fullmatch(body):
            continue
        body = LINK_OR_URL.sub(lambda match: match["label"] or "", body)
        lines.append(_INLINE_FORMAT_MARKER.sub("", body))
    return " ".join(" ".join(lines).split())


def remaining_follow_up(answer: str) -> str:
    return " ".join(
        sentence.strip()
        for line in answer.splitlines()
        for sentence in sentences(line[line_body_start(line) :])
        if sentence.rstrip(" \t\"'”\u2019)*_`").endswith("?") or _FOLLOW_UP.search(fold(sentence))
    )
