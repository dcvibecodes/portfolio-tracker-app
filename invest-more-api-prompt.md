# Task: Add a scoped personal access token API to Invest More (portfolio-tracker-app)

You are working on the repository `dcvibecodes/portfolio-tracker-app` ("Invest More"), a single-user Express 4 + SQLite (`better-sqlite3`, synchronous) portfolio tracker.

## Goal

Add **personal access token authentication** (Bearer tokens) with **two simple predefined profiles** (read-only by default, write-enabled only when explicitly chosen) and **atomic, idempotent transaction creation**, so an external agent (Instinct) can read exact portfolio state and log individually instructed buy/sell transactions without driving the browser UI through PIN unlock, session cookies and CSRF tokens.

The scope is deliberately read-heavy. A write-enabled token may create single transactions the owner explicitly dictates - nothing else. Edit, delete, copy, batch operations, rename, price refresh, settings, import/export and lock management stay browser-session-only.

Do NOT rebuild the existing JSON API. The routes already work. This task adds an auth layer and a hardened idempotency model on top of them, plus a small token-management UI in Settings.

## Reference point (not a template to copy blindly)

The sibling repo `dcvibecodes/remember` implements a similar token API in its `server.js` (`hashToken`, `bearerToken`, `tokenAuth`, `denyToken`, scope middleware, `/api/tokens` management endpoints). Use it as a design reference for naming and structure, but this task deliberately diverges from it where its design is weaker:

- Remember handles idempotency races with insert-then-delete-the-loser. Do NOT do that here. This task requires a single atomic transaction (Work item 4).
- Remember has one fixed scope for all tokens. This task requires per-token profiles with read-only as the default.
- Remember allows keyless creates. This task requires an idempotency key on every token-authenticated create.

## Current architecture (source inventory, not a security audit)

The following was read from current `server.js` source to ground this task. Treat it as a map of what exists, not as a reviewed or audited surface.

- Middleware order today: `express.json()` -> `express-session` (7-day cookie) -> `csrfTokenMiddleware` -> `GET /api/csrf-token` route -> `csrfProtectionMiddleware` -> `authMiddleware` -> `compression()` -> static files.
- `authMiddleware` allows a fixed list of open paths, **allows everything when no `app_lock` row exists** (fail-open unlocked mode), passes when `req.session.authenticated`, returns `401` JSON for blocked `/api/*` requests, and serves the lock page otherwise. Your changes must not let the fail-open mode weaken token rules (Work item 2).
- Tables are created with `CREATE TABLE IF NOT EXISTS` in the init block.
- Existing routes (keep byte-for-byte compatible for browser session clients):
  - `POST /api/holdings` - body `{ date, name, asset_class, asset_type?, broker?, txn_type?, buy_price?, quantity?, invested_amount?, currency?, notes?, ticker?, invested_base? }`. Semantics to preserve exactly for session clients:
    - `txn_type` defaults to `buy`; for `sell` the server negates `quantity`, `invested_amount` and `invested_base` itself - callers always send positive magnitudes.
    - If `ticker` is blank it is resolved from `ticker_map` by asset name; if a ticker is present the `ticker_map` row for that asset name is upserted. **This upsert is a hidden write and is restricted for tokens - see Work item 5.**
    - `invested_base` is stored only when the holding currency differs from the default currency; it records the actual base-currency (INR) cost of a foreign-currency buy. The owner's logging convention requires it on every foreign-currency entry. Work item 5 adds explicit validation of this for token creates.
    - After insert, `rebuildAssetLots(name)` runs to keep FIFO lots consistent. Responds `200 { id }`.
  - `GET /api/holdings` (filters `name`, `year`, `month`, `asset_class`, `asset_type`, `broker`, `currency`, `txn_type`; rows include computed `current_value`, `gain_loss`, `gain_loss_pct`), `GET /api/holdings/:id`.
  - Analytics reads: `GET /api/summary`, `GET /api/allocation`, `GET /api/breakdown`, `GET /api/closed-positions`, `GET /api/capital-gains` (`fy`, `year`, `month`, `search`, `asset`), `GET /api/monthly-investments`, `GET /api/vintage-returns`.
  - Reference reads: `GET /api/settings/asset-classes`, `GET /api/settings/asset-types`, `GET /api/settings/brokers`, `GET /api/settings/tickers`, `GET /api/settings/currency`, `GET /api/autocomplete/assets`, `GET /api/assets/names`, `GET /api/ticker-for-asset`, `GET /api/exchange-rate`, `GET /api/price/:ticker`, `GET /api/watchlist`.
  - Session-only and always denied for tokens: `PUT /api/holdings/:id`, `DELETE /api/holdings/:id`, `POST /api/holdings/:id/copy`, `POST /api/holdings/batch-update`, `POST /api/holdings/batch-delete`, `POST /api/holdings/rename-asset`, `POST /api/refresh-prices`, all watchlist writes, all settings writes (including `PUT /api/settings/currency` and its `restore`), `GET /api/export` (dumps every table including settings), `POST /api/import` (wipes and reimports every table), all `/api/lock/*`, and the token management routes you are adding.

