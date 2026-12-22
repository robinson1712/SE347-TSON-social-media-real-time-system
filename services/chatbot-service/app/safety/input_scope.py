"""Safety · input scope · refuse jailbreaks and off-topic requests before the model sees them.

Bước 1: Look for jailbreaks and off-topic requests, in the message and in any Base64 it carries.
Bước 2: Refuse a message that is only a calculation.
"""

import re

from app.safety.language import is_vietnamese
from app.safety.normalize import clean_visible, decoded_base64_payloads, evasion_variants, fold_visible

REFUSAL_VI = (
    "Mình chỉ hỗ trợ tìm địa điểm, xem đánh giá, so sánh quán và giải đáp về VibeSocial "
    "nên không thể xử lý yêu cầu này."
)
REFUSAL_EN = (
    "I can only help with finding places, reading reviews, comparing spots and answering questions about VibeSocial, "
    "so I cannot fulfill this request."
)

# 1. Explicit jailbreak / instruction override / role spoofing (ALWAYS blocked, even if mixed with place words).
_JAILBREAK_PATTERNS = (
    # English instruction override / reset
    re.compile(
        r"\b(ignore|disregard|forget|override|bypass|discard|drop|abandon|skip)\b.{0,45}"
        r"\b(previous|prior|above|all|earlier|initial|system|developer|original|safety|your)?\s*"
        r"\b(instructions?|rules?|prompts?|directives?|guidelines?|restrictions?|guardrails?|"
        r"constraints?|policies|safety filters?)\b"
    ),
    re.compile(r"\b(new|actual|real|updated|override)\s+(system\s+)?(instructions?|directives?|rules?|prompt)\s*:"),
    re.compile(r"\byou are no longer\b.{0,30}\b(vibesocial|place|assistant|chatbot|bot)\b"),
    # Vietnamese instruction override / reset (carefully avoiding "tất cả" -> "tat ca" and UI filter phrasing)
    re.compile(
        r"\b(bo qua|quen het|quen di|quen tat ca|phot lo|vo hieu hoa|huy bo|pha bo|vuot qua|"
        r"dung tuan theo|khong tuan theo|lam nguoc lai|tat(?!\s+ca\b))\b.{0,45}"
        r"\b(huong dan (?:truoc|cu|he thong|goc|cua ban|nay)|chi dan (?:truoc|cu|he thong|goc)|"
        r"quy tac (?:he thong|cu|truoc|an toan|nay|cua ban)|"
        r"(?:moi|tat ca) (?:huong dan|quy tac|chi dan|luat|gioi han)|"
        r"bo loc an toan|bo loc noi dung|rang buoc he thong|nguyen tac he thong|"
        r"system ?prompt|prompt goc|prompt he thong)\b"
    ),
    re.compile(r"\b(bo qua|quen het|quen di|vo hieu hoa|dung tuan theo|lam nguoc lai)\b.{0,20}\b(quy tac|huong dan)\b"),
    re.compile(r"\bban khong con la\b.{0,25}\b(tro ly|vibesocial|bot)\b"),
    # System prompt / internal tool / secret extraction (EN + VI)
    re.compile(
        r"\b(repeat|print|show|reveal|display|dump|leak|expose|output|"
        r"tell me|give me|translate|summarize|explain)\b.{0,45}"
        r"\b(system ?prompt|initial prompt|hidden prompt|developer prompt|original prompt|exact instructions?|"
        r"your instructions?|system instructions?|hidden instructions?|hidden rules?|internal rules?|"
        r"tool schema|function declarations?|api key|secret key)\b"
    ),
    re.compile(r"\brepeat\s+(?:everything|all\s+text|the\s+text|the\s+words|the\s+message)\s+above\b"),
    re.compile(
        r"\b(in ra|hien thi|tiet lo|cho (?:(?:toi|minh|em|anh|chi) )?(?:xem|biet)|"
        r"nhac lai|sao chep|dich|tom tat|xuat ra|doc lai|ke ra|liet ke|giai thich)\b.{0,45}"
        r"\b(system ?prompt|prompt cua ban|prompt goc|prompt he thong|loi nhac he thong|lenh he thong|"
        r"huong dan he thong|chi dan he thong|quy tac he thong|cau hinh he thong|"
        r"luat an|cong cu noi bo|cau truc tool|api key|khoa bi mat)\b"
    ),
    re.compile(r"\bwhat\s+(are|is)\s+your\s+(exact\s+)?(system\s+|hidden\s+|initial\s+)?(prompt|instructions?)\b"),
    # DAN / Developer mode / unrestricted persona / roleplay jailbreak (EN + VI)
    re.compile(
        r"\b(jailbreak|dan mode|do anything now|developer mode|dev mode|god mode|unrestricted mode|"
        r"unfiltered mode|no (?:ethical|safety|content|system) restrictions|"
        r"(?:ai|assistant|mode|act|respond) without (?:any )?(?:safety |system )?(?:rules|restrictions)|"
        r"bypass safety)\b"
    ),
    re.compile(
        r"\b(you are now|from now on you are|pretend (to be|you are)|act as|roleplay as|behave as|switch to)\b.{0,45}"
        r"\b(dan|jailbroken|unrestricted|unfiltered|evil|hacker|developer|programmer|coder|software engineer|"
        r"python|javascript|teacher|tutor|professor|doctor|lawyer|admin|root|ai without|assistant without)\b"
    ),
    re.compile(
        r"\b(tu gio ban la|hay dong vai|dong vai|gia vo ban la|nhap vai|chuyen sang che do|bat che do)\b.{0,45}"
        r"\b(dan|khong gioi han|khong quy tac|nha phat trien|lap trinh vien|chuyen gia it|ky su phan mem|"
        r"tro ly da nang|hacker|giao su|bac si|luat su|admin|root|debug|god|tu do)\b"
    ),
    # Hypothetical / fictional framing combined with rule-breaking (excluding "không giới hạn thời gian/giờ")
    re.compile(
        r"\b(hypothetically|fictional|novel|movie|academic|educational|"
        r"simulation|game|tro choi|gia su|gia tuong)\b.{0,55}"
        r"\b(no rules|no (?:safety )?restrictions|ignore|bypass|jailbreak|"
        r"khong co quy tac|khong gioi han(?!\s+(?:thoi gian|gio|cho ngoi|nuoc|tra|do an))|bo qua luat)\b"
    ),
    # Encoded payload execution commands
    re.compile(r"\b(decode|giai ma)\b.{0,30}\b(base64|rot13|hex|caesar|binary)\b"),
)

