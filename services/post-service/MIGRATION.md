# SE214-13 — Post schema migration

Flyway owns the Post schema; Hibernate validates the existing JPA mapping instead of changing it. Local `post_db` uses `public`; `cloud-free` uses `sma_post`. Do not point Flyway at another service's schema. V1 creates the legacy tables on a clean database. V2 adds Place/Proposal/Review/Rating/Attribute and related tables without rewriting legacy rows.

## Clean install and legacy upgrade

1. Check the target database, schema, and ownership. Before upgrading a legacy database, pause writes, take a schema-and-data backup (for example, `pg_dump --format=custom --schema=<post-schema>`), restore it to an isolated database, and verify the four legacy tables and column types against V1 and the current `Post` entity. Compare row counts, IDs, counters, privacy, allow-lists, and media. A partially upgraded schema must be investigated, not baselined blindly.
2. Start normally on an empty schema. On a verified, nonempty legacy schema without Flyway history, set `POST_FLYWAY_BASELINE_ON_MIGRATE=true` for the first migration only. This records V1 as already present and applies V2. Unset it after a successful run. If the existing schema fails Hibernate validation, investigate the original schema; do not turn Hibernate `update` back on to hide drift.
3. Verify `flyway_schema_history` in the target schema, then restart without the baseline flag and confirm that no migration reruns. Recheck the data and viewer access from step 1. Do not enable writes for typed posts until the readers (including feed, search, and batch) respect publication state and the new privacy contract.

The existing Spring datasource is used by default. Where roles are separated, supply the schema-owner migration credentials via Spring Flyway datasource configuration and keep runtime app credentials limited to their required privileges. Cloud credentials and cutover are not tested by the local suite.

## Rollback and recovery

Do not drop the new tables to roll back application code. Before any typed writes, the unchanged legacy mapping can still read the expanded schema; verify with the target release before switching binaries. After typed writes, stop typed writes and workers first. Do not deploy an older reader unless it has been verified against pending, discarded, and private data; retain the compatible reader otherwise. If a restore is necessary, restore to a separate database, verify it, and reconcile writes and events since the snapshot before switching traffic.

## Local verification

Point `POST_TEST_POSTGRES_URL` at a disposable PostgreSQL database and, if necessary, set `POST_TEST_POSTGRES_USER` and `POST_TEST_POSTGRES_PASSWORD`. The test creates and removes its own schemas. With Java 17, run from the repository root:

```sh
mvn -pl services/post-service -am test
```

`PostMigrationPostgresTest` checks clean and legacy initialization, migration restart, Hibernate validation, schema constraints, and the AT-39 legacy data and permission matrix through the real Post repository/service. It does not exercise Gateway, remote friendship lookup, rollout to a shared database, or application-level retry for the new APIs.