## Work items

### 1. Database tables

In the existing init block, add:

```sql
CREATE TABLE IF NOT EXISTS personal_access_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  profile TEXT NOT NULL DEFAULT 'read' CHECK (profile IN ('read','write')),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  token_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  method TEXT NOT NULL,
  route TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  holding_id INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (token_id, key)
);
```

### 2. Token authentication middleware and ordering (fail-safe)

Add `hashToken` (SHA-256 hex), `bearerToken`, `tokenAuth`, `denyToken` (403 `{ error: 'This token is not allowed to use this endpoint' }`), and the token scope gate from Work item 3. Required middleware order: `express.json()` -> `express-session` -> `tokenAuth` -> token rate limiting (Work item 2 bullets) -> **token scope gate** -> `csrfTokenMiddleware` -> `GET /api/csrf-token` route -> `csrfProtectionMiddleware` -> `authMiddleware` -> everything else. The scope gate MUST run before any route handler that can terminate a request, including the early `GET /api/csrf-token` handler and every `/api/lock/*` handler: those are registered BEFORE `authMiddleware` today, so a gate placed after `authMiddleware` would let a token request be answered by them directly. Enforce these rules:

- If the `Authorization` header is absent, call `next()`; session flow proceeds exactly as today.
- If an `Authorization` header IS present but malformed, or the Bearer token is unknown or revoked, return `401 { error: 'Invalid or revoked token' }` immediately. A bad Bearer token must NEVER fall through to cookie auth or to the fail-open unlocked mode, on any route including `/api/csrf-token` and the lock routes.
- Rate-limit invalid-token failures per client IP (reuse the repo's existing in-memory limiter pattern with a `tokenfail:<ip>` key, 60 per hour). Valid tokens get their own per-token bucket: `token:<tokenHash>`, 300 per hour, returning `429 { error: "Token rate limit reached. Slow down and try again later." }`.
- On success, set `req.token` (id, name, profile) and `req.tokenHash`; update `last_used_at` best-effort (try/catch).
- In `csrfProtectionMiddleware`: if `req.token` is set, call `next()`. Session requests unchanged.
- In `authMiddleware`: if `req.token` is set and the path starts with `/api/`, call `next()` (the scope middleware decides). If `req.token` is set and the path is NOT under `/api/`, `denyToken(res)`; never serve app HTML or the lock page to a token. This applies regardless of whether an `app_lock` row exists.

### 3. Token profiles and scope enforcement (default-deny)

The scope gate (registered per Work item 2, before all route handlers) applies only when `req.token` is set. Anything not explicitly allowed for the token's profile gets `denyToken(res)`, including `/api/csrf-token`, all `/api/lock/*`, and all `/api/tokens*`. Path matching: mount the gate at the app root and match against the full original pathname (`req.path` when mounted at root). If you mount it on `/api` instead, `req.path` becomes mount-relative and every whitelist pattern must be written against that - pick exactly one convention, apply it uniformly, and rely on acceptance test 17 (`GET /api/csrf-token` with a token -> `403`) to catch any prefix mismatch.

Profile `read` (the default for every new token) allows exactly:

| Method | Path pattern |
| --- | --- |
| GET | `/api/holdings`, `/api/holdings/:id` (numeric id only), `/api/summary`, `/api/allocation`, `/api/breakdown`, `/api/closed-positions`, `/api/capital-gains`, `/api/monthly-investments`, `/api/vintage-returns`, `/api/watchlist`, `/api/settings/asset-classes`, `/api/settings/asset-types`, `/api/settings/brokers`, `/api/settings/tickers`, `/api/settings/currency`, `/api/autocomplete/assets`, `/api/assets/names`, `/api/ticker-for-asset`, `/api/exchange-rate`, `/api/price/:ticker` |

Profile `write` allows everything in `read` plus:

| Method | Path pattern |
| --- | --- |
| POST | `/api/holdings` (idempotency key required, Work item 4) |

`:id` must match digits only, so `batch-update`, `batch-delete`, `rename-asset` and `:id/copy` can never slip through. `PUT/DELETE /api/holdings/:id` and `GET /api/export` are always denied for tokens. Keep the profiles to these two; do not build a custom per-route ACL system.

### 4. Atomic idempotent transaction creation (tokens only)

For token-authenticated `POST /api/holdings` only (browser session behavior unchanged, keyless allowed there):

- Require an idempotency key from the `Idempotency-Key` header (fall back to `req.body.idempotency_key`). Missing -> `400 { error: "Idempotency-Key header is required for API creates" }`. Validate: string, trimmed length 1-200, else `400 { error: "Invalid idempotency key" }`.
- Compute a payload fingerprint over a canonical form of the create payload: object keys sorted; the declared numeric fields (`buy_price`, `quantity`, `invested_amount`, `invested_base`) normalized as numbers ONLY after strict validation - each, when present, must be a finite number, so reject `NaN`, `Infinity` and non-numeric strings with `400` before fingerprinting (garbage and `null` must never collapse into the same fingerprint); string fields (`date`, `name`, `asset_class`, `asset_type`, `broker`, `txn_type`, `currency`, `notes`, `ticker`) kept exact, no case folding or extra trimming beyond what the route already does. Exclude the `idempotency_key` body field itself. SHA-256 of the canonical JSON. Stable across key ordering and `1700` vs `"1700"` for the numeric fields only.
- Run claim + validation + insert + `rebuildAssetLots` as ONE atomic `better-sqlite3` transaction, invoked with `.immediate(...)` (`BEGIN IMMEDIATE` semantics), not the default deferred mode: a deferred transaction upgrades to a write lock only at its first write statement, and that upgrade can fail with `SQLITE_BUSY` under contention after your claim read has already happened. `better-sqlite3` is synchronous and this app uses one connection; if any second connection or process (for example running `import-excel.js` alongside the server) can touch the same database file, also add bounded busy handling (a short retry loop, then `503 { error: "Database busy, retry" }`). Never send the HTTP response until the transaction has committed or fully rolled back - no `res.*` call may run while the transaction outcome is still pending:
  1. `SELECT` the `(token_id, key)` row. If found:
     - `method`/`route`/`payload_hash` differ -> `409 { error: "Idempotency key reused with a different payload" }` (transaction rolls back).
     - Match: if `holding_id` is set, load that holding. If it still exists -> `200 { id, deduplicated: true }`. If it was deleted since -> `200 { id, deduplicated: true, deleted: true }` and do NOT recreate it (document this in the README API section).
  2. Not found: `INSERT` the claim row (`holding_id` NULL), run the existing validation and Work item 5's token-specific checks, `INSERT` the holding, run `rebuildAssetLots(name)`, `UPDATE` the claim row with the new `holding_id`. The transaction commits all of it or none of it, then respond `201 { id }`.
- With the immediate transaction above, two concurrent replays with the same key should produce exactly one committed holding; the second observes the committed claim row and returns the deduplicated response. Verify this in acceptance test 13 instead of assuming it from the transaction mode.
- Any failure between claim and commit (validation error, DB error, process restart) must leave NO claim row, NO holding row, and NO partial FIFO rebuild, so the same key can be safely retried. Test this explicitly (Work item 9).
- Keyless token create attempts are rejected; session (browser) creates keep today's exact `200 { id }` behavior with no key.

### 5. Token-specific create guards

Apply these only when `req.token` is set; session behavior stays byte-for-byte as today:

- **Ticker map is read-only for tokens.** `POST /api/holdings` currently upserts `ticker_map` when `ticker` is present - a write outside the create's claimed effect. For token requests:
  - `ticker` blank -> resolve from the existing `ticker_map` as today (read-only lookup).
  - `ticker` present and a mapping exists that DIFFERS -> `409 { error: "Ticker conflicts with the existing mapping; change it in the app UI" }`.
  - `ticker` present and NO mapping exists for that asset name -> `409 { error: "Add the ticker mapping in the app UI first" }`.
  - `ticker` present and matching the existing mapping -> proceed, and skip the upsert.
  - Never write `ticker_map` on a token request.
- **`invested_base` required for foreign currencies.** If the resolved holding currency differs from the default currency and `invested_base` is missing/empty on a token create -> `400 { error: "invested_base is required for foreign-currency entries" }` (this is the owner's standing logging convention; the API should refuse to silently break it). Sell entries keep the server's existing sign-negation behavior.

### 6. Token management endpoints + Settings UI

Session-only, and stricter than "session-only" elsewhere: these routes must require `req.session.authenticated === true` explicitly. When no `app_lock` row exists (fail-open mode), they must still refuse: `403 { error: "Set up the app lock before managing API tokens." }`. A token can never manage tokens.

- `GET /api/tokens` -> `{ tokens: [{ id, name, profile, created_at, last_used_at, revoked_at }] }` (never `token_hash`).
- `POST /api/tokens` - body `{ name?, profile? }`: name max 80 chars, default "agent"; `profile` defaults to `read`; any other value -> `400`. Generate `crypto.randomBytes(48).toString("base64url")`, store only its SHA-256 hash, respond `201 { id, name, profile, token: <raw>, created_at }`. The raw token is shown exactly once, in this response only. Never log it, never return it again.
- `POST /api/tokens/:id/revoke` (numeric id) -> set `revoked_at`; `404` if not found or already revoked.

Settings UI: an "API tokens" section: name input + profile selector (default "Read only"; "Read + write" requires an explicit choice and shows a one-line warning that it can add transactions); after creation show the raw token once in a copyable field with a "shown once, store it now" note; a table listing name, profile, created, last used, and a Revoke button per active token. Match existing Settings styling.

### 7. Caching, logging and transport hygiene

- Every response to a token-authenticated request, and every `/api/tokens*` response, must carry `Cache-Control: no-store`. Extend this to all new routes.
- If `public/` contains a service worker that caches API GET responses, it must NEVER cache a request carrying an `Authorization` header or any `/api/tokens*` response. Check and add that exclusion; do not otherwise change UI caching.
- Never `console.log` the raw token, the `Authorization` header, or token hashes. Use `$TEST_TOKEN` style placeholders in docs and tests; never commit a real-looking token.
- The app must be served over HTTPS for tokens to be used safely (they are bearer secrets). Note this in the README; do not assert or change the deployment config.

### 8. Export hygiene

Do NOT add `personal_access_tokens` or `idempotency_keys` to `GET /api/export`, and do NOT let `POST /api/import` accept or wipe them. Token hashes never leave the server.

### 9. Version and README

- Check `package.json` for the current version at implementation time and bump per the repo's convention; do not assume a specific number from this prompt.
- Add a "What's New" section at the top of `README.md` in the established style, plus an API section documenting: `Authorization: Bearer` auth, the two profiles and their exact allowlists, the required `Idempotency-Key` on token creates with the replay/`409`/`deleted:true` semantics, the token create guards (ticker map read-only, `invested_base` required for foreign currencies), the rate limits, and the HTTPS note.

## Acceptance tests (run all, against a DISPOSABLE local database - a temp copy or fresh data dir, never the real data)

Use a locally running instance with the lock configured. Create tokens via the session endpoint or UI. Synthetic data only; do not hardcode real assets, brokers, trips, or dates - use the placeholders shown.

1. No auth: `curl -i http://localhost:<port>/api/holdings` -> `401`.
2. Malformed header: `curl -i -H "Authorization: garbage" .../api/holdings` -> `401`, and the same against `/api/csrf-token` and `/api/lock/status` -> `401` (no fall-through).
3. Unknown/revoked token on any route -> `401`.
4. Read profile: `GET /api/holdings`, `/api/summary`, `/api/capital-gains`, `/api/settings/asset-classes` -> `200`. `POST /api/holdings` with read profile -> `403`.
5. Write profile: keyless create -> `400` (key required). Malformed key (empty / 201 chars) -> `400`.
6. Create with key, synthetic INR entry:
   `POST /api/holdings` with `Idempotency-Key: k-inr-1`, body `{"date":"2026-01-15","name":"API TEST FUND","asset_class":"<existing asset class>","txn_type":"buy","buy_price":100,"quantity":1,"invested_amount":100,"currency":"INR","notes":"api test"}` -> `201 {"id":N}`. No `ticker` field.
7. Foreign-currency entry with `invested_base`:
   `Idempotency-Key: k-usd-1`, body `{"date":"2026-01-15","name":"API TEST ETF","asset_class":"<existing asset class>","txn_type":"buy","buy_price":10,"quantity":2,"invested_amount":20,"currency":"USD","invested_base":1700,"notes":"api test"}` (assuming the default currency is INR) -> `201`, and `GET /api/holdings?name=API%20TEST%20ETF` shows `currency: "USD"`, `invested_amount: 20`, `invested_base: 1700`.
8. `invested_base` validation: same body without `invested_base` -> `400`. An INR-currency create without `invested_base` still succeeds.
9. Sell negation: `Idempotency-Key: k-sell-1`, body like step 7 with `"txn_type":"sell","quantity":1,"invested_amount":10,"invested_base":850` -> stored with negative `quantity`/`invested_amount`/`invested_base` (check via `GET /api/holdings/:id`).
10. Ticker guard: (a) create with a `ticker` when no mapping exists for that asset name -> `409`; (b) create with a `ticker` that conflicts with an existing mapping -> `409`; (c) create with a `ticker` matching an existing mapping -> `201` and `GET /api/settings/tickers` shows the mapping unchanged; (d) a browser-session create with a new ticker still upserts the mapping as today.
11. Replay: repeat the `k-usd-1` request -> `200` same id, `deduplicated: true`; exactly one such row exists.
12. Payload mismatch: same key `k-usd-1`, different quantity -> `409`.
13. Concurrency: fire two identical keyed creates at once (`xargs -P2` or `&`+`wait`) -> exactly one row committed, both responses return the same id, FIFO lots consistent.
14. Rollback: with a temporary fault injected after the claim insert (temporary local-only `throw`, reverted after), confirm: no holding row, no claim row, no partial lot rebuild, and the same key then succeeds cleanly.
15. Restart durability: replay a previously committed key after a server restart -> `200`, `deduplicated: true`.
16. Deleted-resource replay: create with key, delete the holding from the browser UI, replay the same key + same payload -> `200` with the original id and `deleted: true`, no new row.
17. Scope denies with a write token (each `403`): `PUT /api/holdings/<id>`, `DELETE /api/holdings/<id>`, `POST /api/holdings/<id>/copy`, `POST /api/holdings/batch-update`, `POST /api/holdings/rename-asset`, `POST /api/refresh-prices`, `PUT /api/settings/currency`, `GET /api/export`, `POST /api/import`, `GET /api/tokens`, `POST /api/lock/disable`, `GET /api/csrf-token`.
18. Token management auth: with no session cookie, `POST /api/tokens` -> `401` (locked) or `403` (if lock not configured). With a valid session, create a read-profile token, verify `GET /api/holdings` works and `POST /api/holdings` -> `403`. Revoke it -> subsequent use `401`.
19. Rate limits: temporarily lower the invalid-token limit locally, confirm repeated bad tokens -> eventual `429`; revert.
20. Cache headers: `curl -i` any token-authenticated GET and `POST /api/tokens` -> `Cache-Control: no-store` present; any service worker excludes Authorization-bearing requests and `/api/tokens*`.
21. Session flow unchanged: PIN unlock, normal UI add/edit/delete/rename/batch, `GET /api/csrf-token` open, lock page for unauthenticated browsers, keyless browser create still `200 {id}`.
22. Cleanup: delete the synthetic `API TEST *` holdings from the browser UI (tokens cannot delete, by design) and confirm FIFO lots rebuild cleanly.

## Constraints and non-goals

- No new npm dependencies. Built-in `crypto` and the existing in-memory limiter pattern only.
- Do not change the PIN/lock flow, session configuration, CSRF behavior for browser sessions, or any existing route's response shape for session clients.
- Additive migrations only (the two `CREATE TABLE IF NOT EXISTS` statements); no changes to existing data.
- Two predefined profiles only; no custom ACLs, per-token route pickers, expiry, or IP allowlists.
- No webhooks or change-notification machinery. API access only.
- No broker connections, trade execution, or market-data writes. `POST /api/holdings` is a ledger entry, nothing more.
- A token profile is technical capability, not permission: document in the README API section that the calling agent must only log transactions the owner has explicitly dictated after they happened, and must never invent, edit, or delete entries on its own.
- Work and test locally against a disposable database. Do NOT deploy to the production instance and do NOT touch production data as part of this task; deployment, with a database backup first, is a separate step the owner approves explicitly.
- Keep secrets out of git: tokens hashed at rest, raw token only in the creation response, placeholder tokens in docs and tests.
