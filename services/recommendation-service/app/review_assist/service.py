"""FR-14: turn opinions in an unpublished review draft into optional attribute scores."""

import hashlib
import json
from collections import defaultdict
from statistics import mean

from pydantic import BaseModel, ConfigDict, Field

from app.ai.base import AiProviderError, AspectExtractor, AttributeOption
from app.analysis import parser
from app.client.post_service import PostServiceUnavailableError, TasteInputSource
from app.client.recommendation_inputs import PostRecommendationClient, RecommendationInputUnavailableError
from app.errors import ApiError, ServiceUnavailableError
from app.review_assist.cache import DraftCache


class ScoreSuggestion(BaseModel):
    model_config = ConfigDict(frozen=True)

    attribute_id: str = Field(serialization_alias="attributeId")
    attribute_name: str = Field(serialization_alias="attributeName")
    suggested_score: int = Field(serialization_alias="suggestedScore")
    evidence: str


type Suggestions = tuple[ScoreSuggestion, ...]
type CacheKey = tuple[str, tuple[AttributeOption, ...]]


class ReviewAssistService:
    def __init__(
        self, extractor: AspectExtractor, places: PostRecommendationClient, taste_input: TasteInputSource
    ) -> None:
        self._extractor = extractor
        self._places = places
        self._taste_input = taste_input
        self._cache = DraftCache[CacheKey, Suggestions]()

    def suggest(self, user_id: str, place_id: str, content: str) -> Suggestions:
        # Luồng: 1. Kiểm tra AI. 2. Đọc danh mục theo quyền người gọi. 3. Dùng cache hoặc phân tích và tính điểm.
        # Bước 1: Thiếu API key thì trả 503 trước khi gọi các dịch vụ phụ thuộc.
        if not self._extractor.configured:
            raise ServiceUnavailableError("AI chưa được cấu hình")

        # Bước 2: BR-09 đọc Place theo quyền người gọi. Catalog taste profile có cả thuộc tính chưa từng được chấm.
        # /attributes chỉ trả thống kê, còn taste-input chỉ đọc bài của chính người gọi và catalog của post-service.
        try:
            category_id = self._places.place_category(place_id, user_id)
            rates = self._taste_input.taste_input(user_id).selection_rates
        except (RecommendationInputUnavailableError, PostServiceUnavailableError) as failure:
            raise ServiceUnavailableError("Không thể tải thuộc tính địa điểm") from failure
        options = sorted(
            (
                AttributeOption(rate.attribute_id, rate.attribute_name)
                for rate in rates
                if rate.category_id == category_id
            ),
            key=lambda option: option.id,
        )
        if not options:
            return ()

        # Bước 3: FR-14 và Invariant 8.3-7 chỉ trả gợi ý. Không mở DB session hay lưu điểm/aspect.
        # Băm cặp danh mục và nội dung để tái dùng kết quả mà không giữ toàn bộ bản nháp trong cache.
        # Catalog trong khóa giúp hết hiệu lực ngay khi thuộc tính của danh mục đổi.
        digest = hashlib.sha256(json.dumps([category_id, content]).encode("utf-8")).hexdigest()
        return self._cache.get_or_compute((digest, tuple(options)), lambda: self._extract_scores(content, options))

    def _extract_scores(self, content: str, options: list[AttributeOption]) -> Suggestions:
        # Luồng: 1. Trích xuất và kiểm tra bằng ABSA taste profile. 2. Gộp các nhận xét hợp lệ thành điểm sao.
        # Bước 1: Dùng parser chung để loại trích dẫn không có trong review và xác thực id theo catalog.
        try:
            # NFR-10: chỉ chuyển nội dung review cùng id và tên thuộc tính sang adapter AI.
            raw = self._extractor.extract(content, options)
            aspects = parser.parse(raw, content, options)
        except (AiProviderError, OverflowError, RecursionError) as failure:
            raise ApiError(502, "Không thể lấy đề xuất điểm từ AI") from failure

        # Bước 2: Chỉ gộp các nhận xét có id thuộc tính chính thức của danh mục.
        grouped: dict[str, list[parser.ExtractedAspect]] = defaultdict(list)
        for aspect in aspects:
            if aspect.attribute_id is not None:
                grouped[aspect.attribute_id].append(aspect)

        suggestions = []
        for attribute_id, opinions in grouped.items():
            sentiment = mean(opinion.sentiment for opinion in opinions)
            # FR-14: -0.5 → 2★, +1.0 → 5★, 0 → 3★. Giữ trích dẫn hợp lệ đầu tiên cho mỗi thuộc tính.
            stars = max(1, min(5, round(3 + 2 * sentiment)))
            first = opinions[0]
            suggestions.append(
                ScoreSuggestion(
                    attribute_id=attribute_id,
                    attribute_name=first.label,
                    suggested_score=stars,
                    evidence=first.evidence,
                )
            )
        return tuple(suggestions)
