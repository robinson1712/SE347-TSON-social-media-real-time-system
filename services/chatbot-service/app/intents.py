"""Intents · every phrase list that decides what a message is asking for.

Each function answers one question about a folded message (`safety.text.fold`: lower case, no accents). The lists
share the building blocks below, but stay apart where a word must count for one question and not for another.
"""

import re

# "mình/tôi/em" are how the user names themself. Some lists also accept the casual "tao".
_ME = r"(?:minh|toi|em)"
_ME_OR_TAO = r"(?:minh|toi|em|tao)"
# Asking for suggestions, as opposed to asking to list or read something.
_SUGGEST = r"goi y|de xuat|suggest|recommend"

# ---------- Where the user is ----------

# "dạo gần đây" and an opening "mới gần đây" are times. "quán mới gần đây" is still a place.
_NEAR = (
    rf"\b(?:(?<!\bdao )(?<!^moi )gan (?:day|toi|minh|em|cho minh|vi tri)|quanh (?:day|minh|toi|cho)|sat cho {_ME}|"
    r"(?:quan|cho|shop|ca phe|cafe|nha hang|cua hang) gan nhat|"
    rf"(?:lay|xem|check|ktra) vi tri(?! (?:cua (?!minh\b|toi\b|em\b)|quan\b|nha hang\b))|"
    r"(?:dung|ngoi|o) (?:ngay )?(?:o )?(?:day|cho nay)|(?:dinh vi|gps)(?! cua quan\b)|"
    rf"vi tri (?:hien tai|cua {_ME})|near(?:by| me)|around (?:me|here)|(?:my|current) location)\b"
)
# "quán gần đây" is a place. "dạo gần đây mình bận" and "review gần đây nhất" are times.
_RECENTLY = re.compile(rf"\bdao gan day\b|^moi gan day\b|\bgan day,? (?:nhat|{_ME})\b|(?:review|danh gia) gan day\b")
# Words that make a near-me message a search for places. Wider than _FIND: it includes the kinds of place.
_PLACES = (
    r"\b(?:goi y|tim|kiem|quan|dia diem|cho nao|ca phe|cafe|coffee|nha hang|cua hang|"
    r"find|suggest|recommend|eat|restaurants?|places?|cafes?|shops?|malls?)\b"
)
# Words that turn "where am I" into a search. Narrower than _PLACES: "quán nào" counts, a bare "quán" does not.
_FIND = rf"\b(?:{_SUGGEST}|tim|kiem|cho nao|quan (?:\w+ )?nao|shop nao|find|new places?)\b"
_WHERE_AM_I = (
    rf"{_ME_OR_TAO} (?:dang )?(?:dung |ngoi )?o (?:dau|quan nao|khu nao|khu vuc nao)|"
    r"(?:lay|xem|kiem tra|ktra|xac dinh|check) (?:\w+ ){0,4}vi tri(?: hien tai)?"
    rf"(?: (?:cua )?{_ME})?(?! (?:cua|quan|nha hang|dia diem)\b)|"
    r"where am i|what (?:area|district) am i in|(?:get|check|show|find) my (?:current )?location"
)


def mentions_surroundings(folded: str) -> bool:
    """Did the user ask about places around them?

    Yes: "quan gan minh". No: "review gan day nhat".
    """
    return re.search(_NEAR, _RECENTLY.sub(" ", folded)) is not None


def nearby_search_intent() -> re.Pattern[str]:
    """Must the first step search around the user?

    Yes: "tim quan gan day". No: "lay vi tri cua minh" (no kind of place), "dao gan day minh hay di quan nao" (a time).
    """
    return re.compile(rf"^(?=.*{_NEAR}).*{_PLACES}")


def current_location_intent() -> re.Pattern[str]:
    """Must the first step tell the user where they are?

    Yes: "minh dang o dau". No: "vi tri cua quan La Viet" (no personal anchor; a search uses the search tool).
    """
    return re.compile(rf"^(?!.*{_FIND}.*(?:quan|dia diem|places?|cafes?|shops?)).*\b(?:{_WHERE_AM_I})\b")


# Words that ask for more than the location itself. Unlike _FIND it has eating and buying verbs.
_MORE_THAN_LOCATION = re.compile(
    r"\b(tim|goi y|an|uong|mua|ca phe|cafe|coffee|nha hang|cua hang|shop|"
    r"find (?!my (?:current )?location)|search|suggest|eat|drink|buy|restaurants?|stores?|malls?)\b"
)


