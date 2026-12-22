-- Web-app profile details that have no column of their own: opening hours as entered, catalog photos,
-- menu items and catalog items. The structured self-declared columns stay the source for slots, photos and menu images.
alter table place_self_declared_info add column profile_extras jsonb not null default '{}'::jsonb;
alter table place_self_declared_info add constraint ck_place_self_declared_extras check (jsonb_typeof(profile_extras) = 'object');
