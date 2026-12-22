"""Safety · numeric grounding · verify claims and rebuild answers from visible place facts."""

import re
from decimal import Decimal

from app.facts import OwnReview, PlaceFacts
from app.safety.links import BARE_URL, clean_label, place_name_pattern, place_reference
from app.safety.text import line_body_start, remove_empty_sections, sentences, visible_prose

# Match grouped thousands before ordinary decimals, with an optional decimal part in the other style.
_NUMBER = re.compile(
    r"[+\-\N{MINUS SIGN}]?(?:"
    r"(?P<dot_grouped>\d{1,3}(?:\.\d{3})+(?:,\d+)?)(?!\d)|"
    r"(?P<comma_grouped>\d{1,3}(?:,\d{3})+(?:\.\d+)?)(?!\d)|"
    r"\d+(?:[.,]\d+)?)"
)
_DISTANCE_TOLERANCE_METERS = 50
# Matches "1,2 km" or "300m". Skips non-distance units.
_DISTANCE = re.compile(rf"(?P<amount>{_NUMBER.pattern})\s*(?P<unit>km|m)\b", re.IGNORECASE)
# Matches "sao" or "reviews". Skips "km".
_SCORE_UNIT = r"(?:điểm|sao|lượt|rating|score|stars?|reviews?)"
# Matches "24/7" and "rating 4/5". Skips "4/5 stars" so it stays a numeric claim.
_SLASH_NOTATION = re.compile(
    rf"(?P<score>\b{_SCORE_UNIT}\b[: \t]+)?\b\d+/\d+\b(?![ \t]*{_SCORE_UNIT}\b)",
    re.IGNORECASE,
)
# Matches "bạn chấm Mây 5 sao" or "you rated it 5 stars". Skips "Mây có 5 sao" and other reviewers' scores.
_OWN_SCORE = re.compile(
    r"\b(?:bạn (?:đã )?(?:chấm|đánh giá|cho)|you (?:rated|gave))\b"
    r"[^.!?;\n]{0,320}?(?P<score>[+-]?\d+(?:[.,]\d+)?(?:\s*/\s*\d+)?)\s*(?:sao|stars?)\b",
    re.IGNORECASE,
)


def _parse_decimal(raw: str) -> Decimal:
    token = raw.replace("\N{MINUS SIGN}", "-")
    if re.fullmatch(r"[+\-]?\d{1,3}(?:\.\d{3})+(?:,\d+)?", token):
        token = token.replace(".", "")
    elif re.fullmatch(r"[+\-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?", token):
        token = token.replace(",", "")
    return Decimal(token.replace(",", "."))


def _numbers(text: str) -> set[Decimal]:
    numbers = set()
    for match in _NUMBER.finditer(text):
        token = match[0].replace("\N{MINUS SIGN}", "-")
        if match["dot_grouped"]:
            token = token.replace(".", "")
        elif match["comma_grouped"]:
            token = token.replace(",", "")
        numbers.add(Decimal(token.replace(",", ".")))
    return numbers


def _check_prose(text: str, allowed: set[Decimal], place_names: re.Pattern[str], distances: set[int] | None) -> bool:
    # Navigation, returned names and ordinary slash notation do not make numeric claims.
    prose = place_names.sub(" ", " ".join(BARE_URL.sub(" ", text).split()))
    prose = _SLASH_NOTATION.sub(lambda token: token[0] if token["score"] else " ", prose)
    if distances is not None:
        for match in _DISTANCE.finditer(prose):
            meters = _parse_decimal(match["amount"]) * (1000 if match["unit"].lower() == "km" else 1)
            # Payload distances are rounded to 50 m, so accept prose such as "1,3 km" for 1350 m.
            if all(abs(meters - known) > _DISTANCE_TOLERANCE_METERS for known in distances):
                return False
        prose = _DISTANCE.sub(" ", prose)
    return _numbers(prose) <= allowed


