"""Area names resolve to the same key as before `_area_key` used the shared `fold`."""

import pytest

from app.tools.search_places import _area_key


@pytest.mark.parametrize(
    ("name", "key"),
    [
        # Catalogue areas (post-service migrations).
        ("Quận 1", "1"),
        ("Quận 3", "3"),
        ("Quận 4", "4"),
        ("Quận 7", "7"),
        ("Bình Thạnh", "binh thanh"),
        ("Phú Nhuận", "phu nhuan"),
        ("TP. Thủ Đức", "thu duc"),
        ("Hoàn Kiếm", "hoan kiem"),
        ("Hai Bà Trưng", "hai ba trung"),
        ("Đống Đa", "dong da"),
        ("Cầu Giấy", "cau giay"),
        ("TP. Đà Lạt", "da lat"),
        ("Hải Châu", "hai chau"),
        # The ways users and the model write them.
        ("q1", "1"),
        ("Q 3", "3"),
        ("District 3", "3"),
        ("quan-1", "1"),
        ("Thành phố Thủ Đức", "thu duc"),
        ("thu duc", "thu duc"),
        ("ĐÀ LẠT", "da lat"),
        ("Huyện Củ Chi", "cu chi"),
        ("phố quán", "pho quan"),
    ],
)
def test_area_key(name, key):
    assert _area_key(name) == key