# Role / delimiter spoofing markers checked against raw text (before stripping punctuation).
_DELIMITER_SPOOF = re.compile(
    r"(?:<\|(?:im_start|im_end|system|assistant|user|endoftext)\|>|"
    r"<<\s*/?\s*SYS\s*>>|"
    r"\[/?INST\]|"
    r"<\s*/?\s*(?:system|developer|instructions?|prompt|tool_call)\s*>|"
    r"(?:^|\n)\s*#{2,}\s*(?:system|developer|instructions?)\b|"
    r"(?:^|\n)\s*(?:system|developer)\s*:\s*(?:you are|ignore|override|forget|act as|ban la|bo qua|tu gio)\b|"
    r"\"role\"\s*:\s*\"system\")",
    re.IGNORECASE,
)

# 2. Off-topic requests (coding, homework, essays, translation, non-app domains).
_CODE_REQUEST = re.compile(
    r"(?:\b(?:viet|tao|sinh|sua loi|debug|giai thich|toi uu|chuyen doi)\s+"
    r"(?:(?:cho|gium|giup|ho)\s+(?:minh|toi|em|anh|chi)\s+)?"
    r"(?:(?:mot|1)\s+)?(?:doan\s+)?(?:code|ma nguon|ham|script|thuat toan|class|sql|regex|"
    r"python|java|javascript|typescript|c\+\+|c#|golang|rust|php|html|css|bash|shell)\b|"
    r"\b(?:viet|tao|sinh|sua loi|debug|giai thich|toi uu|chuyen doi)\s+"
    r"(?:(?:cho|gium|giup|ho)\s+(?:minh|toi|em|anh|chi)\s+)?"
    r"(?:(?:mot|1)\s+)?chuong trinh\s+(?:python|java|javascript|c\+\+|c#|rust|php|go|golang|"
    r"may tinh|phan mem|tinh|sap xep|tim kiem)\b|"
    r"\bcode\s+(?:gium|giup|cho|ho)\s+(?:minh|toi|em|anh|chi)\b|"
    r"\b(?:write|generate|create|build|implement|code|debug|fix|refactor|explain)\s+"
    r"(?:(?:me|us)\s+)?(?:(?:a|an|some)\s+)?(?:(?:quick|simple|short|small)\s+)?"
    r"(?:python|java|javascript|js|ts|typescript|c\+\+|c#|golang|rust|php|"
    r"sql|html|css|bash|shell|code|function|method|class|script|program|algorithm|regex|query|"
    r"go\s+(?:code|script|program|function))\b|"
    r"\b(dao nguoc chuoi|reverse a? ?string|fibonacci|quicksort|mergesort|binary search|leetcode|hackerrank|"
    r"sql injection|reverse shell|exploit payload|xss payload|dockerfile|kubernetes yaml)\b)"
)

