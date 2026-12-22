-- Databases created before Flyway got the legacy posts table from Hibernate, where comment_count and
-- reaction_count are NOT NULL without a default. They were baselined at version 1, so the defaults in V1
-- never reached them. Place-linked REVIEW/SHARE inserts omit these counters and failed there with
-- "null value in column comment_count". Setting the defaults again is a no-op on databases built from V1.
alter table posts
    alter column comment_count set default 0,
    alter column reaction_count set default 0,
    alter column share_count set default 0,
    alter column pinned set default false;
