-- PB-32: Official Fanpage replies to REVIEWs and Fanpage self-declared Place information.
-- Additive only. Self-declared data lives in its own tables so it never overwrites the
-- canonical Place row (name, address, coordinates) nor community ratings/attributes.

-- AC4: one official reply per REVIEW. replied_by is the manager's personal account and is
-- kept for accountability only; APIs return the Fanpage identity, never this column.
create table review_fanpage_replies (
    review_id varchar(255) primary key references posts(id) on delete cascade,
    place_id varchar(255) not null references places(id),
    fanpage_id varchar(255) not null,
    replied_by varchar(255) not null,
    content text not null,
    created_at timestamp with time zone not null,
    updated_at timestamp with time zone not null,
    constraint ck_review_fanpage_replies_content check (char_length(btrim(content)) between 1 and 2000)
);

create index idx_review_fanpage_replies_place on review_fanpage_replies(place_id);

-- AC6: opening hours, menu/catalog and photos declared by the Official Fanpage of the Place.
create table place_self_declared_info (
    place_id varchar(255) primary key references places(id) on delete cascade,
    fanpage_id varchar(255) not null,
    opening_hours jsonb not null default '[]'::jsonb,
    menu_media_ids jsonb not null default '[]'::jsonb,
    photo_media_ids jsonb not null default '[]'::jsonb,
    updated_by varchar(255) not null,
    updated_at timestamp with time zone not null,
    constraint ck_place_self_declared_opening_hours check (jsonb_typeof(opening_hours) = 'array'),
    constraint ck_place_self_declared_menu check (jsonb_typeof(menu_media_ids) = 'array'),
    constraint ck_place_self_declared_photos check (jsonb_typeof(photo_media_ids) = 'array')
);

-- AC6 / PB-26: amenities are a declared fact of the Place, a separate source from the
-- community attribute summary. PB-26 filters amenityIds on this table only.
create table amenity_definitions (
    id varchar(64) primary key,
    name varchar(255) not null
);

insert into amenity_definitions (id, name) values
    ('wifi', 'Wi-Fi'),
    ('parking', 'Chỗ đỗ xe'),
    ('air-conditioning', 'Máy lạnh'),
    ('power-outlet', 'Ổ cắm điện'),
    ('card-payment', 'Thanh toán thẻ'),
    ('wheelchair-access', 'Lối đi cho xe lăn'),
    ('outdoor-seating', 'Chỗ ngồi ngoài trời'),
    ('pet-friendly', 'Cho phép thú cưng')
on conflict (id) do nothing;

create table place_declared_amenities (
    place_id varchar(255) not null references places(id) on delete cascade,
    amenity_id varchar(64) not null references amenity_definitions(id),
    primary key (place_id, amenity_id)
);

create index idx_place_declared_amenities_amenity on place_declared_amenities(amenity_id, place_id);
