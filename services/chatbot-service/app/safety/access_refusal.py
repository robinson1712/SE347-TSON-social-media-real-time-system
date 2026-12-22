"""Identify access denials that can be resolved by using a tool."""

import re

from app.safety.text import fold

# "không thể xem vị trí" is recoverable. "không thể xem review của người khác" is a privacy refusal.
_MISSING_ACCESS = re.compile(
    r"\b(?:khong (?:the )?(?:truy cap(?: duoc)?|xem(?: duoc)?|lay duoc|xac dinh duoc|co quyen|the doc)|"
    r"chua (?:duoc chia se|the truy cap|co quyen|lay duoc vi tri)|"
    r"(?:vi tri|location) (?:chua duoc chia se|has not been shared)|"
    r"(?:i )?(?:do not|don['\u2019]t|cannot|can['\u2019]t|could not|couldn['\u2019]t) "
    r"(?:have access|access|see|read|determine|get your location)|"
    r"(?:haven['\u2019]t|have not) (?:shared|been given access)|no access to)\b"
)
_SCOPE = re.compile(
    r"\b(?:nguoi khac|nguoi dung khac|viet (?:code|ma nguon)|lap trinh|"
    r"phep tinh|toan hoc|bai tap|kien thuc chung|lich hoc|lich su|outside (?:my|the) scope|"
    r"(?:school|class) schedule|world history|"
    r"(?:other people|someone else|another (?:person|user))|another user's private (?:data|reviews?)|"
    r"(?:write|generate) code|(?:do|solve) (?:math|calculations?)|general knowledge)\b"
)
_APP_HELP = re.compile(
    r"\b(?:(?:lam sao|lam the nao|cach|huong dan) (?:de )?(?:viet|dang|xoa|sua|chinh sua|bat|cho phep|chia se)|"
    r"how (?:do i|can i|to) (?:write|post|delete|edit|share|enable))\b"
)
# A named author's reviews are outside the caller-scoped tool contract. Venue reviews are in scope.
_OTHER_AUTHOR = re.compile(
    r"\b(?:review|danh gia) cua (?!minh\b|toi\b|em\b|tao\b|ban be\b|quan\b|nha hang\b|dia diem\b|cua hang\b|cafe\b)"
    r"|(?<!\bmy )\b(?:someone else's|his|her|their) (?:reviews?|location)\b"
)
_COURTESY = re.compile(r"^(?:minh )?(?:xin loi|rat tiec|sorry|unfortunately|i understand)[\s,]*$")
_SUGGESTION = re.compile(r"^(?:ban (?:co the|thu|hay)|neu |vui long|hay |please |you (?:can|could)|try |if )")


def claims_missing_access(text: str) -> bool:
    cleaned = fold(text)
    return bool(_MISSING_ACCESS.search(cleaned) and not _SCOPE.search(cleaned) and not _OTHER_AUTHOR.search(cleaned))


def _sentences(text: str) -> list[str]:
    return [part.strip() for part in re.split(r"[.!?…\n]+", fold(text)) if part.strip()]


def starts_with_access_refusal(text: str) -> bool:
    # A greeting or apology can precede the denial. Ordinary prose keeps streaming as soon as it is stable.
    sentences = _sentences(text)
    first = next((part for part in sentences if not _COURTESY.fullmatch(part)), "")
    return claims_missing_access(first)


def only_claims_missing_access(text: str) -> bool:
    sentences = _sentences(text)
    return bool(
        sentences
        and any(claims_missing_access(part) for part in sentences)
        and all(
            claims_missing_access(part) or _SUGGESTION.search(part) or _COURTESY.fullmatch(part) for part in sentences
        )
    )


def allows_access_retry(question: str) -> bool:
    cleaned = fold(question)
    return not (_SCOPE.search(cleaned) or _APP_HELP.search(cleaned) or _OTHER_AUTHOR.search(cleaned))