def _segments(sentence: str, mentions: list[re.Pattern[str]]) -> list[tuple[int | None, str]]:
    """Split a sentence at place mentions; each piece belongs to the place mentioned at its start.

    Text before the first mention belongs to that first place, because Vietnamese often puts the facts first:
    "Với 4,6 sao và 24 review, quán Mây..." states Mây's rating. A sentence with no mention has no owner (None).
    The rule errs on the safe side: a correct sentence that names its facts before a second place
    ("Mây yên tĩnh, còn với 4,6 sao Lá...") is dropped and the grounded answer takes over.
    """
    found: list[tuple[int, int, int]] = []  # (start, end, place index)
    for index, pattern in enumerate(mentions):
        found.extend((match.start(), match.end(), index) for match in pattern.finditer(sentence))
    # Earlier and longer matches win, so "Cafe" inside "Cafe Xanh" does not open a second segment.
    found.sort(key=lambda item: (item[0], -(item[1] - item[0])))
    owners: list[tuple[int, int]] = []  # (start, place index), same-place neighbours merged
    last_end = 0
    for start, end, index in found:
        if start < last_end:
            continue
        last_end = end
        if not owners or owners[-1][1] != index:
            owners.append((start, index))

    if not owners:
        return [(None, sentence)]
    segments: list[tuple[int | None, str]] = [(owners[0][1], sentence[: owners[0][0]])]
    for position, (start, index) in enumerate(owners):
        stop = owners[position + 1][0] if position + 1 < len(owners) else len(sentence)
        segments.append((index, sentence[start:stop]))
    return segments


def _filter_numbered_sentences(
    line: str,
    allowed: set[Decimal],
    place_names: re.Pattern[str],
    mentions: list[re.Pattern[str]],
    allowed_for_place: list[set[Decimal]],
    distances: dict[int | None, set[int]],
    own_reviews: list[OwnReview],
) -> str:
    body_start = line_body_start(line)
    kept = []
    for sentence in sentences(line[body_start:]):
        prose = _mask_own_score(sentence, own_reviews, mentions)
        if prose is None:
            continue
        # Every segment must pass; one swapped fact drops the whole sentence, like any unverified number.
        if all(
            _check_prose(
                text,
                allowed if index is None else allowed_for_place[index],
                place_names,
                distances.get(index),
            )
            for index, text in _segments(prose, mentions)
        ):
            kept.append(sentence)
    content = "".join(kept).strip()
    if not content.strip(" \t*_~`#:"):
        return ""
    return line[:body_start] + content


def _mask_own_score(sentence: str, reviews: list[OwnReview], public_mentions: list[re.Pattern[str]]) -> str | None:
    if not reviews or not (match := _OWN_SCORE.search(sentence)):
        return sentence
    # BR-09: An own score only grounds an explicit claim about its review's place.
    public = sum(bool(pattern.search(sentence)) for pattern in public_mentions)
    names = [
        review
        for review in reviews
        if review.place_name and place_name_pattern([clean_label(review.place_name)]).search(sentence)
    ]
    score = match["score"].replace(",", ".")
    if "/" in score:
        score, maximum = (part.strip() for part in score.split("/"))
        if maximum != "5":
            return None
    if public > 1 or len({review.place_id for review in names}) != 1:
        return None
    if not any(review.score == Decimal(score) for review in names):
        return None
    start, end = match.span("score")
    return sentence[:start] + " " + sentence[end:]


def _format_average(score: float, *, vietnamese: bool = True) -> str:
    average = f"{score:.1f}".removesuffix(".0")
    return average.replace(".", ",") if vietnamese else average


