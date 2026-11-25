-- PB-15: allow approving duplicate proposals onto an existing Place (AC3) while
-- keeping uq_places_source_proposal so one proposal can never create two Places,
-- and persist pending-post discard metadata for author status views.

drop index if exists uq_place_proposals_place;
create index idx_place_proposals_place on place_proposals(place_id) where place_id is not null;

alter table posts add column discard_reason varchar(64);
alter table posts add column discard_retry_at timestamp with time zone;
alter table posts
    add constraint ck_posts_discard_metadata check (
        (discard_reason is null and discard_retry_at is null)
        or (publish_status = 'DISCARDED'
            and discard_reason in ('PROPOSAL_REJECTED', 'REVIEW_COOLDOWN')
            and (discard_reason <> 'REVIEW_COOLDOWN' or discard_retry_at is not null))
    );
