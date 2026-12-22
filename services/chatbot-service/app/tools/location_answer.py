"""Tools · location view · write the location answer on the server, so the model cannot claim it has no access."""

from app.facts import PlaceFacts, TurnFacts
from app.intents import wants_places_too
from app.safety.links import clean_label, place_reference
from app.safety.text import fold
from app.tools.presentation import ResultView


class LocationView(ResultView):
    def __init__(self, facts: TurnFacts, area_name: str | None) -> None:
        super().__init__(facts)
        self._area_name = area_name

    def shows_event(self, *, standalone: bool) -> bool:
        # Next to a search, the nearby places would mix with the ones the user asked for.
        return standalone

    def server_answer(self, vietnamese: bool, question: str) -> str | None:
        if wants_places_too(fold(question)):
            return None
        return location_answer(self._facts.places, self._area_name, vietnamese=vietnamese)


def _distance(meters: int, *, vietnamese: bool) -> str:
    # 150 -> "150 m", 1,250 -> "1,3 km" in Vietnamese and "1.3 km" in English.
    if meters < 1000:
        return f"{meters} m"
    kilometers = f"{meters / 1000:.1f}"
    return f"{kilometers.replace('.', ',') if vietnamese else kilometers} km"


def location_answer(places: list[PlaceFacts], area_name: str | None, *, vietnamese: bool) -> str:
    if not places:
        return (
            "Mình đã lấy được vị trí của bạn, nhưng ứng dụng chưa có địa điểm nào trong vòng 30 km quanh đó."
            if vietnamese
            else "I have your location, but the app has no places within 30 km of it yet."
        )
    nearest = places[0]
    place = place_reference(nearest.link, clean_label(nearest.name))
    distance = _distance(nearest.distance_meters or 0, vietnamese=vietnamese)
    if area_name is None:
        return (
            f"Mình đã lấy được vị trí của bạn. Địa điểm gần nhất trong ứng dụng là {place}, cách bạn khoảng "
            f"{distance}, nên mình chưa xác định được bạn đang ở khu vực nào."
            if vietnamese
            else f"I have your location. The nearest place in the app is {place}, about {distance} away, "
            "so I can't tell which area you are in."
        )
    area = clean_label(area_name)
    return (
        f"Bạn đang ở khoảng khu vực {area}, cách {place} khoảng {distance}. Mình đoán khu vực theo địa điểm gần nhất "
        "trong ứng dụng, không phải địa chỉ chính xác. Bạn muốn tìm quán quanh đây không?"
        if vietnamese
        else f"You are around {area}, about {distance} from {place}. I estimate the area from the nearest place in the "
        "app, so it is not an exact address. Would you like places nearby?"
    )
