"""Render the biggest positive contributions with evidence from the ranking inputs."""

from typing import Literal

from app.recommendations.scoring import Scored

Locale = Literal["vi", "en"]


def reason_copy(row: Scored, locale: Locale) -> tuple[list[str], str]:
    features = row.features
    place = features.place
    english = locale == "en"
    evidence: dict[str, tuple[str, str]] = {}
    if features.evidence:
        aspect = features.evidence[0]
        n = aspect.positive_reviews
        evidence["aspect"] = (
            f"{n} positive {'review' if n == 1 else 'reviews'} about {aspect.label}"
            if english
            else f"{n} bài đánh giá tích cực về {aspect.label}",
            f"{n} positive {'review' if n == 1 else 'reviews'}" if english else f"{n} đánh giá tốt",
        )
    if features.semantic >= 0.5:
        evidence["semantic"] = (
            "Reviews mention things you care about" if english else "Nội dung đánh giá gần với gu của bạn",
            "Fits your taste" if english else "Gần với gu bạn",
        )
    count = place.review_count if place.visible_review_count is None else place.visible_review_count
    reviews = f"{count} {'review' if count == 1 else 'reviews'}" if english else f"{count} lượt đánh giá"
    if place.visible_review_count is None:
        if place.rating is not None and place.review_count:
            evidence["quality"] = (f"{place.rating:g}/5 {'from' if english else 'từ'} {reviews}", reviews)
        if place.review_count <= 3:
            evidence["novelty"] = (f"{'Explore' if english else 'Gợi ý khám phá'} · {reviews}", reviews)
    if place.distance_meters is not None and features.distance > 0:
        meters = place.distance_meters
        evidence["distance"] = (
            f"{meters} m away" if english else f"Cách bạn {meters} m",
            f"{meters} m away" if english else f"Cách {meters} m",
        )
    if place.friend_count:
        # BR-09: distinct unblocked friends who published PUBLIC reviews; counts only, no identity or quotes.
        n = place.friend_count
        evidence["friends"] = (
            f"{n} {'friend rates' if n == 1 else 'friends rate'} it highly"
            if english
            else f"{n} người bạn đánh giá cao",
            f"{n} {'friend likes' if n == 1 else 'friends like'} it" if english else f"{n} bạn khen",
        )
    keys = sorted(evidence, key=lambda key: -row.contributions[key])
    if keys:
        return [evidence[key][0] for key in keys[:3]], evidence[keys[0]][1]
    return [f"{count} visible {'review' if count == 1 else 'reviews'}" if english else f"{reviews} có thể xem"], reviews