def grounded_answer(places: list[PlaceFacts], *, vietnamese: bool) -> str:
    if not places:
        if vietnamese:
            return "Mình chưa có dữ liệu địa điểm để xác nhận. Bạn muốn tìm theo tên hay khu vực nào?"
        return "I don't have enough place data to confirm. Would you like to search by name or area?"
    rows = []
    for place in places:
        if vietnamese:
            rating = f"{place.rating:g} sao".replace(".", ",") if place.rating is not None else "chưa có điểm"
            count = f"{place.review_count} lượt đánh giá"
        else:
            rating = f"{place.rating:g} stars" if place.rating is not None else "unrated"
            count = f"{place.review_count} {'review' if place.review_count == 1 else 'reviews'}"
        facts = [f"{rating}, {count}"]
        address = ", ".join(
            part for segment in clean_label(place.address or "").split(",") if (part := segment.strip())
        )
        if address:
            facts.append(address)
        averages = [
            f"{name} {_format_average(item.average_score, vietnamese=vietnamese)}"
            for item in place.attributes
            if (name := clean_label(item.name))
        ]
        if averages:
            facts.append(", ".join(averages))
        name = clean_label(place.name) or ("Địa điểm" if vietnamese else "Place")
        rows.append(place_reference(place.link, name) + " · " + " · ".join(facts))
    return "\n".join(rows)


def _place_facts(place: PlaceFacts) -> set[Decimal]:
    """Official ratings and attribute averages for one place."""
    facts = {Decimal(place.review_count)}
    if place.rating is not None:
        facts.add(Decimal(str(place.rating)))
    for attribute in place.attributes:
        facts.update(_numbers(_format_average(attribute.average_score)))
    return facts


def _shared_numbers(question: str, places: list[PlaceFacts]) -> set[Decimal]:
    """Numbers any place may be next to: the question, prices, house numbers and districts."""
    allowed = _numbers(question)
    for place in places:
        allowed.update(_numbers(place.price_level or ""))
        # Catalog house numbers and districts are verified facts too.
        allowed.update(_numbers(place.name))
        allowed.update(_numbers(place.address or ""))
        if place.area is not None:
            allowed.update(_numbers(place.area.name or ""))
    return allowed


def _mention_pattern(place: PlaceFacts) -> re.Pattern[str]:
    # A place is mentioned by its name (word-boundary rule shared with place_name_pattern) or by its link.
    name = place_name_pattern([clean_label(place.name)]).pattern
    link = rf"(?<![\w/-]){re.escape(place.link)}(?![\w-])"
    return re.compile(f"{name}|{link}", re.IGNORECASE)


def verify_numbers(
    question: str, original_answer: str, places: list[PlaceFacts], *, own_reviews: list[OwnReview] | None = None
) -> tuple[str, bool]:
    shared = _shared_numbers(question, places)
    facts = [_place_facts(place) for place in places]
    allowed = shared.union(*facts)
    # Reviewer case: "A 4 sao, 20 lượt" with A=4,5/10 and B=4/20 uses only numbers that exist, but B's. Inside the
    # text that follows a mention of place X, another place's facts are not allowed unless X has them too or they
    # are shared numbers (question numbers stay allowed on purpose: the user said them).
    allowed_for_place = [
        allowed - (set().union(*facts[:i], *facts[i + 1 :]) - own - shared) for i, own in enumerate(facts)
    ]
    mentions = [_mention_pattern(place) for place in places]
    nearby_distances = {place.distance_meters for place in places if place.distance_meters is not None}
    distances: dict[int | None, set[int]] = {}
    if nearby_distances:
        distances[None] = nearby_distances
        for index, place in enumerate(places):
            distances[index] = {place.distance_meters} if place.distance_meters is not None else set()
    numbered_names = [clean_label(place.name) for place in places if _NUMBER.search(place.name)]
    place_names = place_name_pattern(numbered_names)
    lines = [
        _filter_numbered_sentences(
            line, allowed, place_names, mentions, allowed_for_place, distances, own_reviews or []
        )
        for line in original_answer.splitlines()
    ]
    answer = remove_empty_sections(lines)
    original_prose = visible_prose(original_answer)
    kept_prose = visible_prose(answer)
    names = place_name_pattern([clean_label(place.name) for place in places])
    # A surviving invitation cannot stand in for the place facts removed by numeric filtering.
    lost_context = len(kept_prose) < len(original_prose) and (
        len(kept_prose) * 2 < len(original_prose) or (bool(places) and not names.search(kept_prose))
    )
    return answer, lost_context
