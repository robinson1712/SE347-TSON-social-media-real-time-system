-- PB-17 AC6: seed the 12 official SRS §6.1 (D-04) category-attribute mappings across the
-- 3 MVP categories (4 per category; staff-attitude is shared by restaurant-food and fashion-store).
-- Idempotent so re-runs or pre-populated definitions do not fail.

insert into attribute_definitions (id, name) values
    ('drink-quality', 'Chất lượng đồ uống'),
    ('quiet-space', 'Không gian yên tĩnh'),
    ('service-quality', 'Chất lượng phục vụ'),
    ('study-work-friendly', 'Phù hợp học tập/làm việc'),
    ('comfortable-space', 'Không gian thoải mái'),
    ('food-quality', 'Chất lượng món ăn'),
    ('hygiene', 'Vệ sinh'),
    ('staff-attitude', 'Thái độ nhân viên'),
    ('fitting-room-experience', 'Trải nghiệm phòng thử'),
    ('style-variety', 'Đa dạng mẫu mã'),
    ('value-for-money', 'Tương xứng giá – chất lượng')
on conflict (id) do nothing;

insert into category_attributes (category_id, attribute_id) values
    ('cafe', 'drink-quality'),
    ('cafe', 'quiet-space'),
    ('cafe', 'service-quality'),
    ('cafe', 'study-work-friendly'),
    ('restaurant-food', 'comfortable-space'),
    ('restaurant-food', 'food-quality'),
    ('restaurant-food', 'hygiene'),
    ('restaurant-food', 'staff-attitude'),
    ('fashion-store', 'fitting-room-experience'),
    ('fashion-store', 'staff-attitude'),
    ('fashion-store', 'style-variety'),
    ('fashion-store', 'value-for-money')
on conflict (category_id, attribute_id) do nothing;
