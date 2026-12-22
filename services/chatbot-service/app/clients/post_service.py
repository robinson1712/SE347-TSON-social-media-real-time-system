"""Clients · post-service HTTP adapter · fetch caller-visible place facts and review attribution."""

import asyncio
from typing import Any

from app.clients.http import ServiceReader
from app.clients.models import (
    Area,
    Attribute,
    AuthorPost,
    CatalogPlace,
    Identifier,
    Place,
    PlaceAttributes,
    PlacePage,
    PlacePost,
    PlacePosts,
    PlaceRating,
    Review,
    parse,
)
from app.errors import DataUnavailableError


class PostService:
    def __init__(self, reader: ServiceReader, profiles: ServiceReader) -> None:
        self._reader = reader
        self._profiles = profiles

    async def areas(self, caller: str) -> list[Area]:
        return parse(list[Area], await self._reader.get("/api/areas", caller))

    async def area_names(self, caller: str) -> dict[str, Area]:
        """Area names are display-only, so a failed read leaves places without one instead of failing the tool."""
        try:
            return {area.id: area for area in await self.areas(caller)}
        except DataUnavailableError:
            return {}

    async def with_ratings(self, caller: str, places: list[Place]) -> list[Place]:
        ratings = await asyncio.gather(*(self.rating(caller, place.place_id) for place in places))
        return [
            place.model_copy(update={"rating": rating.rating, "review_count": rating.n_review})
            for place, rating in zip(places, ratings, strict=True)
        ]

    async def search(self, caller: str, params: dict[str, Any]) -> list[Place]:
        rows = await self.catalog_search(caller, params, size=6)
        areas = await self.area_names(caller) if any(row.area_id for row in rows) else {}
        places = [place for row in rows if (place := row.visible_place(areas)) is not None][:6]
        return await self.with_ratings(caller, places)

    async def catalog_search(self, caller: str, params: dict[str, Any], *, size: int) -> list[CatalogPlace]:
        payload = await self._reader.get("/api/places", caller, size=size, **params)
        return parse(PlacePage, payload).content

    async def place(self, caller: str, place_id: str) -> Place | None:
        row = await self.catalog_place(caller, place_id)
        if row is None:
            return None
        return row.visible_place(await self.area_names(caller) if row.area_id else None)

    async def catalog_place(self, caller: str, place_id: str) -> CatalogPlace | None:
        data = await self._reader.get(f"/api/places/{place_id}", caller)
        return parse(CatalogPlace, data) if data is not None else None

    async def author_posts(self, caller: str, *, limit: int) -> list[AuthorPost]:
        # BR-09 / NFR-10: the same authenticated caller is the author and the viewer. The public author list does not
        # expose publish status or the review score; this internal view lists published posts with review.authorScore.
        author_id = parse(Identifier, caller)
        path = f"/internal/posts/author/{author_id}/recent"
        return parse(list[AuthorPost], await self._reader.get(path, caller, viewerId=author_id, limit=limit))

    async def rating(self, caller: str, place_id: str) -> PlaceRating:
        return parse(PlaceRating, await self._reader.get(f"/api/places/{place_id}/rating", caller))

    async def attributes(self, caller: str, place_id: str) -> list[Attribute]:
        path = f"/api/places/{place_id}/attributes"
        data = parse(PlaceAttributes, await self._reader.get(path, caller, expanded="true"))
        return (data.advantages + data.disadvantages)[:12]

    async def reviews(self, caller: str, place_id: str) -> list[Review]:
        path = f"/api/places/{place_id}/posts"
        posts = parse(PlacePosts, await self._reader.get(path, caller, page=0, size=6))
        return [
            Review(
                review_id=post.post_id, text=(post.content or "")[:500], author_name=await self._author(caller, post)
            )
            for post in posts.content[:6]
            if post.post_type == "REVIEW"
        ]

    async def _author(self, caller: str, post: PlacePost) -> str | None:
        # BR-09: post-service sends outsiders ANONYMOUS_READ_ONLY, author:null and canViewAuthor:false.
        # Friends and owners get FULL and author.id. Only that visible ID may drive a caller-scoped profile read.
        if post.access_mode != "FULL" or not post.permissions.get("canViewAuthor") or post.author is None:
            return None
        if post.author.full_name:
            return post.author.full_name.strip()[:100] or None
        try:
            profile = await self._profiles.get(f"/api/users/{post.author.id}", caller)
        except DataUnavailableError:
            return None
        name = profile.get("fullName") if isinstance(profile, dict) else None
        return (name.strip()[:100] or None) if isinstance(name, str) else None
