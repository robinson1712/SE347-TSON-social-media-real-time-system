-- Legacy post-service schema. This is the versioned baseline for clean databases.
-- Existing databases are baselined at version 1 and receive V2 only.
create table posts (
    id varchar(255) primary key,
    author_id varchar(255) not null,
    content text,
    privacy varchar(255) not null check (privacy in ('PUBLIC', 'FRIENDS', 'PRIVATE', 'CUSTOM')),
    group_id varchar(255),
    page_id varchar(255),
    shared_post_id varchar(255),
    shared_reel_id varchar(255),
    comment_count integer not null default 0,
    reaction_count integer not null default 0,
    pinned boolean not null default false,
    share_count integer not null default 0,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);

create table post_media_urls (
    post_id varchar(255) not null references posts(id) on delete cascade,
    media_url varchar(255)
);

create table post_custom_audience (
    post_id varchar(255) not null references posts(id) on delete cascade,
    user_id varchar(255)
);

create table post_tagged_users (
    post_id varchar(255) not null references posts(id) on delete cascade,
    user_id varchar(255)
);