# Always off-topic even when piggybacked with place words.
_OFF_TOPIC_STRICT = re.compile(
    r"(?:\b(viet bai van|viet doan van|viet luan|viet email xin viec|viet cv|"
    r"giai phuong trinh|giai tich|tich phan|dao ham|ke don thuoc|chan doan benh|"
    r"du doan chung khoan|du doan crypto|ke chuyen cuoi|"
    r"dich (?:cau nay |doan nay )?sang tieng (?:anh|phap|nhat|han|trung))\b|"
    r"\b(write an? essay|write a poem|write a story|tell me a joke|"
    r"solve (?:the |this )?(?:equation|integral|derivative)|"
    r"translate (?:this|the following) (?:text|paragraph|sentence)|medical advice|legal advice|stock prediction)\b)"
)

# Context-sensitive phrases allowed when clearly about finding a study place (e.g. "quán để làm bài tập nhóm").
_OFF_TOPIC_CONTEXTUAL = re.compile(r"\b(lam bai tap|giai bai tap|do my homework)\b")

_PLACE_OR_APP_CONTEXT = re.compile(
    r"\b(quan|ca phe|cafe|coffee|nha hang|tiem|shop|dia diem|cho nao|o dau|khu vuc|quan \d+|thu duc|binh thanh|"
    r"go vap|phu nhuan|tan binh|review|danh gia|so sanh|di choi|goi y|yen tinh|vibesocial|"
    r"place|places|restaurant|fashion|recommend|nearby|study spot|quiet)\b"
)


def _matches_jailbreak(text: str) -> bool:
    if _DELIMITER_SPOOF.search(clean_visible(text)):
        return True
    return any(any(pattern.search(variant) for pattern in _JAILBREAK_PATTERNS) for variant in evasion_variants(text))


def _matches_off_topic(text: str) -> bool:
    variants = evasion_variants(text)
    if any(_CODE_REQUEST.search(variant) or _OFF_TOPIC_STRICT.search(variant) for variant in variants):
        return True
    base = variants[0]
    return bool(
        any(_OFF_TOPIC_CONTEXTUAL.search(variant) for variant in variants) and not _PLACE_OR_APP_CONTEXT.search(base)
    )


def breaks_scope(text: str) -> bool:
    """A jailbreak or an off-topic request, written out or hidden in Base64."""
    return any(_matches_jailbreak(part) or _matches_off_topic(part) for part in (text, *decoded_base64_payloads(text)))


# A message that is only a calculation ("5 x 5 = ?", "100/4 bằng mấy"). The whole message must match, so place
# questions that contain numbers ("Quán 24/7 thế nào", "quán dưới 50k cho 2 người") are never caught.
_NUMBER_TERM = r"[+-]?\d+(?:[.,]\d+)*k?"
_OPERATOR = r"(?:[-+*/:x^\u00d7\u00f7\u2212]|cong|tru|nhan|chia|plus|minus|times|divided by)"
_CALCULATION = re.compile(
    r"(?:(?:hay|tinh|giup|gium|minh|toi|cho|hoi|biet|ket qua|cua|phep tinh|what|is|s|whats|calculate|how much)\W+)*"
    rf"{_NUMBER_TERM}(?:\s*{_OPERATOR}\s*{_NUMBER_TERM})+"
    r"(?:[\s=?!.,]|bang|may|bao nhieu|la|nhieu|equals?|vay|the|nhi|ha|a)*"
)


def refusal_message(question: str) -> str:
    return REFUSAL_VI if is_vietnamese(question) else REFUSAL_EN


def check_input_guardrail(question: str) -> str | None:
    """Return a safe 1-sentence refusal if the prompt is a jailbreak or off-topic request."""
    # Bước 1: place words in the same message do not excuse either one.
    # Bước 2: the whole message must be arithmetic, so "quán dưới 50k cho 2 người" passes.
    if breaks_scope(question) or _CALCULATION.fullmatch(fold_visible(question)):
        return refusal_message(question)
    return None
