-- PB-48: promotional, offer and event posts published by the Official Fanpage of a Place.
-- Additive apart from widening ck_posts_typed to accept post_type = 'PROMOTION'.
-- Promotions are stored in posts (so visibility, idempotency and audit follow the typed-post rules) but
-- never in review_data / review_attribute_answers / review_creation_ledger, so they cannot change the
-- Place rating R, attribute summaries or the REVIEW cooldown (AC2). Every rating query filters post_type = 'REVIEW'.

alter table posts drop constraint ck_posts_typed;

alter table posts add constraint ck_posts_typed check (
    (post_type is null and place_id is null and place_proposal_id is null and publish_status is null
        and published_at is null and edit_count is null and version is null)
    or (post_type is not null and post_type in ('SHARE', 'REVIEW', 'PROMOTION')
        and (place_id is null) <> (place_proposal_id is null)
        and privacy in ('PUBLIC', 'FRIENDS')
        and publish_status is not null
        and publish_status in ('PENDING_PLACE', 'PUBLISHING', 'PUBLISHED', 'DISCARDED', 'DELETED')
        and (publish_status <> 'PUBLISHED' or (place_id is not null and published_at is not null))
        and (publish_status <> 'PENDING_PLACE' or place_proposal_id is not null)
        and ((post_type = 'SHARE' and edit_count is not null and edit_count between 0 and 2)
            or (post_type in ('REVIEW', 'PROMOTION') and edit_count is null))
        and version is not null and version >= 1)
);

create table fanpage_promotions (
    post_id varchar(255) primary key references posts(id) on delete cascade,
    place_id varchar(255) not null references places(id),
    fanpage_id varchar(255) not null,
    -- Personal account that performed the action; kept for accountability, never returned as the publisher.
    created_by varchar(255) not null,
    kind varchar(16) not null,
    starts_at timestamp with time zone null,
    ends_at timestamp with time zone null,
    -- Set when the Fanpage ends the promotion early; history is kept and the row is never deleted by this.
    expired_at timestamp with time zone null,
    updated_at timestamp with time zone not null,
    constraint ck_fanpage_promotions_kind check (kind in ('PROMOTION', 'OFFER', 'EVENT')),
    constraint ck_fanpage_promotions_window check (starts_at is null or ends_at is null or ends_at > starts_at)
);

create index idx_fanpage_promotions_place on fanpage_promotions(place_id);
