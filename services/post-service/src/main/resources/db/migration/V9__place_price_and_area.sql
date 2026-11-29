-- PB-67: price level and area of a Place, used only by the P1 price/area filters.
-- Additive only. A NULL price_level or area_id means "not declared": such a Place is never
-- placed in a price band or area it was not declared in, and it is never treated as free.

-- Price model: 1 = ₫ (cheapest) … 4 = ₫₫₫₫. Declared by the admin with the Place data.
alter table places
    add column price_level smallint null,
    add constraint ck_places_price_level check (price_level is null or price_level between 1 and 4);

-- Area is a declared catalog entry, not derived from the user's GPS position (PB-67 AC2).
create table place_areas (
    id varchar(64) primary key,
    name varchar(255) not null
);

insert into place_areas (id, name) values
    ('district-1', 'Quận 1'),
    ('district-3', 'Quận 3'),
    ('district-10', 'Quận 10'),
    ('binh-thanh', 'Bình Thạnh')
on conflict (id) do nothing;

alter table places
    add column area_id varchar(64) null references place_areas(id);

create index idx_places_price_level on places(price_level) where price_level is not null;
create index idx_places_area on places(area_id) where area_id is not null;
