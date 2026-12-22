"""Clients · downstream data models · validate place and post responses before tools consume them."""

from collections.abc import Mapping
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, field_validator
from pydantic.alias_generators import to_camel

from app.errors import DataUnavailableError

# Matches "quan-1". Skips "/quan-1" so IDs can be used as single path segments.
_IDENTIFIER_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_-]{0,254}$"
Identifier = Annotated[str, Field(pattern=_IDENTIFIER_PATTERN)]
Rating = Annotated[float, Field(ge=0, le=5)]
Count = Annotated[int, Field(ge=0)]
CategoryId = Literal["cafe", "restaurant-food", "fashion-store"]


class ServiceData(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class Area(BaseModel):
    id: Identifier
    name: str = Field(max_length=120)


class Place(ServiceData):
    place_id: Identifier
    name: str = Field(max_length=255)
    rating: Rating | None
    review_count: Count
    category_id: Identifier | None = None
    address: str | None = Field(default=None, max_length=400)
    area: Area | None = None
    price_level: Identifier | None = None

    @property
    def link(self) -> str:
        return f"/places/{self.place_id}"


class Location(BaseModel):
    address: str | None = Field(default=None, max_length=400)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class CatalogPlace(ServiceData):
    """One row of post-service PlaceResponse. Ratings are a separate read; the area arrives as an ID only."""

    place_id: Identifier = Field(validation_alias="id")
    name: str = Field(max_length=255)
    category_id: Identifier | None = Field(default=None, validation_alias="primaryCategoryId")
    location: Location | None = None
    business_status: str
    record_status: str
    merged_into_place_id: str | None = None
    price_level: Annotated[int, Field(ge=1, le=4)] | None = None
    area_id: Identifier | None = None

    def visible_place(self, areas: Mapping[str, Area] | None = None) -> Place | None:
        # BR-37 / BR-40: discovery cards and comparisons include active, unmerged locations only.
        if self.business_status != "ACTIVE" or self.record_status != "ACTIVE" or self.merged_into_place_id:
            return None
        return Place(
            place_id=self.place_id,
            name=self.name,
            rating=None,  # PostService.with_ratings fills the public rating from /rating
            review_count=0,
            category_id=self.category_id,
            address=self.location.address if self.location else None,
            area=(areas or {}).get(self.area_id) if self.area_id else None,
            price_level=str(self.price_level) if self.price_level is not None else None,
        )


class PlacePage(BaseModel):
    content: list[CatalogPlace]


class PlaceRating(ServiceData):
    rating: Rating | None
    n_review: Count


class Attribute(ServiceData):
    attribute_id: Identifier
    name: str = Field(max_length=255)
    average_score: Rating


class PlaceAttributes(BaseModel):
    advantages: list[Attribute]
    disadvantages: list[Attribute]


class PostAuthor(ServiceData):
    id: Identifier
    full_name: str | None = None


class PlacePost(ServiceData):
    post_id: Identifier
    post_type: str
    content: str | None = None
    access_mode: str
    author: PostAuthor | None = None
    permissions: dict[str, bool] = Field(default_factory=dict)


class PlacePosts(BaseModel):
    content: list[PlacePost]


class AuthorReviewAttribute(ServiceData):
    attribute_id: Identifier
    score: int = Field(ge=1, le=5)


class AuthorReview(ServiceData):
    author_score: int | None = Field(default=None, ge=1, le=5)
    attributes: list[AuthorReviewAttribute] = Field(default_factory=list)


class AuthorPost(ServiceData):
    """One own post from post-service's internal feed view, which lists published posts only."""

    author_id: Identifier | None = None
    post_type: str | None = None
    content: str | None = None
    place_id: Identifier | None = None
    created_at: AwareDatetime
    review: AuthorReview | None = None

    @property
    def score(self) -> int | None:
        return self.review.author_score if self.review is not None else None

    @field_validator("created_at", mode="before")
    @classmethod
    def parse_created_at(cls, value: Any) -> Any:
        return datetime.fromisoformat(value) if isinstance(value, str) else value


class Review(ServiceData):
    review_id: Identifier
    text: str
    author_name: str | None = None


def parse[T](schema: type[T], data: Any) -> T:
    try:
        return TypeAdapter(schema).validate_python(data, strict=True)
    except ValidationError:
        raise DataUnavailableError() from None
