"""Safety · output Chain of Responsibility · validate the answer before SSE deltas."""

import re
from dataclasses import dataclass

from app.facts import PlaceFacts, TurnFacts
from app.safety.attribution import review_attribution
from app.safety.chain import Handler
from app.safety.language import is_vietnamese
from app.safety.leak_guard import check_output_guardrail
from app.safety.links import clean_label, clean_links, linked_paths, place_name_pattern, place_reference
from app.safety.numbers import grounded_answer, verify_numbers
from app.safety.text import fold, remaining_follow_up, visible_prose

_NO_MATCH = re.compile(
    r"\b(?:(?:chua|khong) (?:tim thay|tim duoc|co (?:du )?(?:thong tin|du lieu|quan nao|dia diem nao))|"
    r"(?:chua|khong) (?:ho tro|co (?:\w+ ){1,8}?(?:nao|trong he thong|trong du lieu))|"
    r"(?:not support(?:ed)?|only (?:help|support)s?)|"
    r"no (?:matching )?(?:places|cafes|results|information|data)|"
    r"(?:couldn['\u2019]t|could not|can['\u2019]t|didn['\u2019]t|did not) find|"
    r"(?:don['\u2019]t|do not) have (?:any |enough )?(?:information|data))\b"
)


def _reports_no_match(answer: str) -> bool:
    return bool(_NO_MATCH.search(fold(visible_prose(answer))))


@dataclass
class Output:
    question: str
    answer: str
    results: list[TurnFacts]
    tool_names: tuple[str, ...] = ()
    blocked: bool = False
    stable_answer: str | None = None

    @property
    def places(self) -> list[PlaceFacts]:
        return list({place.place_id: place for result in self.results for place in result.places}.values())


class ScopeAndLeakGuard(Handler[Output]):
    async def handle(self, context: Output) -> None:
        if (refusal := check_output_guardrail(context.question, context.answer, context.tool_names)) is not None:
            context.answer = refusal
            context.blocked = True


class PlaceLinks(Handler[Output]):
    async def handle(self, context: Output) -> None:
        # IDs in client history and guessed slugs grant no link permission this turn.
        context.answer = clean_links(context.answer, {place.link for place in context.places})


class GroundedNumbers(Handler[Output]):
    async def handle(self, context: Output) -> None:
        if context.blocked:
            return
        places = context.places
        vietnamese = is_vietnamese(context.question)
        own = [result for result in context.results if result.own_reviews is not None]
        reviews = [review for result in own for review in result.own_reviews or []]
        if own and not reviews and all(result.empty_reason == "NO_OWN_REVIEWS" for result in own):
            context.stable_answer = ""
            context.answer = "Bạn chưa có đánh giá nào phù hợp." if vietnamese else "You have no matching reviews."
            return
        answer, lost_context = verify_numbers(context.question, context.answer, places, own_reviews=reviews)
        has_prose = any(char.isalnum() for char in answer)
        if has_prose and (not lost_context or _reports_no_match(answer)):
            context.answer = answer
        else:
            comparison = next(
                (result.places for result in reversed(context.results) if result.kind == "comparison"), []
            )
            no_match = _reports_no_match(context.answer)
            fallback_places = [] if no_match else comparison or places[:6]
            context.stable_answer = ""
            if reviews:
                links = {place.place_id: place.link for place in places}
                rows = []
                for review in reviews:
                    name = clean_label(review.place_name or "") or (
                        "Địa điểm không còn thông tin" if vietnamese else "Unavailable place"
                    )
                    if review.place_id in links:
                        name = place_reference(links[review.place_id], name)
                    if review.score is not None:
                        name += (
                            f" · bạn chấm {review.score} sao" if vietnamese else f" · you rated it {review.score} stars"
                        )
                    rows.append(name)
                context.answer = "\n".join(rows)
            else:
                context.answer = grounded_answer(fallback_places, vietnamese=vietnamese)
            if lost_context and (follow_up := remaining_follow_up(answer)):
                context.answer += "\n\n" + follow_up


class PlaceMentions(Handler[Output]):
    async def handle(self, context: Output) -> None:
        if context.blocked:
            return
        # A place mention can disappear during numeric filtering, so check the remaining answer.
        places = context.places
        if not places:
            return
        links = linked_paths(context.answer)
        if any(place.link in links for place in places):
            return
        names = [clean_label(place.name) for place in places]
        if place_name_pattern(names).search(" ".join(context.answer.split())):
            return
        # Unnamed recommendations can use returned places. An explicit no-match answer says those results did not help.
        if _reports_no_match(context.answer):
            return

        vietnamese = is_vietnamese(context.question)
        default_name = "Địa điểm" if vietnamese else "Place"
        references = [
            place_reference(place.link, name or default_name) for place, name in zip(places[:6], names[:6], strict=True)
        ]
        if context.stable_answer is None:
            context.stable_answer = context.answer
        heading = "Địa điểm: " if vietnamese else "Places: "
        context.answer += "\n\n" + heading + ", ".join(references)


class ReviewAttribution(Handler[Output]):
    async def handle(self, context: Output) -> None:
        if context.blocked:
            return
        if (answer := review_attribution(context.question, context.results)) is not None:
            context.stable_answer = ""
            context.answer = answer
