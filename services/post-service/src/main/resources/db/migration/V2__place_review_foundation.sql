-- D-06 foundation. New columns are nullable so legacy posts remain readable.
alter table posts add column post_type varchar(16);
alter table posts add column place_id varchar(255);
alter table posts add column place_proposal_id varchar(255);
alter table posts add column publish_status varchar(32);
alter table posts add column published_at timestamp with time zone;
alter table posts add column edit_count integer;
alter table posts add column version bigint;

create table categories (
    id varchar(255) primary key,
    name varchar(255) not null,
    created_at timestamp with time zone not null default current_timestamp
);

create table places (
    id varchar(255) primary key,
    name varchar(255) not null,
    primary_category_id varchar(255) not null references categories(id),
    address text,
    latitude double precision,
    longitude double precision,
    business_status varchar(32) not null default 'ACTIVE',
    record_status varchar(32) not null default 'ACTIVE',
    created_at timestamp with time zone not null default current_timestamp,
    updated_at timestamp with time zone not null default current_timestamp,
    constraint ck_places_latitude check (latitude is null or latitude between -90 and 90),
    constraint ck_places_longitude check (longitude is null or longitude between -180 and 180),
    check (business_status in ('ACTIVE', 'TEMPORARILY_CLOSED', 'PERMANENTLY_CLOSED', 'RELOCATED')),
    check (record_status in ('ACTIVE', 'MERGED', 'ARCHIVED'))
);

create table place_secondary_categories (
    place_id varchar(255) not null references places(id) on delete cascade,
    category_id varchar(255) not null references categories(id),
    primary key (place_id, category_id)
);

create table place_proposals (
    id varchar(255) primary key,
    proposer_id varchar(255) not null,
    name varchar(255) not null,
    primary_category_id varchar(255) not null references categories(id),
    address text,
    latitude double precision,
    longitude double precision,
    status varchar(32) not null default 'PENDING',
    place_id varchar(255) references places(id),
    rejection_reason text,
    created_at timestamp with time zone not null default current_timestamp,
    decided_at timestamp with time zone,
    constraint ck_proposals_latitude check (latitude is null or latitude between -90 and 90),
    constraint ck_proposals_longitude check (longitude is null or longitude between -180 and 180),
    check (status in ('PENDING', 'APPROVED', 'REJECTED')),
    check ((status = 'APPROVED') = (place_id is not null))
);

create table place_proposal_secondary_categories (
    proposal_id varchar(255) not null references place_proposals(id) on delete cascade,
    category_id varchar(255) not null references categories(id),
    primary key (proposal_id, category_id)
);

-- Reuse privacy as visibility for typed posts; leave the legacy enum untouched.
alter table posts
    add constraint fk_posts_place foreign key (place_id) references places(id),
    add constraint fk_posts_proposal foreign key (place_proposal_id) references place_proposals(id),
    add constraint ck_posts_typed check (
        (post_type is null and place_id is null and place_proposal_id is null and publish_status is null
            and published_at is null and edit_count is null and version is null)
        or (post_type is not null and post_type in ('SHARE', 'REVIEW')
            and (place_id is null) <> (place_proposal_id is null)
            and privacy in ('PUBLIC', 'FRIENDS')
            and publish_status is not null
            and publish_status in ('PENDING_PLACE', 'PUBLISHING', 'PUBLISHED', 'DISCARDED', 'DELETED')
            and (publish_status <> 'PUBLISHED' or (place_id is not null and published_at is not null))
            and (publish_status <> 'PENDING_PLACE' or place_proposal_id is not null)
            and ((post_type = 'SHARE' and edit_count is not null and edit_count between 0 and 2)
                or (post_type = 'REVIEW' and edit_count is null))
            and version is not null and version >= 1)
    );

create table proposal_images (
    proposal_id varchar(255) not null references place_proposals(id) on delete cascade,
    media_id varchar(255) not null,
    primary key (proposal_id, media_id)
);

create table review_data (
    post_id varchar(255) primary key references posts(id) on delete cascade,
    author_score smallint not null,
    edit_count integer not null default 0,
    version bigint not null default 1,
    constraint ck_review_author_score check (author_score between 1 and 5),
    constraint ck_review_edit_count check (edit_count between 0 and 2)
);

-- Keep audit and cooldown history even if the post is physically deleted.
create table review_revision_history (
    id bigserial primary key,
    post_id varchar(255) not null,
    revision_no integer not null,
    changed_fields text not null,
    actor_id varchar(255) not null,
    created_at timestamp with time zone not null default current_timestamp,
    unique (post_id, revision_no)
);

create table community_ratings (
    id bigserial primary key,
    review_post_id varchar(255) not null references review_data(post_id) on delete cascade,
    rater_id varchar(255) not null,
    score smallint not null,
    created_at timestamp with time zone not null default current_timestamp,
    updated_at timestamp with time zone not null default current_timestamp,
    unique (review_post_id, rater_id),
    constraint ck_community_rating_score check (score between 1 and 5)
);

create table review_creation_ledger (
    id bigserial primary key,
    author_id varchar(255) not null,
    place_id varchar(255) not null references places(id),
    review_post_id varchar(255) not null,
    created_at timestamp with time zone not null default current_timestamp,
    unique (review_post_id)
);

create table post_idempotency (
    actor_id varchar(255) not null,
    operation varchar(100) not null,
    request_key varchar(128) not null,
    request_hash varchar(128) not null,
    response_status integer,
    response_body jsonb,
    created_at timestamp with time zone not null default current_timestamp,
    primary key (actor_id, operation, request_key)
);

create table post_outbox (
    event_id uuid primary key,
    event_type varchar(100) not null,
    aggregate_id varchar(255) not null,
    payload jsonb not null,
    created_at timestamp with time zone not null default current_timestamp,
    published_at timestamp with time zone
);

create index idx_post_outbox_pending on post_outbox(created_at, event_id) where published_at is null;

create table attribute_definitions (
    id varchar(255) primary key,
    name varchar(255) not null
);

create table category_attributes (
    category_id varchar(255) not null references categories(id) on delete cascade,
    attribute_id varchar(255) not null references attribute_definitions(id) on delete cascade,
    primary key (category_id, attribute_id)
);

create table review_attribute_answers (
    review_post_id varchar(255) not null references review_data(post_id) on delete cascade,
    attribute_id varchar(255) not null references attribute_definitions(id),
    score smallint not null,
    primary key (review_post_id, attribute_id),
    constraint ck_review_attribute_score check (score between 1 and 5)
);

create table place_rating_summary (
    place_id varchar(255) primary key references places(id) on delete cascade,
    rating numeric(10,4),
    review_count integer not null default 0,
    summary_version bigint not null default 1
);

create table place_attribute_summary (
    place_id varchar(255) not null references places(id) on delete cascade,
    attribute_id varchar(255) not null references attribute_definitions(id),
    respondents integer not null default 0,
    average_score numeric(10,4),
    positive_count integer not null default 0,
    negative_count integer not null default 0,
    primary key (place_id, attribute_id)
);

create index idx_posts_place_status on posts(place_id, publish_status, published_at);
create index idx_posts_proposal_status on posts(place_proposal_id, publish_status);
create index idx_review_ledger_author_place on review_creation_ledger(author_id, place_id, created_at desc);
