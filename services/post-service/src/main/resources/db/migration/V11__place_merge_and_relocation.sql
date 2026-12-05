-- PB-46: merging duplicate Places and relocating a Place to a new address.
-- Additive. The old ID keeps a redirect so links resolve (AC2), and every admin decision is audited (AC5).

-- Redirect from a Place that no longer serves as its own record: MERGED (record_status = 'MERGED') or
-- RELOCATED (business_status = 'RELOCATED' with the old record still readable with its history).
create table place_redirects (
    source_place_id varchar(255) primary key references places(id),
    target_place_id varchar(255) not null references places(id),
    kind varchar(16) not null,
    actor_id varchar(255) not null,
    created_at timestamp with time zone not null default current_timestamp,
    constraint ck_place_redirects_kind check (kind in ('MERGED', 'RELOCATED')),
    constraint ck_place_redirects_distinct check (source_place_id <> target_place_id)
);

-- Audit trail of merge and relocation decisions: who, which Places, how many posts moved, and when.
create table place_admin_actions (
    id bigserial primary key,
    action varchar(16) not null,
    source_place_id varchar(255) not null references places(id),
    target_place_id varchar(255) not null references places(id),
    actor_id varchar(255) not null,
    moved_post_count integer not null default 0,
    created_at timestamp with time zone not null default current_timestamp,
    constraint ck_place_admin_actions_action check (action in ('MERGE', 'RELOCATE')),
    constraint ck_place_admin_actions_moved check (moved_post_count >= 0)
);

create index idx_place_admin_actions_source on place_admin_actions(source_place_id);
