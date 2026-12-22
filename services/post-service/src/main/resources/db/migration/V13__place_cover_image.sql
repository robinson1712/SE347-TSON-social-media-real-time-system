-- Persist the first uploaded proposal image URL as the approved Place cover image.
alter table place_proposals
    add column cover_image_url varchar(2048);

alter table places
    add column cover_image_url varchar(2048);

create index idx_places_cover_image_url
    on places(cover_image_url)
    where cover_image_url is not null;
