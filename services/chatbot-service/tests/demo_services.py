"""Fixed catalog and reviews for the demo acceptance suite and live evaluation."""

import httpx

from tests.conftest import OTHER, PLACE, AppServices, backend_place
from tests.test_my_reviews_api import review

ORIGIN = {"latitude": 10.000123, "longitude": 106.000234}


def _place(place_id, category, lng, **fields):
    return {
        **PLACE,
        "id": place_id,
        "name": place_id,
        "primaryCategoryId": category,
        "area": {"id": "hcm-quan-1", "name": "Quận 1"},
        "location": {"latitude": 10.0, "longitude": lng},
        **fields,
    }


class DemoServices(AppServices):
    def __init__(self) -> None:
        super().__init__()
        self.catalog = [
            _place(PLACE["id"], "cafe", 106.0, name=PLACE["name"]),
            _place(OTHER["id"], "cafe", 106.01, name=OTHER["name"]),
            _place("dinner", "restaurant-food", 106.02),
            _place("shop", "fashion-store", 106.03),
        ]
        self.own_reviews = [review(PLACE["id"], 2, 10), review(PLACE["id"], 5, 12)]

    def handle(self, request: httpx.Request) -> httpx.Response:
        path, params = request.url.path, request.url.params
        caller = request.headers["X-User-Id"]
        assert caller == "viewer"
        if path == "/api/areas":
            self.calls.append(request)
            return self.reply([self.catalog[0]["area"], {"id": "hcm-thu-duc", "name": "TP. Thủ Đức"}])
        if path == "/api/places":
            self.calls.append(request)
            rows = [
                row
                for row in self.catalog
                if not params.get("categoryId") or row["primaryCategoryId"] == params["categoryId"]
            ]
            if query := params.get("q"):
                rows = [row for row in rows if query.casefold() in row["name"].casefold()]
            return self.reply({"content": [backend_place(row) for row in rows]})
        if path == "/internal/posts/author/viewer/recent":
            self.calls.append(request)
            return self.reply(self.own_reviews)
        if path.endswith("/rating") and (
            row := next((r for r in self.catalog if path == f"/api/places/{r['id']}/rating"), None)
        ):
            return self.reply({"rating": row["rating"], "nReview": row["reviewCount"]})
        try:
            return super().handle(request)
        except KeyError:
            return httpx.Response(404)
