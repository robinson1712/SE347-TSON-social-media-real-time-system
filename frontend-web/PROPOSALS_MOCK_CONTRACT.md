# User/Admin proposal fixture contract (SRS v1.4 / SE214-22 / PB-02)

This document defines the HTTP contract implemented by the local test fixture
`frontend-web/tests/backend-fixture.mjs` and verified by
`frontend-web/tests/place-proposals-api.test.mjs` for GitHub #8 / SE214-23.

## Real backend vs. mocked boundary

`tests/backend-fixture.mjs` is a local HTTP/STOMP test fixture, not a live
Java/gateway/PostgreSQL stack. Its endpoints split cleanly into two groups:

| Surface | Status | Source of truth |
| --- | --- | --- |
| `POST /api/media/upload` (`purpose=POST`), `GET /api/media/{id}`, `GET /api/media/{id}/content/{filename}` | Mirrors implemented backend (with **fixture extension** for Admin proposal-image read) | SE214-28 (PR #26) + SE214-22 (PR #22); real-backend cross-service gap: current Java `MediaService.authorize()` checks only `ownerId` and `postAccess.canRead()` (Posts only), so Admin proposal-image read returns `404` until backend grants proposal-image Admin ACL |
| `POST /api/place-proposals`, `GET /api/place-proposals/{id}`, `GET /api/place-proposals?page=0&size=20` | Mirrors implemented backend | SE214-22 (PR #22, `ProposalController` / `ProposalService` / `ProposalView` / `V3__seed_place_categories.sql`) |
| `POST /api/place-proposals/{id}/decision` + fixture `state.places` linkage | **Mocked in fixture only** | OpenAPI PB-02 (`docs/sprint-0/PB-02_OpenAPI.json`); real backend implementation and pending-post processing are tracked in **Jira SE214-25** |

Live gateway/Java/PostgreSQL integration, real Google Maps, and team acceptance
remain separate gates before closing #8.

## Route exposure and authorization

`/proposals` and `/proposals/admin` and their AppShell entries are enabled in
all builds without any `NEXT_PUBLIC_PROPOSALS_FIXTURE_PREVIEW` gate. The Admin
UI additionally requires system `ADMIN` (`ADMIN` or `ROLE_ADMIN`) from
authenticated `GET /api/auth/me` (`{id, roles: ["ADMIN"], ...}`); group
membership roles (such as `user-1`'s group `ADMIN` role) never grant system
Admin access. HTTP authorization is enforced independently on every endpoint.

## CORS, envelopes, and error codes

- `Access-Control-Allow-Headers`: `Content-Type,Authorization,Idempotency-Key`
- Success envelope: `{ success: true, message: "OK", data, timestamp }`
- Error envelope: `{ success: false, code?, message, timestamp }` (proposal
  endpoints emit `code` matching `ProposalExceptionHandler.java`:
  `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_REQUEST`, `INVALID_PROPOSAL`,
  `INVALID_CATEGORY`, `INVALID_LOCATION`, `INVALID_MEDIA`, `INVALID_DECISION`,
  `PROPOSAL_NOT_FOUND`, `IDEMPOTENCY_CONFLICT`, `PROPOSAL_ALREADY_DECIDED`).
- Fixture request ledger (`/__test/state.requests`) records
  `headers: { idempotencyKey }` on each entry alongside `method`, `path`,
  `query`, `body`, and `status`.

## Media contract (SE214-22 + SE214-28)

- Valid `purpose` values are strictly Java `MediaPurpose`:
  `AVATAR`, `COVER`, `POST`, `STORY`, `REEL`, `CHAT`, `PAGE`, `GROUP`. The
  provisional `PLACE_PROPOSAL` purpose is removed and rejected with HTTP `400`.
- `POST /api/media/upload` (`multipart/form-data`, `file` + `purpose=POST`):
  - Returns `{ id, url }` with `url = "/api/media/{id}/content/{filename}"`.
  - Video uploads (`video/mp4`, `video/webm`, `video/quicktime`) up to 50 MB
    remain accepted for `POST`, though proposals reject non-image media with
    `422 INVALID_MEDIA`.
  - Image uploads (`image/jpeg`, `image/png`, `image/gif`, `image/webp`) for
    `POST` enforce `<= 10 MB`, magic-byte signature validation, and Sharp
    pixel-derived `stats({ failOn: 'warning' })` decoding so forged,
    header-only, or truncated images fail with HTTP `400` before recording
    media.
- `GET /api/media/{id}` (metadata) and `GET /api/media/{id}/content/{filename}`
  (protected bytes):
  - Preserve SE214-28 Post privacy ACLs (`PUBLIC`, `FRIENDS`, `CUSTOM`,
    `PRIVATE` — unrelated `user-2` receives `403` on bytes and `404` on
    metadata for `user-1`'s `PRIVATE` post media).
  - **Fixture extension (real-backend cross-service gap):** The fixture also
    permits access when the upload `id` is referenced in any proposal's
    `imageIds` and the caller is either that proposal's proposer or a system
    `ADMIN` (outsiders receive `404` on `GET /api/media/{id}` and `403` on
    `GET /api/media/{id}/content/{filename}`). In current Java
    (`MediaService.java:148,163-170` + `PostService.java:151-154`),
    `MediaService.authorize()` checks only `ownerId` and `postAccess.canRead()`
    (Posts only), so a real Admin currently receives `404` on proposal-linked
    `POST` media until the backend grants proposal-image Admin ACL.

## Proposal create and read contract (SE214-22)

### Response DTO (`ProposalView`, `@JsonInclude(NON_NULL)`)

```json
{
  "id": "proposal-11",
  "status": "PENDING",
  "name": "Cà phê học nhóm",
  "primaryCategoryId": "cafe",
  "secondaryCategoryIds": [],
  "imageIds": ["media-11"],
  "address": "268 Lý Thường Kiệt",
  "latitude": 10.7735,
  "longitude": 106.659,
  "createdAt": "2026-11-22T06:52:00.000Z"
}
```

`address`, `latitude`, `longitude`, `placeId`, and `rejectionReason` are
**omitted** whenever absent/null. Internal fields (`ownerId`, `proposerId`,
`requestId`, nested `image`, nested `coordinates`) are never returned.

### `POST /api/place-proposals`

- Requires Bearer auth (`401 UNAUTHENTICATED`).
- Requires header `Idempotency-Key` (non-blank string, length `1..128`), else
  `400 INVALID_REQUEST`.
- Raw malformed JSON or raw `NaN` token returns `400 INVALID_REQUEST` before
  touching state.
- Field validation (`422` before writing or claiming the idempotency key):
  - `name`: non-blank string, trimmed length `1..255` (`422 INVALID_PROPOSAL`).
  - `primaryCategoryId`: non-blank string (`422 INVALID_PROPOSAL`) in V3 seeded
    categories `["cafe", "restaurant-food", "fashion-store"]`
    (`422 INVALID_CATEGORY`).
  - `secondaryCategoryIds` (optional): array of unique non-blank strings
    (`422 INVALID_PROPOSAL`), none equal to `primaryCategoryId`, all in V3
    categories (`422 INVALID_CATEGORY`).
  - `imageIds`: array of `1..20` unique non-blank media IDs
    (`422 INVALID_PROPOSAL`).
  - Location (`422 INVALID_LOCATION`):
    - `address` (optional): if provided, must be a non-blank string (rejects
      `null`, non-string, whitespace).
    - `latitude` & `longitude` (optional as a pair): if either is provided,
      both must be finite JSON numbers with `|latitude| <= 90` and
      `|longitude| <= 180` (includes `(0, 0)` and exact boundaries; rejects
      missing axis, `null`, strings like `"12"`, booleans, out-of-range/swapped
      `(106.69, 10.77)`, and valid-JSON overflow `1e400`).
    - At least one of valid `address` or valid `(latitude, longitude)` is
      required.
- Media verification (after idempotency replay check, before insert):
  - Each ID in `imageIds` must reference an uploaded image
    (`image/jpeg`, `image/png`, `image/gif`, `image/webp`); missing or video
    media returns `422 INVALID_MEDIA`.
  - Media owned by another user returns `403 FORBIDDEN`.
- Idempotency (`{actor}:create-proposal:{key}`):
  - Same actor + same key + same normalized body replays `201` with the stored
    `ProposalView` snapshot without creating a second proposal.
  - Same actor + same key + different body returns `409 IDEMPOTENCY_CONFLICT`.
  - Different actors use independent key namespaces.
  - Validation and media errors never claim the key.

### `GET /api/place-proposals/{id}`

- Requires Bearer auth (`401 UNAUTHENTICATED`).
- Returns `200 ProposalView` for the proposal's author or a system `ADMIN`.
- Outsider `USER` or unknown ID returns `404 PROPOSAL_NOT_FOUND`.
- Provisional `GET /api/place-proposals/mine` has been removed (resolves to
  `404 PROPOSAL_NOT_FOUND`); create reconciliation uses key-based replay.

### `GET /api/place-proposals?page=0&size=20`

- Requires Bearer auth (`401`) and system `ADMIN` (`403 FORBIDDEN` for `USER`,
  including group `ADMIN`).
- `page` (default `0`) and `size` (default `20`) must be integers with
  `page >= 0` and `1 <= size <= 100`, else `400 INVALID_REQUEST`.
- Returns `200` with the paginated array of `PENDING` `ProposalView` items
  ordered by `createdAt ASC, id ASC`.

## Mocked Admin decision contract (OpenAPI PB-02, backend in SE214-25)

### `POST /api/place-proposals/{id}/decision`

- Requires Bearer auth (`401 UNAUTHENTICATED`) and system `ADMIN`
  (`403 FORBIDDEN` for `USER`).
- Requires header `Idempotency-Key` (`1..128` non-blank chars, else
  `400 INVALID_REQUEST`). Raw malformed JSON / raw `NaN` returns
  `400 INVALID_REQUEST`.
- Unknown proposal ID returns `404 PROPOSAL_NOT_FOUND`.
- Request body:
  ```json
  {
    "decision": "APPROVE",
    "location": {
      "address": "268 Lý Thường Kiệt, TP.HCM",
      "latitude": 0,
      "longitude": 34
    }
  }
  ```
  - `decision` must be `"APPROVE"` (else `422 INVALID_DECISION`).
  - If `location` is provided, it must be an object with non-blank string
    `address` and finite numeric `latitude` (`[-90, 90]`) and `longitude`
    (`[-180, 180]`), including `0` and exact boundaries; otherwise
    `422 INVALID_LOCATION` (including valid-JSON overflow `1e400`).
  - If `location` is omitted, the fixture reuses the proposal's saved
    `(address, latitude, longitude)` only when all three are already present
    and valid; otherwise `422 INVALID_LOCATION`.
- Idempotency (`{actor}:decide-proposal:{id}:{key}`) and conflict handling:
  - Same actor + proposal + key + same resolved location replays `200` without
    creating a second Place (including concurrent identical requests).
  - Same key + different resolved location returns `409 IDEMPOTENCY_CONFLICT`.
  - Already `APPROVED` proposal with a new key: identical resolved location
    records the key and returns `200`; differing location returns
    `409 PROPOSAL_ALREADY_DECIDED`.
  - Invalid decision/location inputs fail `422` without mutating the proposal
    or Places.
- Commit creates one fixture Place in `state.places` containing
  `{ id, proposalId, name, primaryCategoryId, secondaryCategoryIds, imageIds, address, latitude, longitude }`
  and updates the proposal to `status: "APPROVED"` with the verified `address`,
  `latitude`, `longitude`, and `placeId`. This synchronous fixture mutation is
  not evidence of Java/PostgreSQL transaction atomicity.
- `/__test/reset` clears `placeProposals`, `places`, `uploads`, and
  `proposalIdempotency`.

### Test-only after-write failure hook

Existing `/__test/fail-next` failures remain **before-write** by default. Only
exact `POST /api/place-proposals` and `POST /api/place-proposals/{id}/decision`
accept `phase: "after-write"`:

```json
{"path":"/api/place-proposals","method":"POST","phase":"after-write","response":"drop","delayMs":0}
```

```json
{"path":"/api/place-proposals/proposal-11/decision","method":"POST","phase":"after-write","response":"status","status":502,"delayMs":0}
```

`response` must be `drop` (socket destroyed after commit, ledger status `0`),
`status` (HTTP 5xx, default `502`, optional integer `500..599`), or
`invalid-json` (HTTP `200` with unreadable JSON). Optional integer `delayMs` is
bounded to `0..2000`. All other paths, methods, response modes, delays, or
non-5xx statuses are rejected with HTTP `400` without arming a failure.

## Draft retry and Admin reconciliation behavior

- **Create form**: deterministic first-attempt `400`/`422`/`403` errors keep
  the uploaded media and editable fields so the user can fix and resubmit
  without re-uploading. Uncertain create outcomes (network drop, `5xx`,
  unreadable `201`, malformed/mismatched DTO) freeze the exact payload and
  `Idempotency-Key`; the next explicit submit replays `POST /api/place-proposals`
  with that exact key/body (replacing the removed `/mine` probe).
- **Admin review**: `409` or any ambiguous decision outcome (`0`, `5xx`,
  unreadable `200`, incomplete/mismatched DTO) triggers authoritative
  GET-only reconciliation via `GET /api/place-proposals/{id}` (never an
  automatic second POST). Confirmed `APPROVED` displays the winning location
  and `placeId`; confirmed `PENDING` unlocks explicit retry with the same
  `Idempotency-Key` for identical inputs; failed/malformed GET keeps inputs
  locked until resolved.

## Reproduce locally

From `frontend-web` in PowerShell:

```powershell
# Node contract & unit tests
node --experimental-strip-types --test tests/place-proposals-api.test.mjs tests/backend-fixture-auth.test.mjs tests/api.test.mjs

# Connected browser suite against local fixture
$env:GATEWAY_UPSTREAM = 'http://127.0.0.1:3399'
$env:NEXT_PUBLIC_API_BASE_URL = ''
$env:NEXT_PUBLIC_WS_BASE_URL = 'http://127.0.0.1:3399'
$env:NEXT_PUBLIC_GOOGLE_MAPS_API_KEY = ''
$env:CIRCLE_NODE_TOTAL = '2'
npm.cmd run build
$env:CHROME_PATH = '<installed Chrome or Chromium executable>'
python tests/run_connected.py test_connected_proposals
python tests/run_connected.py
```