def wants_places_too(folded: str) -> bool:
    """After telling the location, must the model go on to search?

    Yes: "lay vi tri cua minh, tim quan". No: "minh dang o dau".
    """
    return _MORE_THAN_LOCATION.search(folded) is not None


# ---------- The user's own reviews ----------

_OWN_REVIEWS = (
    rf"(?:review|danh gia)(?: cu| hien tai| gan day| moi nhat)? cua {_ME_OR_TAO}|"
    rf"{_ME_OR_TAO} (?:(?:da|tung|moi) )+(?:review|danh gia|cham)|"
    rf"(?:review|danh gia) (?:gan day nhat |moi nhat )?{_ME} (?:da |tung )*viet|"
    r"(?<!\w )my (?:own |recent |latest |low )?reviews?|"
    r"(?:show|read|get|list|see|check) (?:me )?my (?:own |recent |latest |low )?reviews|"
    r"(?:places|which places|what places) (?:did i|i have|i) (?:review|rate)"
)
# A list cannot answer these: the model has to read the reviews and then do something with them.
_BEYOND_A_LIST = re.compile(
    rf"\b(?:so sanh|{_SUGGEST}|tim|tom tat|tong ket|nhan xet chung|compare|find|summari[sz]e|summary)\b"
)


def own_reviews_intent() -> re.Pattern[str]:
    """Must the first step read the user's own reviews?

    Yes: "review cua minh". No: "xem review cua minh roi goi y quan" (it wants places too).
    """
    return re.compile(rf"^(?!.*\b(?:{_SUGGEST})\b).*?\b(?:{_OWN_REVIEWS})\b")


def reviews_need_the_model(folded: str) -> bool:
    """Is the plain list of reviews not enough?

    Yes: "tom tat review cua minh". No: "cho xem review cua minh".
    """
    return _BEYOND_A_LIST.search(folded) is not None


# ---------- Features the assistant does not have ----------

_UNSUPPORTED = (
    # Itineraries. Matches "lên lịch trình chiều nay" and "plan a day out". Skips "lên lịch học thi".
    re.compile(
        r"\b(?:lich trinh|lich di choi|itinerar(?:y|ies)|"
        r"(?:len|lap|xep|sap xep|tao) (?:\w+ ){0,3}?(?:lich|ke hoach|plan|keo|chuong trinh) "
        r"(?:\w+ ){0,2}?di (?:choi|an|uong|ca phe)|"
        r"(?:plan|make|build|suggest) (?:me |us )?(?:an? |the |my |our )?"
        r"(?:(?:half|full)[- ]day )?(?:outing|day out))\b"
    ),
    # Personal taste. Matches "gợi ý quán hợp gu mình". Skips "quán hợp để học" and "gửi mình địa chỉ".
    re.compile(
        r"\b(?:(?:hop|dung|theo) (?:voi )?(?:gu|so thich)|"
        rf"(?:gu|so thich) (?:cua )?{_ME}|"
        rf"{_ME} (?:thuong|hay) thich (?:gi\b|(?:kieu|loai) (?:\w+ ){{0,3}}?nao)|"
        rf"dua (?:vao|tren|theo) (?:\w+ ){{0,2}}(?:review|danh gia) (?:cua )?{_ME}|"
        r"my (?:taste|preferences)|based on my reviews|what (?:kind of places )?do i (?:usually )?like)\b"
    ),
    # Friends' opinions. Matches "bạn bè mình chấm cao quán nào". Skips "quán để đi chơi với bạn bè".
    re.compile(
        rf"\b(?:ban be (?:(?:cua )?{_ME} )?(?:(?:da|hay|thuong|tung|dang) )?"
        r"(?:cham|danh gia|review|khen|ghe|thich (?=quan|cho|dia diem|an o dau|di dau))|"
        r"(?:review|danh gia) (?:cua )?ban be|"
        r"friends (?:(?:have|highly) )?(?:rated|reviewed|liked|like|recommended|recommend|loved|love)|"
        r"(?:rated|reviewed|liked|recommended) by (?:my )?friends)\b"
    ),
)


def asks_for_unsupported_feature(folded: str) -> bool:
    """Is it a taste-based pick, a friend's opinion or an itinerary?

    Yes: "goi y quan hop gu minh". No: "quan hop de hoc".
    """
    return any(pattern.search(folded) for pattern in _UNSUPPORTED)
