"""FR-14: cảnh báo chi tiết dễ lộ danh tính trong bản nháp review FRIENDS."""

import hashlib
import json
from enum import StrEnum
from typing import Literal, Never

from pydantic import BaseModel, ConfigDict

from app.ai.base import AiProviderError, IdentityHintDetector
from app.errors import ApiError, ServiceUnavailableError
from app.review_assist.cache import DraftCache

type Visibility = Literal["PUBLIC", "FRIENDS"]
_MAX_HINTS = 5
_MAX_EVIDENCE_LENGTH = 500


class HintKind(StrEnum):
    WORKPLACE = "WORKPLACE"
    NAME = "NAME"
    CONTACT = "CONTACT"
    SCHEDULE = "SCHEDULE"
    RELATIONSHIP = "RELATIONSHIP"
    OTHER = "OTHER"


class IdentityHint(BaseModel):
    model_config = ConfigDict(frozen=True)

    kind: HintKind
    evidence: str


class ReviewPrivacyService:
    def __init__(self, detector: IdentityHintDetector) -> None:
        self._detector = detector
        self._cache = DraftCache[str, tuple[IdentityHint, ...]]()

    def warn(self, content: str, visibility: Visibility) -> tuple[IdentityHint, ...]:
        # Luồng: 1. Kiểm tra chế độ hiển thị. 2. Kiểm tra AI. 3. Đọc cache hoặc lấy cảnh báo.
        # Bước 1: BR-09 giới hạn người xem bài FRIENDS, nhưng bạn của bạn bè hoặc nhân viên vẫn có thể
        # nhận ra tác giả từ nội dung được chia sẻ hoặc nhắc lại. Bài PUBLIC không cần bước cảnh báo này.
        if visibility == "PUBLIC":
            return ()

        # Bước 2: Thiếu API key thì báo rõ và không gọi nhà cung cấp.
        if not self._detector.configured:
            raise ServiceUnavailableError("AI chưa được cấu hình")

        # Bước 3: FR-14 và Invariant 8.3-7 chỉ trả cảnh báo, không chặn, sửa hoặc lưu bài hay mở DB session.
        try:
            digest = hashlib.sha256(content.encode("utf-8")).hexdigest()
        except UnicodeEncodeError as failure:
            raise ApiError(400, "Nội dung review chứa ký tự Unicode không hợp lệ") from failure
        return self._cache.get_or_compute(digest, lambda: self._detect(content))

    def _detect(self, content: str) -> tuple[IdentityHint, ...]:
        # Luồng: 1. Gọi AI với nội dung. 2. Kiểm tra JSON và đối chiếu trích dẫn.
        # Bước 1: NFR-10 chỉ chuyển nội dung review sang nhà cung cấp, không chuyển thông tin người gọi.
        try:
            raw = self._detector.detect(content)
        except AiProviderError as failure:
            raise ApiError(502, "Không thể lấy cảnh báo lộ danh tính từ AI") from failure

        # Bước 2: Chỉ trả trích dẫn nguyên văn để tránh cảnh báo dựa trên chi tiết AI tự thêm.
        try:
            root = json.loads(raw, parse_constant=_reject_json_constant)
        except (TypeError, ValueError, RecursionError) as failure:
            raise ApiError(502, "Phản hồi cảnh báo từ AI không hợp lệ") from failure
        items = root.get("hints") if isinstance(root, dict) else None
        if not isinstance(items, list):
            raise ApiError(502, "Phản hồi cảnh báo từ AI không hợp lệ")

        hints: list[IdentityHint] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            evidence = item.get("evidence")
            if not isinstance(evidence, str) or not evidence.strip() or len(evidence) > _MAX_EVIDENCE_LENGTH:
                continue
            if evidence not in content:
                continue
            kind = item.get("kind")
            # Giữ trích dẫn đúng với nhãn OTHER nếu AI dùng loại nằm ngoài danh sách.
            normalized = HintKind(kind) if isinstance(kind, str) and kind in HintKind else HintKind.OTHER
            hints.append(IdentityHint(kind=normalized, evidence=evidence))
            if len(hints) == _MAX_HINTS:
                break
        return tuple(hints)


def _reject_json_constant(_value: str) -> Never:
    # json.loads mặc định nhận NaN và Infinity dù chúng không hợp lệ trong JSON.
    raise ValueError("Invalid JSON constant")
