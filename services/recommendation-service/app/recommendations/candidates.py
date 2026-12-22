"""GoF Composite for candidate generation. Every child has the same read-only input contract."""

from collections.abc import Callable, Iterable, Sequence
from typing import Protocol

from app.recommendations.scoring import Features


class CandidateSource(Protocol):
    def candidates(self, pool: Sequence[Features], per_category: int) -> Iterable[Features]: ...


def _best(pool: Iterable[Features], per_category: int, priority: Callable[[Features], float]) -> Iterable[Features]:
    counts: dict[str, int] = {}
    for row in sorted(pool, key=lambda item: (-priority(item), item.place.place_id)):
        category = row.place.category_id
        if counts.get(category, 0) < per_category:
            counts[category] = counts.get(category, 0) + 1
            yield row


class TasteMatch:
    def candidates(self, pool: Sequence[Features], per_category: int) -> Iterable[Features]:
        return _best(
            (row for row in pool if row.semantic or row.aspect), per_category, lambda row: row.semantic + row.aspect
        )


class Quality:
    def candidates(self, pool: Sequence[Features], per_category: int) -> Iterable[Features]:
        return _best(pool, per_category, lambda row: row.quality)


class Nearby:
    def candidates(self, pool: Sequence[Features], per_category: int) -> Iterable[Features]:
        return _best(
            (row for row in pool if row.place.distance_meters is not None), per_category, lambda row: row.distance
        )


class Friends:
    def candidates(self, pool: Sequence[Features], per_category: int) -> Iterable[Features]:
        return _best((row for row in pool if row.friends), per_category, lambda row: row.friends)


class NewPlaces:
    def candidates(self, pool: Sequence[Features], per_category: int) -> Iterable[Features]:
        return _best((row for row in pool if row.place.review_count <= 3), per_category, lambda row: row.novelty)


class Composite:
    """Union children by stable place ID. New sources plug in through composition."""

    def __init__(self, *sources: CandidateSource) -> None:
        self._sources = sources

    def candidates(self, pool: Sequence[Features], per_category: int) -> Iterable[Features]:
        unique: dict[str, Features] = {}
        for source in self._sources:
            for row in source.candidates(pool, per_category):
                unique.setdefault(row.place.place_id, row)
        return unique.values()
