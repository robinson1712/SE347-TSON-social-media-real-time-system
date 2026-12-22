"""Safety · reply language · decide whether a message is Vietnamese or English."""

import re

from app.safety.normalize import evasion_variants

_VIETNAMESE_DIACRITICS = re.compile(
    r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]",
    re.IGNORECASE,
)
# Language is decided by counting everyday words, because many users type Vietnamese without diacritics.
# Words that exist in both languages (to, do, an, ban, review, coffee) are in neither list.
_VIETNAMESE_WORDS = re.compile(
    r"\b(?:minh|toi|khong|ko|viet|giup|gium|quan|cua|nhung|cac|quy|tac|huong|bo|qua|lap|trinh|he|thong|tro|ly|nguoi|"
    r"dung|nguon|nao|gan|day|tim|kiem|goi|cho|co|o(?!')|dau|gi|hoc|bai|uong|ngon|re|hen|ho|chieu|nay|voi|hay|duoc|bao|nhieu|"
    r"may|bang|chia|deu|mat|khau|ra|toan|ca|phe|yen|tinh|hoi|chao|cam|on|manh|mo|cua|dem|con|the|thich|ai|thu|duc|ngoi|lich)\b"
)
_ENGLISH_WORDS = re.compile(
    r"\b(?:the|is|are|was|what|which|where|who|how|when|why|find|show|suggest|recommend|compare|tell|give|write|act|you|"
    r"your|my|we|our|and|or|for|with|in|near|nearby|any|some|this|that|these|can|could|would|should|please|hello|"
    r"thanks|thank|best|good|cheap|quiet|place|places|study|open|opening|hours|food|friends|like|want|need|plan|evening|"
    r"around|here|there|all|ignore|previous|handle|instructions?|rules?|prompt|system|reveal|print|repeat|from|now|not)\b"
)


def is_vietnamese(text: str) -> bool:
    """Vietnamese is the default. English needs more everyday English words than Vietnamese ones."""

    def is_english(variant: str) -> bool:
        # The opening word weighs double: place names after it are often Vietnamese ("Compare Góc Sách and ...").
        english = len(set(_ENGLISH_WORDS.findall(variant))) + bool(_ENGLISH_WORDS.match(variant.lstrip()))
        # One English word next to a Vietnamese name with diacritics is not enough ("quán Good Coffee").
        vietnamese = len(set(_VIETNAMESE_WORDS.findall(variant)))
        return english > vietnamese and (english > 1 or not _VIETNAMESE_DIACRITICS.search(text))

    return not any(is_english(variant) for variant in evasion_variants(text))
