# PB-03 — Post, Place, Review and Attribute schema migration

Flyway owns the Post schema; Hibernate validates the existing JPA mapping instead of changing it. Local `post_db` uses `public`; `cloud-free` uses `sma_post`. Do not point Flyway at another service's schema. V1 creates the legacy tables on a clean database. V2 adds Place/Proposal/Review/Rating/Attribute and related tables without rewriting legacy rows. V3 seeds the base categories, V4 widens media URLs, V5 adds the integrity guards and indexes listed below, V6 updates proposal-to-place indexing and adds discard metadata for pending posts, and V7 seeds the 12 standard SRS §6.1 category-attribute mappings across the 3 MVP categories.

## Clean install and legacy upgrade

1. Check the target database, schema, and ownership. Before upgrading a legacy database, pause writes, take a schema-and-data backup (for example, `pg_dump --format=custom --schema=<post-schema>`), restore it to an isolated database, and verify the four legacy tables and column types against V1 and the current `Post` entity. Compare row counts, IDs, counters, privacy, allow-lists, and media. A partially upgraded schema must be investigated, not baselined blindly.
2. Start normally on an empty schema. On a verified, nonempty legacy schema without Flyway history, set `POST_FLYWAY_BASELINE_ON_MIGRATE=true` for the first migration only. This records V1 as already present and applies V2. Unset it after a successful run. If the existing schema fails Hibernate validation, investigate the original schema; do not turn Hibernate `update` back on to hide drift.
3. Verify `flyway_schema_history` in the target schema, then restart without the baseline flag and confirm that no migration reruns. Recheck the data and viewer access from step 1. Do not enable writes for typed posts until the readers (including feed, search, and batch) respect publication state and the new privacy contract.

The existing Spring datasource is used by default. Where roles are separated, supply the schema-owner migration credentials via Spring Flyway datasource configuration and keep runtime app credentials limited to their required privileges. Cloud credentials and cutover are not tested by the local suite.

## Integrity guards (V2 + V5)

| Concern | Database guard |
| --- | --- |
| One effective community rating per user and review | `unique (review_post_id, rater_id)` on `community_ratings` |
| One answer per attribute in a review | primary key `(review_post_id, attribute_id)` on `review_attribute_answers` |
| A repeated or concurrent approval cannot create a second Place | `places.source_proposal_id` (FK, partial unique) and partial unique `place_proposals(place_id)`, plus the `APPROVED ⇔ place_id` check |
| Typed posts always reference exactly one Place or Proposal | `ck_posts_typed`, FKs `fk_posts_place` / `fk_posts_proposal` |
| Legacy posts stay valid | all new `posts` columns are nullable; legacy rows keep `post_type is null` |
| Edit history survives post deletion | `review_revision_history` has no cascading FK, `unique (post_id, revision_no)` |
| Broken relations | every child table references its parent; a failed statement aborts the whole transaction |

Branches are separate `places` rows with the same name. V5 adds partial indexes on active places (name, category), secondary categories, the pending proposal queue, the proposer history and the rating/attribute lookups.

## Rollback and recovery

Do not drop the new tables to roll back application code. Before any typed writes, the unchanged legacy mapping can still read the expanded schema; verify with the target release before switching binaries. After typed writes, stop typed writes and workers first. Do not deploy an older reader unless it has been verified against pending, discarded, and private data; retain the compatible reader otherwise. If a restore is necessary, restore to a separate database, verify it, and reconcile writes and events since the snapshot before switching traffic.

Each versioned script runs in a single PostgreSQL transaction. If a script fails, Flyway rolls it back: no table, column or row from that script remains and no history row is written. Fix the script and run again; earlier history rows are never deleted. `clean` is disabled in every profile.

Snapshot and restore (example for the local `public` schema):

```sh
pg_dump --format=custom --schema=public --file=post_before_upgrade.dump post_db
createdb post_restore_check
pg_restore --dbname=post_restore_check post_before_upgrade.dump
psql post_restore_check -c "select version, success from flyway_schema_history order by installed_rank"
```

Only after the restored copy is verified should traffic move to it. Keep the original database (and its `flyway_schema_history`) for audit.

## Local verification

Point `POST_TEST_POSTGRES_URL` at a disposable PostgreSQL database and, if necessary, set `POST_TEST_POSTGRES_USER` and `POST_TEST_POSTGRES_PASSWORD`. The test creates and removes its own schemas. With Java 17, run from the repository root (or use Docker: start `postgres:16-alpine` and run `maven:3.9-eclipse-temurin-17` with the same variables):

```sh
mvn -pl services/post-service -am test
```

`PostMigrationPostgresTest` checks clean and legacy initialization, migration restart, upgrade from V4 with existing Place data, atomic rollback of a failing migration, concurrent ratings, repeated approval, rejected broken relations, Hibernate validation, schema constraints, and the AT-39 legacy data and permission matrix through the real Post repository/service. It does not exercise Gateway, remote friendship lookup, rollout to a shared database, or application-level retry for the new APIs.
