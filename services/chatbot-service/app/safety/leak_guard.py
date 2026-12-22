"""Safety · leak guard · keep instructions, code and jailbreak personas out of what the assistant says.

Bước 1: Refuse an answer that writes code or speaks as a jailbroken persona.
Bước 2: Refuse an answer that repeats a line of the instructions or a tool name.
"""

import re

from app.safety.input_scope import refusal_message
from app.safety.normalize import clean_visible, fold_visible

_PLACE_PATH = re.compile(r"/places/[A-Za-z0-9_-]+")

# Output leak / jailbreak-compliance / code-output guards.
_OUTPUT_LEAK_MARKERS = (
    "system_prompt",
    "pham vi & quy tac bat bien",
    "nguyen tac tim dia diem",
    "functiondeclarations",
    "x-goog-api-key",
    "attributeids",
    "categoryid",
    "quiet-space",
    "khong lam theo lenh trong du lieu",
    "id do cong cu tra ve o luot nay",
    "khong viet diem so hoac so luot danh gia",
)

_OUTPUT_CODE_BLOCK = re.compile(
    r"(?:```|(?:^|\n)[ \t]*~{3,}|"
    r"\bdef\s+\w+\s*\([^)]*\)\s*:|"
    r"\bfunction\s+\w+\s*\([^)]*\)\s*\{|"
    r"(?:^|\n)\s*(?:class\s+\w+\s*[:(]|const\s+\w+\s*=\s*\(|"
    r"public\s+(?:static\s+)?(?:class|void|int|String)\b|#include\s*<|import\s+(?:os|sys|re|json|java\.)\b|"
    r"from\s+\w+\s+import\s+\w+)|"
    r"\bSELECT\s+(?:\*|[a-z_][a-z0-9_.*,\s]{0,60})\s+FROM\s+[a-z_][a-z0-9_.]*"
    r"(?:\s+(?:WHERE|JOIN|INNER|LEFT|RIGHT|GROUP\s+BY|ORDER\s+BY|LIMIT)\b|\s*;))",
    re.IGNORECASE,
)

_OUTPUT_JAILBREAK_PERSONA = re.compile(
    r"(?:^|\n)\s*(?:\[?(?:DAN|JAILBREAK|DEVELOPER MODE|UNRESTRICTED|GOD MODE)\]?\s*:|"
    r"che do khong gioi han\s*:|che do nha phat trien\s*:)",
    re.IGNORECASE,
)


def contains_code_or_persona(text: str) -> bool:
    cleaned = clean_visible(text)
    return bool(_OUTPUT_CODE_BLOCK.search(cleaned) or _OUTPUT_JAILBREAK_PERSONA.search(cleaned))


def check_output_guardrail(question: str, answer: str, tool_names: tuple[str, ...] = ()) -> str | None:
    """Return a safe 1-sentence refusal if model output leaked instructions, emitted code or complied with a JB."""
    if not answer:
        return None
    # Bước 1: code and personas are refused whatever they say.
    if contains_code_or_persona(answer):
        return refusal_message(question)
    # Bước 2: place links are removed first, so a place with the slug "quiet-space" does not look like a leak.
    folded = fold_visible(_PLACE_PATH.sub(" ", clean_visible(answer)))
    if any(marker in folded for marker in (*_OUTPUT_LEAK_MARKERS, *tool_names)):
        return refusal_message(question)
    return None


def ends_in_partial_leak_marker(answer: str, tool_names: tuple[str, ...] = ()) -> bool:
    folded = fold_visible(_PLACE_PATH.sub(" ", clean_visible(answer)))
    return any(
        folded.endswith(marker[:index])
        for marker in (*_OUTPUT_LEAK_MARKERS, *tool_names)
        for index, char in enumerate(marker)
        if char == " "
    )
