# Invest More v5.3.1

Self-hosted investment portfolio tracker for any asset class, currency, and broker. Part of a unified suite with Spend Less.

## What's New in v5.3.1

- **Update prompt dismisses reliably offline** — Later/Dismiss now cancels any in-flight reload attempt and its 5s watchdog, stores the dismissed version in sessionStorage, hides the dialog and keeps the floating **Update ready — Reload** pill; same-version focus/visibility/online checks never resurrect the dialog. Offline **Reload now** shows an inline offline note instead of spinning/navigating; the watchdog restores buttons/retry hint only while the dialog is still open and never reopens a dismissed modal. Cache busting: `style.css?v=531`, `shortcuts.js?v=531`, `app.js?v=531`; service worker `invest-more-v19`; version 5.3.1.
- **Tests** — `npm test`.

## What's New in v5.3.0

- **Keyboard shortcuts** — press `?` to open a **Keyboard shortcuts** modal using Invest More's existing modal, input and button tokens in both themes and phone width. `Cmd/Ctrl+K` switches to Holdings (or stays on Closed) and focuses the visible search box, desktop or mobile; `N` switches to Holdings and starts a new transaction (opening the mobile bottom sheet on phones); `Esc` now backs out one layer per press across Confirm, shortcuts, Watchlist edit, Rename, Notes, Edit Holding, mobile transaction and mobile filter sheets; `Cmd/Ctrl+Enter` saves the open edit/notes/rename/watchlist modal or transaction form.
- **One shortcut definition** — added `public/shortcuts.js` as the single source of truth for matching and the sheet. Single-letter keys ignore inputs, textareas, selects and contenteditable fields, respect IME composition, and add no visible phone UI.
- **Cache busting** — `style.css?v=530`, `shortcuts.js?v=530`, `app.js?v=530`; service worker cache bumped to `invest-more-v18`; `/shortcuts.js` added to the unauthenticated static asset list; version 5.3.0.
- **Tests** — `npm test`.

## What's New in v5.2.1

- **Session persistence hardening** — `connect.sid` now includes an explicit `Max-Age` alongside `Expires`, so it is unambiguously a persistent cookie for iOS Home Screen/Safari (matching Scrawl and Relay, which did not report random sign-outs).
- **No anonymous sessions on public traffic** — CSRF tokens are initialized only for already-authenticated sessions. `/`, `/api/session`, `/api/csrf-token`, `/manifest.json`, `/sw.js` and static assets no longer create anonymous session rows or emit `Set-Cookie` headers, removing hundreds of junk sessions and avoiding `Set-Cookie` noise on manifest/asset fetches.
- **Tests** — Added checks for `Max-Age`, absence of anonymous session cookies/rows on public paths, and the existing auth/session suite.

## What's New in v5.2.0

- **API token management rewritten** — Settings opens without waiting on the token list; keys load independently with a loading state, stale-response guard, and error + Retry. Existing keys are compact rows with profile badge, last used, inline two-step Revoke/Confirm, and a separate muted revoked group with two-step Delete permanently. Revoke removes access immediately on screen and rolls back on failure; Delete removes the row immediately and restores its position on failure; creating a key adds its row locally. No list refetch per action. `DELETE /api/tokens/:id` permanently deletes only revoked tokens and clears their idempotency keys; revoke returns the server `revoked_at`.
- **Opt-in manage profile** — `Read + write + delete` adds `DELETE /api/holdings/:id`, copy, batch update/delete and rename-asset to a new explicitly selected `manage` profile. Existing `read` and `write` tokens keep exactly their current access (database migration widens the profile check without rewriting rows).
- **Update reload hardening** — 5-second reload watchdog restores the prompt/pill with a retry hint if navigation stalls; the floating **Update ready — Reload** pill shows **Reloading…** while retrying; reload uses a cleaned `_invest_reload` cache-busting URL; service worker handles `SKIP_WAITING`. Tests: 32 passing.

## What's New in v5.1.1

- **Version bump for update-prompt verification** — No visible or functional changes; this release only advances the version so open v5.1.0 pages can detect the newer server version and show the in-app update prompt.

## What's New in v5.1.0



- **In-app update prompt with a real full reload** — App pages expose `<meta name="app-version">` and the public `GET /api/version` endpoint returns the running version with `Cache-Control: no-store`. When the server version differs, an in-app **Invest More updated** dialog offers **Reload now** and **Later** (Escape dismisses) and warns that reloading clears unsent text; it never auto-reloads. Later keeps a persistent **Update ready — Reload** pill. Reload now registers `/sw.js?v=<new version>`, sends `SKIP_WAITING` to a waiting worker, waits briefly for `controllerchange`, then performs a full `location.reload()`.

- **Detection and service worker** — Version checks run at load, on visibility/focus/pageshow/online, and every 60 seconds. The service worker cache is bumped to `invest-more-v17`; `/api/*` stays network-only and HTML is served with `no-store` so a reload always gets the new page.



## What's New in v5.0.0

### Account Sign-In Replaces the PIN Lock

- **Workspace-style username + password account** — Invest More now uses the same single-account auth as Spend Less and Workspace: username (trimmed, max 50 characters, case-insensitive sign-in) and password (at least 8 characters, at most 72 UTF-8 bytes), hashed with `bcryptjs` at cost 12. Fresh installs require account setup — the app is no longer fail-open. Code: `auth.js`, `server.js`.
- **`bcryptjs` replaces native `bcrypt`** — new password and recovery hashes use `bcryptjs` (pure JS, same library as Workspace/Spend Less, no native build at deploy). Hash format is portable: the migration tests verify existing legacy `app_lock` hashes generated by native `bcrypt` cost 10 (and the older SHA-256 fallback) with `bcryptjs`, and the old bcrypt package was removed. Code: `package.json`, `server.js` (`verifyLegacyAppLockSecret`).
- **Sign-in / setup / migration screens** — a server-rendered, mobile-friendly page (dark-mode aware) with proper form semantics and password-manager attributes (`autocomplete="username"`, `current-password`, `new-password`, show/hide toggle). "Sign in", "Create account", "Migrate account", and "Forgot password?" flows use one `aria-live` error region, generic errors, loading/disabled submit buttons, and never prefill the username from the server.
- **Recovery code kept** — generated at setup and migration (16 uppercase hex characters, 64 bits) and stored only as a bcrypt hash in `users.recovery_hash`; shown once with a copy button and warning. "Forgot password?" asks for username + recovery code + a new password, rotates the recovery code, signs out every other session, and signs this browser in. Settings → Account → **Generate new recovery code** rotates it after confirming the current password.
- **Settings → Account (last card, matching Spend Less)** — shows the signed-in username, change username (current password required), change password (current + new + confirm; signs out other sessions), generate new recovery code, and Sign out. The App Lock card, PIN UI, and **Disable Lock** are gone; account auth cannot be disabled.
- **Endpoints** — `GET /api/session` (`needsSetup`, `needsMigration`, `authenticated`, `username` only when signed in, `usernameRequired`, CSRF token only when signed in, version); `POST /api/setup`; `POST /api/login`; `POST /api/logout`; `POST /api/password`; `POST /api/account/username`; `POST /api/account/recovery-code`; `POST /api/auth/migrate`; `POST /api/auth/recovery`. All `/api/lock/*` endpoints (including `/api/lock/config` and `/api/lock/logout`) were removed. Setup/migrate refuse to overwrite an existing account (409), and setup refuses while a legacy PIN exists (409) so an unauthenticated caller cannot take over a locked app.
- **Rate limiting** — credential endpoints use the existing in-memory limiter at 10 attempts/minute/IP per action (setup, login, migrate, recovery, password, username, recovery-code). In-memory limits reset on server restart (same limitation as before).
- **Hygiene** — login always runs a bcrypt comparison (dummy hash when no account exists) and returns the same "Incorrect username or password" error for wrong username and wrong password; username comparison is timing-safe; migration/recovery credential checks use generic errors; passwords over 72 UTF-8 bytes are rejected instead of silently truncated by bcrypt.
- **Personal access tokens unchanged** — scopes, idempotency, ticker auto-mapping, and rate limits are untouched; existing tokens keep working through migration without reissue. Token management now requires a configured account and a signed-in session (403 when no account exists, 401 when signed out).
- **Service worker** — cache bumped to `invest-more-v16`; all `/api/*` traffic (including `/api/session` and the new auth/account routes) is network-only, and the sign-in page is never cached.

### Migration from the PIN Lock — Read Before Upgrading

- **Back up first** — copy `data/portfolio.db` (and its `-wal`/`-shm` files if present) somewhere safe before deploying.
- **What happens on first load** — an existing PIN install shows a one-time migration screen: *"Invest More now uses a username and password instead of a PIN. Enter your current PIN and choose your new sign-in."* You can enter your current PIN or switch to the recovery code form ("Forgot PIN? Use recovery code"). Legacy bcrypt cost-10 and old unsalted SHA-256 PIN/recovery hashes are verified only for this migration; no PIN-verification endpoint remains afterwards.
- **Atomic migration** — on success the `users` row (bcrypt cost 12 password + recovery hashes) is inserted and the `app_lock` row is deleted in one transaction, then a **new recovery code is shown once**. A wrong PIN/recovery returns a generic error, changes nothing, and counts toward the rate limit. A DB error rolls back so the old PIN still works. Concurrent or repeat migrates after the account exists return 409.
- **API tokens** — personal access tokens keep working through migration with no reissue (both before and after the account exists). Managing tokens in Settings requires the account to be configured first, so complete the migration screen to use the API Tokens card.
- **Sessions** — the cookie name stays `connect.sid` (so existing browser sessions are not invalidated by the upgrade), and sessions authenticated under the PIN before the upgrade remain valid and are upgraded to account sessions on their next request. The browser performing the migration gets a fresh session id.
- **Rollback** — restore the database backup and run the previous version. **After migration, rolling back the code without restoring the DB will lock you out**: the PIN row is gone and the old version has no `users` table.
- **Backups/exports/imports** —
  - `/api/export` continues to export only holdings, categories/types/brokers, ticker mappings, watchlist, settings and FIFO tables. It never includes `users` (password/recovery hashes), legacy `app_lock` PIN hashes, `sessions`, `personal_access_tokens`, or `idempotency_keys`.
  - `/api/import` ignores `users`, `sessions`, `personal_access_tokens` and `idempotency_keys` in an uploaded backup, so a new backup cannot overwrite or resurrect credentials/sessions.
  - A pre-account backup that contains an `app_lock` row is restored into the legacy lock only when the database has no account and no lock yet (landing in the migration flow instead of opening the app or crashing); if an account already exists, the stale `app_lock` field is ignored and credentials are untouched. (Import itself requires a signed-in session, so restoring a JSON backup on a fresh install means creating the account first.)
  - Restoring an old **database file** works too: boot adds the `users` table alongside the existing `app_lock` row and the browser lands on the migration screen, never an open app.

## What's New in v4.24.0

### Auto-Create Ticker Mappings on Token Creates

- **Write-token creates can now use a new ticker** — when `POST /api/holdings` carries a ticker with no mapping yet, the server validates it against Yahoo Finance, creates the mapping uppercased, and inserts the transaction in the same atomic write. No more `409 Add the ticker mapping in the app UI first` for the first buy of a new symbol. Code: `server.js` (`resolveTickerForTokenCreate`, `handleTokenHoldingCreate`).
- **Clear outcomes** — a real quote returns `201 { id, ticker, shortName, currency }` and warms the watchlist price cache with the quote already fetched; an unknown symbol returns `400 Could not resolve ticker "ZZZZQQ" on Yahoo Finance. Check the symbol and retry.`; Yahoo unavailable, timed out (~8s), or rate-limited returns `503 Yahoo Finance is unavailable right now; nothing was written. Retry with the same Idempotency-Key.` Nothing is written on either failure, so the same key and body can be retried after a `503`; use a new key after correcting a symbol.
- **Existing mappings untouched** — tickers compare case-insensitively, so a lowercase `nvda` reuses an existing `NVDA` mapping without rewriting its stored casing; a different ticker still returns `409`. Blank tickers behave exactly as before (reuse an existing mapping, otherwise save blank with no mapping created).
- **Blank-ticker backfill** — when a token auto-creates a mapping, existing rows for that asset name with a blank ticker are filled in inside the same transaction; non-blank tickers are never overwritten.
- **Browser form unchanged** — the session create path still saves any ticker without a Yahoo check (manual/offline entry), and token edits keep the ticker map read-only. Fix a wrong ticker in Settings → Ticker Mapping (updates every row with that name).
- Service worker cache bumped to `invest-more-v15`.

## What's New in v4.23.0

### Expand Full Notes on Tap or Click

- **Tap or click the note icon to read the whole note inline** — the full text opens directly under the transaction row (desktop) or inside the transaction card (mobile), preserving line breaks and long words. Tap/click again to collapse.
- **Nothing shows while collapsed** — the row and card look exactly as before; the truncated hover tooltip and ellipsis preview are gone. There is no preview text in the collapsed state.
- **Only real notes open** — the note icon is enabled only on entries that have a note; entries without one keep the faded icon and it no longer reacts to clicks. Add or change a note from Edit transaction or the **Edit note** link inside the expanded panel.
- Service worker cache bumped to `invest-more-v12`.

## What's New in v4.22.1

### Icon Wordmark Matches Spend Less

- **"Invest" now fills the icon width** — both rows measure ~356px of ink across the 512 canvas (Invest 355.9, More 357.0), the same measure and side padding as the Spend Less icon (Spend 350.8, Less 356.4). Previously "Invest" was 32% narrower than "More", so the top word looked inset.
- **Sizes rebalanced** — `ROW1_SIZE` 140 → 149 and `ROW2_SIZE` 208 → 168 in `generate-icons.py`; matching the two ink widths mathematically caps the size contrast at ~12%, so "More" stays the larger word but the 40% jump from Spend Less is not reachable at equal width.
- **Row gap set for optical consistency** — `ROW_GAP` is an ink-box gap, so Spend Less's 8px sits below the `p` descender and reads as ~41px from baseline to the next capital; Invest More's 8px read as ~9px. Now 39, which gives the same optical spacing.
- Service worker cache bumped to `invest-more-v10` so installed PWAs pick up the new icons.

## What's New in v4.22.0

### Pull Down to Refresh on Phones

- **Phones and phone PWAs pull instead of tapping** — on touch devices in the mobile layout the header refresh icon is gone; pull down at the top of the page to run the same price refresh (holdings, dashboard, and watchlist). A small pill shows "Pull to refresh" / "Release to refresh" / "Refreshing…" as you drag.
- **Desktop and web keep the refresh button** — including a narrow desktop window; nothing changes there.
- Service worker cache bumped to `invest-more-v9`.

## What's New in v4.21.0

### Token Edits — Scoped Single-Entry Corrections (Option A)

- **Write tokens can now edit one existing transaction** — `PUT /api/holdings/:id` (numeric id only) joins the `write` profile; every active write token gains edit access, no rotation needed. Still token-forbidden: deletes, batch operations, copy, rename-asset, price refreshes, settings writes, export/import, and token management. Code: `server.js` (`handleTokenHoldingUpdate`).
- **Partial-update contract** — only the fields present in the edit body change; omitted fields (including stored negative sell values) pass through untouched. Any unknown top-level field (e.g. `note`) is a `400`, and unknown keys inside `expected` are a `400`.
- **Stale-write precondition** — token edits SHOULD send `expected` with the values the edit was based on; if the stored entry changed in the meantime (e.g. a manual UI correction), the edit aborts with `409` instead of overwriting it. Claim lookup runs before the precondition, so an identical retry still replays cleanly with `200 { id, deduplicated: true }`.
- **Token edit guards** — `Idempotency-Key` required (replay/`409`/`deleted:true` semantics identical to creates, including route + method namespacing); ticker map stays read-only (`409` on conflict or unknown mapping); `invested_base` required on foreign-currency entries and on `txn_type` flips; a `txn_type` change requires `quantity` + `invested_amount` in the same edit. Renaming via a token edit renames only that single entry — bulk rename stays browser-only. Session (browser) edits are unchanged (full replacement).
- **Settings UI** — the write profile description now states it can add AND edit individual transactions, and lists what it cannot do. Manage in Settings → API Tokens.

## What's New in v4.20.1

### API Tokens — Desktop-Only Management UI

- **Mobile shows a notice instead of cramped controls** — the API Tokens card's create/revoke controls don't fit small screens, so on mobile (≤768px) the section shows a short note that token management is available on the desktop version. No server change.

## What's New in v4.20.0

### Personal Access Tokens — Scoped API Access for Approved Agents

- **Two token profiles** — every token is `read` (default, portfolio/reference GETs only) or `write` (read plus `POST /api/holdings` for single ledger entries). Nothing else is token-reachable: edits, deletes, batch ops, renames, price refreshes, settings writes, import/export, auth/account routes, and token management itself stay browser-session-only. Code: `server.js` (`tokenAuth`, `tokenScopeGate`).
- **Atomic, idempotent creates** — token creates require an `Idempotency-Key`; claim + validation + insert + FIFO rebuild commit as one `BEGIN IMMEDIATE` transaction, so concurrent replays create exactly one row and any failure leaves nothing behind for a safe retry. Code: `server.js` (`handleTokenHoldingCreate`).
- **Token create guards** — the ticker map is read-only for tokens (unknown/conflicting tickers are a `409`, map them in the app UI first) and `invested_base` is required on foreign-currency entries. Session (browser) creates are unchanged.
- **Manage in Settings → API Tokens** — name + profile picker (write shows a warning), one-time copyable token, per-token revoke. Tokens are SHA-256 hashes at rest; the raw value exists only in the creation response.
- **No database change to existing tables.** Two new tables (`personal_access_tokens`, `idempotency_keys`); export/import ignore them.

## API Tokens

Tokens authenticate with `Authorization: Bearer $TEST_TOKEN`. Serve the app over HTTPS before using tokens — they are bearer secrets and travel in one header.

A token profile is technical capability, not permission: only log transactions the owner has explicitly dictated after they happened, and only edit the specific entry the owner has explicitly named. Flag suspected mistakes for owner approval before changing them. Never invent or delete entries on the agent's own initiative.

### Profiles and allowlists

- `read` (default) — `GET` only: `/api/holdings`, `/api/holdings/:id` (numeric id), `/api/summary`, `/api/allocation`, `/api/breakdown`, `/api/closed-positions`, `/api/capital-gains`, `/api/monthly-investments`, `/api/vintage-returns`, `/api/watchlist`, `/api/settings/asset-classes`, `/api/settings/asset-types`, `/api/settings/brokers`, `/api/settings/tickers`, `/api/settings/currency`, `/api/autocomplete/assets`, `/api/assets/names`, `/api/ticker-for-asset`, `/api/exchange-rate`, `/api/price/:ticker`.
- `write` — everything in `read`, plus `POST /api/holdings` (single creates) and `PUT /api/holdings/:id` (single-entry edits, numeric id only). Both require an idempotency key.
- `manage` — everything in `write`, plus `DELETE /api/holdings/:id`, `POST /api/holdings/:id/copy`, `POST /api/holdings/batch-update`, `POST /api/holdings/batch-delete` and `POST /api/holdings/rename-asset`. Settings, watchlist, prices, import/export, account and token management stay owner-session-only.
- Everything else (`DELETE`/copy/batch/rename for `read`/`write`, refresh-prices, all watchlist/settings writes, export, import, `/api/session`, `/api/setup`, `/api/login`, `/api/logout`, `/api/password`, `/api/account/*`, `/api/auth/*`, csrf-token, token management) returns `403` for tokens. Unknown, revoked, or malformed tokens return `401` and never fall through to session auth. Non-`/api` paths are never served to tokens.

### Creating transactions (write tokens)

- Send the key in the `Idempotency-Key` header (or `idempotency_key` body field). Missing key → `400`; empty/overlong key → `400`.
- Fresh create → `201 { id, ticker, shortName, currency }` (`shortName`/`currency` come from the Yahoo probe when a mapping was auto-created; empty string otherwise). Replaying the same key with the same payload → `200 { id, deduplicated: true }` (no new row). Same key with a different payload → `409`. If the original holding was later deleted in the UI, replaying returns `200 { id, deduplicated: true, deleted: true }` and does NOT recreate it.
- Keep `buy_price`/`quantity`/`invested_amount`/`invested_base` as finite numbers (`1700` and `"1700"` are treated the same; `NaN`/`Infinity`/non-numeric strings are rejected with `400`).
- `ticker` may be blank (resolved from the existing mapping; saved blank if none), match the existing mapped ticker for that asset name case-insensitively, or name a new ticker with no mapping — the server validates it against Yahoo, stores the new mapping uppercased, and returns `201`. A mapped asset with a different non-blank ticker → `409` (fix it in Settings → Ticker Mapping). Yahoo does not know the symbol → `400`; Yahoo unavailable, timed out, or rate-limited → `503` with nothing written (retry the same key and body after `503`; a corrected symbol needs a new key). Token requests still only auto-map on create; token edits keep the ticker map read-only.
- Foreign-currency entries (currency differs from the base currency) require `invested_base` → else `400`. Sell entries keep the server's sign-negation (send positive magnitudes).

### Editing transactions (write tokens)

- `PUT /api/holdings/:id` with a partial body — `date`, `name`, `asset_class`, `asset_type`, `broker`, `txn_type`, `buy_price`, `quantity`, `invested_amount`, `invested_base`, `currency`, `notes`, `ticker`, plus `idempotency_key` and `expected`. Omitted fields are preserved (never zeroed or blanked); any other top-level field → `400 { error: "Unknown field: <name>" }`.
- Send positive magnitudes for provided `quantity`/`invested_amount`/`invested_base`; the server applies the sign for the merged `txn_type` (negative for sells). Omitted stored values keep their exact stored signs — a notes-only edit on a sell never re-negates anything. `buy_price` is never signed (positive for buys and sells, as the UI sends it).
- SHOULD send `expected` with the stored values the edit is based on (same field names and value rules: numerics as numbers, `txn_type` case-insensitive, everything else exact-string). If the entry changed since the agent read it → `409 { error: "Holding changed since you read it; re-read and retry" }`, and nothing is written.
- Send the key in the `Idempotency-Key` header (or `idempotency_key` body field). Fresh edit → `200 { id }`. Exact replay (claim found first, before `expected` and existence checks) → `200 { id, deduplicated: true }`, even if `expected` looks stale or the holding was deleted since (`200 { id, deduplicated: true, deleted: true }`, never recreated). Same key with a different payload → `409`; same key on a different holding id → `409` (route mismatch); a key used for a create reused on an edit (or vice versa) → `409` (method mismatch).
- `ticker` is read-only as for creates: blank resolves from the existing mapping, a non-blank value must match it exactly, else `409`.
- A foreign-currency entry (merged currency differs from the base currency) with a missing/empty `invested_base` → `400`; converting an entry to the base currency clears `invested_base`.
- Changing `txn_type` requires `quantity` + `invested_amount` in the same edit → else `400` (a foreign-currency flip also requires `invested_base`), because the stored values carry the old sign.
- Renaming via a token `PUT` renames only that single entry — bulk rename stays in the browser UI.
- Browser-session edits are unchanged: keyless, full replacement, response `{ success: true }`.

### Rate limits and caching

- Invalid-token failures: 60/hour per client IP, then `429`. Valid tokens: 300 requests/hour per token (`429 { error: "Token rate limit reached. Slow down and try again later." }`).
- Every token-authenticated response and every `/api/tokens*` response carries `Cache-Control: no-store`; the service worker never caches `Authorization`-bearing requests or token responses.
- Token management (`GET /api/tokens`, `POST /api/tokens`, `POST /api/tokens/:id/revoke`) requires a signed-in browser session **and** a configured account (403 when no account exists, 401 when signed out).

Example:

```bash
curl -H "Authorization: Bearer $TEST_TOKEN" http://localhost:3001/api/summary
curl -X POST http://localhost:3001/api/holdings \
  -H "Authorization: Bearer $TEST_WRITE_TOKEN" \
  -H "Idempotency-Key: k-inr-1" \
  -H "Content-Type: application/json" \
  -d '{"date":"2026-01-15","name":"API TEST FUND","asset_class":"<existing asset class>","txn_type":"buy","buy_price":100,"quantity":1,"invested_amount":100,"currency":"INR","notes":"api test"}'
curl -X PUT http://localhost:3001/api/holdings/123 \
  -H "Authorization: Bearer $TEST_WRITE_TOKEN" \
  -H "Idempotency-Key: k-edit-1" \
  -H "Content-Type: application/json" \
  -d '{"notes":"corrected by owner","expected":{"notes":"api test"}}'
```

## What's New in v4.19.5

### Self-Hosted Fonts — Same Typography on Web, Mobile, and Offline

- **Outfit + Fraunces are now served locally** from `public/fonts/` with `@font-face` in `style.css`; Google Fonts and its preconnects are gone. The app no longer depends on an external font CDN and renders the same display typography on desktop, mobile, and offline/PWA.
- **Lock screen matches the app** — the generated PIN lock page now uses the same self-hosted Outfit/Fraunces pair instead of Google-hosted Inter.
- **Offline-safe** — both WOFF2 files are precached in `invest-more-v7`; only ~100 KB total including license files.
- **No server or database change.** Static assets are network-first.

## What's New in v4.19.4

### Refresh Button Animation + Top Loser Today

- **Refresh button now spins** — the header refresh button kept its icon but swapped it for `…` / `✓ N`. It now spins the icon in place (`.header-icon-btn.spinning svg` → `@keyframes spin`, 0.8s) and reports via a toast (`Updated N prices` / error) — matching Spend Less. Code: `public/app.js`, `public/style.css`.
- **Top Loser Today card** — the Dashboard summary strip now shows a `Top Loser Today` card mirroring `Top Gainer Today` (worst day-change % among held assets). Both cards share one render branch (`isMover`); the loser is only emitted when the change is actually negative. Code: `server.js` (`/api/summary` → `summary.top_loser`), `public/app.js` (`renderDashboard`).
- **No database change.**

## What's New in v4.19.3

### Fix — Android Status Bar Now Follows the Dark Theme

- **Status-bar tint matches the active theme** — on Android the top strip stayed cream (`#f5efe6`) in dark mode because `<meta name="theme-color">` was a fixed color. It's now set to `#000000` in dark and `#f5efe6` in light. Code: `public/index.html` (zero-flash inline head script), `public/app.js` (`updateThemeColor()` called from `applyTheme()`).
- **Works with the manual toggle** — the meta is updated in JS (not via a `media` query) so the in-app Auto/Light/Dark override is covered, and it's set before first paint to avoid a flash.
- **iOS unchanged** — iOS ignores `theme-color`; its status bar is driven by the static `apple-mobile-web-app-status-bar-style` and already renders dark via the page background.
- **No server or database change.** Static assets are network-first, so no service-worker cache bump is needed.

## What's New in v4.19.2

### Security — App Lock Setup Hardened + Brute-Force Rate Limiting

- **Lock setup can no longer overwrite an existing lock** — `POST /api/lock/setup` is reachable before unlock (by design) but used `INSERT OR REPLACE` with no guard, so while the app was locked anyone could POST a new 6-digit PIN, replace the real one, and have the request marked authenticated — a full lockout/takeover. The route now returns `409 App lock is already configured.` when a lock exists; `Disable`/`Recovery` still delete the lock so setup becomes available again. Code: `server.js` (`/api/lock/setup`).
- **Rate limiting on the lock endpoints** — `/api/lock/unlock`, `/api/lock/disable`, and `/api/lock/recovery` are limited to 10 attempts/min/IP (returns `429`), backed by an in-memory map swept every 5 min — matches Spend Less. Code: `server.js` (top-of-file limiter + the three lock routes).

## What's New in v4.19.1

### Vintage — Closed Excluded (Open-Only, like By Category)

- **No more phantom vintage** — `GET /api/vintage-returns` now excludes fully-closed assets (`netQty≈0` e.g. SBI ELSS) — vintage line no longer inflates as NAV climbs for sold funds.

## What's New in v4.19.0

### Holdings — Buy/Sell Filter + FIFO Footer Fix + Broker/Platform

- **Buy/Sell filter** — new `Buy/Sell: All/Buy/Sell` after `Broker/Platform` (`GET /api/holdings?txn_type`) — web same row (7 filters), mobile full-width. When `Buy/Sell` is set, footer shows signed net of filtered rows; otherwise FIFO open `1,687,189` matching Dashboard.
- **Holdings footer open-only** — was signed net `1,540,673`; now FIFO `remaining*costPerUnit` skipping closed (`SBI ELSS 145k` gap) — `2 entries` closed shows `0/0/0 · Closed — see Closed tab (Realized ₹1,026)`.
- **Broker → Broker/Platform** label uniform.

## What's New in v4.18.0

### Invested Over Time — Dual Line Restored + Monthly Cumulative Fix

- **Invested vs Portfolio Value restored** — `Invested Over Time` card shows both `Invested (FIFO open cumulative)` and `Portfolio Value (current)` trend lines again (was invested-only in 4.16.0).
- **Monthly cumulative excludes closed** — `GET /api/monthly-investments` cumulative now sums FIFO open remaining cost only; closed proceeds `762.91` no longer inflates the total.

## What's New in v4.17.0

### Rename — Portfolio Value → Invested Over Time

- Summary card `Portfolio Value` renamed to `Invested Over Time` to reflect it plots invested over time, not NAV.

## What's New in v4.16.0

### Value Trend — Invested Only

- Removed synthetic `Portfolio Value` line; chart showed invested only (reverted in 4.18.0).

## What's New in v4.15.0 / v4.14.0

### Value Trend Visual Tweaks

- `v4.14.0` removed fills to separate `Invested` vs `Portfolio Value` lines; `v4.15.0` reverted fill.

## What's New in v4.13.0

### Chart Tooltip — Current Value → Current

- Tooltip label now `Current` to match summary cards.

## What's New in v4.12.0

### Charts — Expense-Style Tooltips + Horizontal Bar Fixes

- Removed legends; external tooltip card like Spend Less.
- Fixed horizontal `By Category` bar X-axis/grid.

## What's New in v4.11.0

### Bar Transparency

- **Dashboard bars now 20% transparent** — `Current Value` horizontal bars (By Category) and `Monthly Investments` stacked bars use `hexToRgba(color, 0.8)` via new `hexToRgba()` helper, matching Spend Less v4.1.0's airy 80% opacity (was solid). Same hues, just glassy.

## What's New in v4.10.0

### Holdings — Notes Tooltip Shows Note

- Hovering the notes icon now shows the actual note (truncated to 60 chars with `…` at word boundary, collapsed whitespace) instead of generic `View notes`. Empty notes still show `Add note` faded. Applies to both table rows and mobile cards (`public/app.js` `noteTooltip`/`escAttr`).

### Closed — Lots Filters Now Auto + CSV Parity with Holdings

- **No more Filter button** — `Capital Gains Lots (FIFO)` filters on type (`input` debounced 300ms for Search, `change` for Year/Month) exactly like Holdings (`public/app.js` `debounce(loadClosed,300)`).
- **CSV download** — `Filter` replaced by `↓ CSV` (50/50 `Reset | ↓ CSV` via `holdings-filter-actions`, same `filter-reset-btn flex:1` on web + `filter-actions button flex:1` on mobile). CSV exports the currently filtered lots (`GET /api/capital-gains?search=&year=&month=&fy=`) as `Asset,Buy Date,Sell Date,Qty,Cost,Proceeds,Gain,Type,Days` → `portfolio-lots-YYYY-MM-DD.csv`.
- **Totals row moved** — `LTCG/STCG` totals are now a full-width faint bar (`holdings-summary-bar #cg-summary`) below the `Reset|CSV` row above the table, not an inline span beside the old Filter button — matches Holdings footer placement. Mobile bottom sheet no longer auto-closes on Filter/Reset; stays like Holdings (open/close via chip/close/overlay).

## What's New in v4.9.0

### Closed — Period Filter (Universal, Not FY) + Mobile Parity
- **FY → Period** — `Capital Gains Lots (FIFO)` now filters by `Period` (`Year [All▼]` 2020-2032 + `Month [All/January…December]`) and `Search` (asset name), not `FY 2026-27` text box. `FY Apr→Mar` kept for backward compat (`?fy=` still works), but `?year=2026&month=08` is universal (Jan→Dec) for `THB`/`USD`/`EUR`. See `server.js` `/api/capital-gains?year=&month=&search=`.
- **Mobile** — `Closed` now has `Mobile search bar + Filters chip → bottom sheet` (like `Holdings`), `Year`/`Month`/`Search` inside the sheet, `Reset` clears all. Desktop keeps `Filters` row inline + `Filter` button. No horizontal scroll (`Closed` tables hide `≤768px`, card stacks show).

### Edit — Ticker Alignment on Web
- `Edit Holding` `Ticker` hint `Optional for sells — only needed for live prices. Asset name is enough.` was a separate grid item to the right of the field → now inside the `Ticker` label below the input (`<small>`), so it stacks vertically and aligns to the field (same as `Proceeds` hint). Applies to `Add` too.

## What's New in v4.8.0

### Holdings Footer — Dual Currency & Clear Labels
- **Clearly spelled out** — footer now `7 entries — Invested: ₹X | Current Value: ₹Y | P&L: ₹Z` (was `entries | Invested: …`). Uses `—` and full `Current Value`.
- **Foreign also shown** — when filtered rows are single foreign currency (e.g. `USD` with base `INR`), footer appends ` (USD: Invested $A | Value $B | P&L $C)` using raw `invested_amount`/`current_value` in that currency. No double-count for mixed-currency views.

### FX & Edit Fixes
- **USD sell FX fixed** — `FIFO` proceeds now convert `sell price (USD) × FX` to base `INR` when `invested_base` is not manually entered; when you fill `Proceeds received in INR` (e.g. Tesla `₹40,000`), that manual base value is used directly. Closed `Proceeds` for Tesla now correctly shows `₹40,000` (was `₹398` from unconverted USD).
- **Edit popover** — `Invested in INR` box now correctly shows `Proceeds received in INR` when editing a `Sell` with `USD` currency (was stuck on `Invested`). Both `Buy/Sell` and `Currency` toggles now reword the box. `Ticker` is now optional for sells (hint: “only needed for live prices”).

### Closed Mobile — No Horizontal Scroll
- `Closed` tab tables (`Closed Positions` 7-col, `Lots` 9-col) now hide on mobile `≤768px` and show card stacks (`#closed-mobile-cards`, `#cg-lots-mobile-cards`) like `Holdings`/`Dashboard` (`pivot-mobile-cards`).

## What's New in v4.7.0

### Holdings → Sell UX Now Unambiguous (Option A)
- **Dynamic labels** — `Buy/Sell` toggle renames `Price` → `Buy Price (per unit)` / `Sell Price (per unit)`, `Quantity` → `Quantity` / `Quantity Sold`, `Amount Invested` → `Amount Invested` / `Proceeds`. Placeholders switch too (`e.g. 88.06` for sell). `Ticker` hides on sell.
- **Hint** — `Proceeds = Sell Price × Quantity Sold` appears only for sells (`visibility:hidden` when buy, so vertical alignment stays level).
- **Vertical alignment fix** — Holdings form grid now `align-items: start` with `min-height` hint; the `Proceeds` field no longer sits higher than `Quantity Sold`/`Currency` when sell is selected. See `public/style.css` `.grid` / `.field-hint`.

### Closed Tab — Currency-Aware Tax Hint
- **Generic vs India** — `Capital Gains Lots (FIFO)` description now checks `baseCurrency`. `INR` → `12.5% LTCG (Sec 112A) above ₹1,25,000 for equity >12mo — check current FY rules.` Non-INR → `FIFO — indicative, tax rules vary by country.` Prevents showing Indian exemption to US/EU users.
- **Rule in `AGENTS.md`** — added `Tax Law Maintenance` section: before any release, verify FY's 112A rate/exemption/holding period with CBDT and update `public/app.js` hint + `server.js` `gain_type` (>365d).

## What's New in v4.6.0

### Realized vs Unrealized — FIFO Cost Basis + Closed Positions
- **Bye phantom P&L** — `Dashboard` summary now splits `Invested (Open)` / `Current Value (Open)` / `Unrealized P&L` / `Realized P&L` / `Total P&L`. Full switch `SBI ELSS → Nifty 50` nets `Invested +1,45,702` to open, `Current Value` unchanged, `Realized +1,45,702` instead of lingering +1.45L as phantom.
- **FIFO lots** — `realized_lots` table built per asset on every `POST/PUT/DELETE` of holdings (`server.js` `rebuildAssetLots`). Sells consume oldest buys first; per-lot `gain`, `holding_days`, `LTCG (>365d)` vs `STCG`. Handles full and **partial** sells (partial leaves remaining qty/cost in pivot).
- **Closed Positions** — new `Closed` tab + `GET /api/closed-positions` aggregates fully-closed assets (`total_qty/cost/proceeds/realized_gain`) and per-lot table.
- **Capital Gains API** — `GET /api/capital-gains?fy=2026-27&asset=` filters by FY (Apr-Mar) and summarizes `ltcg/stcg` for tax. Used by Closed tab's FY filter.
- **Breakdown/Allocation/Monthly now open-only** — pivot, allocation, and `total_current_value` sum only open positions (`net qty × price` with `buy_price` fallback if no Yahoo price yet). Holdings ledger still keeps every transaction.
- **Export/import includes** `realized_lots` + `closed_positions` and rebuilds on import.

## What's New in v4.5.0

### Dashboard & Holdings — Mobile Cards Now Glanceable (Option B)
- **P&L % in header** — every mobile card header now shows both absolute P&L (`₹12,340`) and percentage (`4.20%`) stacked and color-coded (green/red). Category headers, asset cards, TOTAL card, and holdings cards all follow it. Web tables unchanged — desktop keeps its 9/15-column tables.
- **2×2 financial grid** — pivot category/asset/TOTAL cards use a 2-column grid: Invested | Current Value / Return% | XIRR. Holdings cards: Invested | Current Value / Qty @ Price | Current Price. Replaces the previous vertical `Units`-first list.
- **Secondary context line** — pivot assets show a faint foot line: `10.5 units @ avg ₹9,523 · Now ₹1,200`. Holdings meta is split into two lines: `BUY Equity · INR` on top, `date · broker` faint below (was one crammed line).
- **Day change clearer** — pivot assets prefix `Day:` and keep colored arrow.
- **Divider + spacing** — thin divider separates header/meta from grid; nested asset cards stay on `var(--bg)` vs page cards `var(--surface)`. Same `Outfit`/`Fraunces` fonts, only mobile cards changed.

## What's New in v4.4.0

### Holdings — Batch Bar Matches the Expense Tracker
- **Select All (mobile)** — the mobile batch bar now has a **Select All / Deselect All** toggle that selects every visible holding at once (label flips based on state). Desktop keeps its table-header "select all" checkbox.
- **"Clear Selection" → "Clear"** — nomenclature now matches the expense tracker.
- **Buttons restyled** — Apply and Clear now use the same ghost `.btn-secondary` style as the expense tracker's batch bar (transparent, theme-aware border/text) instead of the solid accent Apply button, so light and dark mode look consistent.

## What's New in v4.3.0

### Holdings — Batch Bar Now Honors the Theme
- **Batch action bar restyled** — the bar is now a soft strip that adapts to the theme (light and dark), matching the app's design language. In dark mode the Apply/Clear buttons were white-on-white (invisible) — fixed. The dropdown, Apply, and Clear all use theme colors.
- **Batch dropdown matches the buttons** — the batch action select is now the same height (34px) and styling as the adjacent Apply/Clear buttons (fixes the misaligned field on Safari and other browsers).

### Holdings (Mobile) — Long-Press to Select
- **Card checkboxes removed** — on mobile, holdings cards are no longer selected via a checkbox.
- **Long-press a card to select it** — hold ~0.5s to toggle selection: the batch bar appears, the card gets an accent highlight, and a haptic buzz confirms it.
- **Tap-to-toggle while the batch bar is open** — once the batch bar is visible, plain taps on other cards toggle them too, making multi-select fast (same pattern as the expense tracker's reports).
- Long-press on action buttons is ignored (buttons keep working), finger-move cancels (scrolling stays safe), and the native long-press context menu is suppressed.
- **Web unchanged** — the desktop table keeps its per-row checkboxes and Select All.

## What's New in v4.2.1

### Settings (Mobile) — Ticker Mapping No Longer Side-Scrolls
- **Asset names wrap instead of overflowing** — the last remaining horizontal-scroll spot is fixed: on mobile, the Ticker Mapping table's asset-name column is narrowed (~50%) and long asset names now wrap onto multiple lines (no ellipsis, nothing truncated). The ticker input and action buttons keep their natural width.
- **Mobile is now fully side-scroll free** — dashboard, holdings, watchlist, and settings all fit the screen width with no horizontal scrolling.
- **Web unchanged** — the desktop ticker table keeps its fixed layout and single-line names.

## What's New in v4.2.0

### Dashboard (Mobile) — Expandable Category Cards
- **Tap a category card to reveal its assets** — each category card is now an accordion: tapping the header expands a sub-card per asset (name, type, day change, units, invested, current value, current price, XIRR). Only one category is open at a time; the TOTAL card stays static.
- **Asset type always visible** — the asset name clamps to two lines with an ellipsis when long, and the type label sits on its own row underneath so it's never hidden.

### Holdings (Mobile) — Reset & CSV Outside the Filter Popover
- **Reset and ↓ CSV are always visible** — they moved out of the Filters bottom-sheet into their own row beside the search bar (matching the expense tracker's reports tab). The popover now only holds the search + year/month/category/broker/currency selectors.
- **Reset clears the mobile search box too.**

### Form Field Colors — Dropdown vs Text Input
- **Dropdowns use the second-level color** — every `select` (add/edit forms, filters, settings) now uses the `--surface` (second sepia) background; **text inputs keep the near-white `--elevated` background**. Applied on mobile and web, matching the expense tracker's pattern.

### Web — Holdings Filters Row Full Width
- **Filters row spans the full card** — the year/month/category/broker/currency selectors are widened ~10–20% and the search box absorbs the rest, so the first row fills the width like the Reset/CSV row below it.

## What's New in v4.1.0

### Mobile — No Horizontal Scrolling
- **Holdings tab → transaction cards** — on mobile (≤768px), each transaction renders as a card instead of the 14-column table: asset name + P&L (colored), buy/sell badge · date · broker · category · currency, and a 2×2 grid (Invested, Current Value, Current Price, Qty) with the usual edit/copy/notes/delete actions. P&L % and buy price are dropped from the mobile card only; the desktop table keeps every column.
- **Dashboard → category cards** — the Category Breakdown pivot table becomes category-level cards on mobile (category name + P&L, asset count, Invested / Current Value / XIRR) plus a TOTAL card. Assets stay collapsed on mobile; the desktop pivot table is unchanged.
- **Watchlist → cards** — each watchlist item renders as a card (name + price, ticker + source badge, actions) on mobile.
- **Desktop unchanged** — the web/desktop layout, tables, and columns are exactly as before; the mobile cards are hidden and only tables show.
- **Batch select works on cards** — card checkboxes feed the same batch action bar (update category/type/broker, rename, delete) as the desktop table.

## What's New in v4.0.0

### Rebrand — "Invest More"
- **New name** — the app is now called **Invest More** (was "Portfolio+") everywhere: browser tab title, header, PWA install name, iOS home-screen title, lock screen, and server startup log
- **New icons** — all icons (favicon, PWA icons, apple-touch-icon) redesigned as a **Fraunces wordmark** — the same serif as the header title — with "Invest" and "More" stacked on two rows in sepia on a dark rounded square, baked as vector paths so they render identically on every platform
- **Same app, new look** — no data or functionality changed; only branding and icons

## What's New in v3.15.0

### New Transaction Form Fixes
- **Asset Name no longer overlaps Category** — the Asset Name input (which uses an autocomplete wrapper for the suggestions dropdown) was keeping its default intrinsic width instead of filling its grid column, causing it to spill over the Category dropdown next to it. All form inputs/selects now fill their grid cell (`width: 100%`).
- **FAB reads "New transaction"** — the floating action button now shows a text label ("New transaction", lowercase "t") alongside the plus icon, matching the Spend Less "Add expense" FAB style. It changed from a plain circular icon button to a pill-shaped button with text.
- **Removed drag handle** — the little horizontal drag bar at the top of the New Transaction and Filters bottom-sheet pop-overs has been removed.

## What's New in v3.14.0

### Warm Sepia Light Theme
- **Warm off-white background** — light theme now uses a warm, sepia-tinted off-white (`#f5efe6` page / `#fdfbf7` cards) instead of cool gray (`#f4f4f4`) / pure white (`#ffffff`); easier on the eyes for long sessions
- **Complementary palette retinted warm** — text (`#2c241b`), secondary/faint text (`#6b5c4c` / `#9a8a7a`), borders (`#e8ddd0` / `#ede5d8`), and focus glows (`rgba(44,36,27,0.06/0.11)`) all shifted warm so cards, inputs, dividers, and active states feel cohesive on the sepia background
- **PWA + lock screen updated** — `meta theme-color`, `manifest.json` `background_color`/`theme_color`, and the server-rendered lock page (`server.js`) all now use the sepia tokens so the standalone/PWA chrome and pre-auth screen match the app

### Dark Theme Contrast Lift
- **More hierarchy in dark** — dark `--surface` lifted from `#0a0a0a` → `#141414` and borders from `#1f1f1f` → `#2a2a2a` (`--border-subtle` `#161616` → `#1e1e1e`) so cards lift off the pitch-black `#000000` page; lock-screen dark borders updated to `#232323` to match
- **Applies to both `data-theme="dark"` and `prefers-color-scheme` fallback** — no change to accent or semantic colors

## What's New in v3.13.2

### Dark Mode Fix
- **Pitch black background** — dark mode `--bg` changed from `#0a0a0a` to `#000000` for a true pitch-black background, matching Scrawl's dark theme

## What's New in v3.13.1

### Remaining Emoji Cleanup
- **Lock badge** — replaced 🔒 emoji with inline SVG padlock icon in the App Lock section
- **Recovery warning** — replaced ⚠ emoji with inline SVG warning triangle icon in the PIN setup recovery message

## What's New in v3.13.0

### Theme Flash Fix
- **Zero-flash dark mode** — inline `<script>` in `<head>` sets the correct theme before the first paint; no more white flash on dark-mode devices
- **CSS media query fallback** — `@media (prefers-color-scheme: dark)` applies dark variables even before JS runs, covering edge cases

## What's New in v3.12.0

### Skeleton Loading
- **Shimmer placeholders on page load** — summary cards, pivot breakdown table, and holdings table show animated skeleton placeholders while data loads from the server
- **Instant perceived speed** — the page structure appears immediately instead of blank containers, reducing perceived load time on slow connections
- **Zero impact after load** — skeletons are pure HTML that gets overwritten when real data arrives; no residual code or styling
- **Works on mobile and desktop** — responsive skeleton shapes adapt to container width

## What's New in v3.11.0

### Emoji Purge — SVG Icons Everywhere
- **All action buttons now use SVG icons** — edit (pencil), delete (trash), copy (clipboard), notes (file), save (checkmark) are all inline SVGs that inherit `currentColor`
- **Consistent cross-platform rendering** — no more emoji differences between Windows, Mac, iOS, and Android
- **Settings list buttons** — save (💾) and delete (🗑️) replaced with SVG checkmark and trash icons
- **Watchlist actions** — edit and delete buttons now use SVGs
- **Ticker table** — save and delete buttons converted to SVGs

## What's New in v3.10.0

### Design Overhaul — Monochrome Design Language
- **Complete visual redesign** — unified design language shared with Spend Less and other suite apps (Dictation Tool, DocuChat AI)
- **Inter font** — switched from system fonts to Inter via Google Fonts
- **Monochrome accent** — replaced blue (#3b82f6) with near-black (#111) in light mode, near-white (#f5f5f5) in dark mode
- **No shadows** — surfaces rely on subtle borders instead of box-shadow
- **Compact spacing** — smaller buttons (34px height), tighter card padding, reduced font sizes
- **Segmented navigation** — tab bar as glassmorphic segmented control (desktop) / bottom tab bar (mobile)
- **Lock screen redesigned** — monochrome design with prefers-color-scheme dark mode support

### Theme Toggle
- **Settings → Theme** — segmented control (Auto / Light / Dark) at the top of the Settings tab
- **Auto** follows device theme (default); Light/Dark force a specific mode
- **Persisted in localStorage**

### Category Colors
- **Color picker per category** — each category in Settings now has a clickable color dot; click to open native color picker
- **Colors stored in database** — `color` column added to `asset_classes` table
- **Propagated to all charts** — By Category chart, Monthly Investments, Investment Vintage all use the custom colors
- **Fallback palette** — categories without a custom color use a muted default palette

### Refresh Prices Button
- **SVG icon** — replaced the 🔄 emoji with a clean SVG refresh icon (circular arrows)
- **Icon-only button** — no text label, just the icon in a properly centered 28×28px button matching the header design language
- **Loading states** — shows "…" while fetching, "✓ N" on success, "✗" on error

### FAQ Updates
- Added category colors FAQ
- Added theme toggle FAQ

## What's New in v3.9.0

### XIRR Column in Category Breakdown
- **XIRR (annualized return)** — new column in the pivot table showing XIRR at asset, category, and portfolio levels
- **Newton-Raphson solver** with bisection fallback for robustness
- **Handles multiple buys per asset** — accounts for SIP timing and amounts correctly
- **Sell-aware** — sell transactions contribute as positive cash inflows
- **CAGR fallback** — single-transaction assets compute direct CAGR (no iteration needed)
- **Category-level XIRR** — combines all cash flows within a category, including zero-cost assets (RSUs/gifted shares)

### FAQs Section
- **11 accordion-style FAQs** added to the Settings tab covering dashboard, transactions, filters, watchlist, currency, tickers, XIRR, export, and app lock
- **Pure CSS accordion** — no JavaScript needed, works on all devices including dark mode

### Layout
- **Tighter pivot table cells** — reduced padding and font size to fit 9 columns without side-scrolling on desktop

### Bug Fix — Safari/iOS Bottom Sheet
- **Swipe-to-dismiss fix on Safari/iOS** — after swiping down to close a bottom sheet, tapping the FAB now opens the sheet on the first tap (previously required two taps on Safari and PWA); root cause was Safari not registering the transform reset before the CSS class change; fixed with a forced reflow between operations

## What's New in v3.8.0

### Caching & Deploy
- **No-cache static headers** — HTML/JS/CSS now served with `no-cache, no-store, must-revalidate`; browser always fetches fresh files on refresh, eliminating stale-cache issues after deploys
- **Data TTL extended to 6 hours** — price cache, watchlist cache, exchange rate cache, and dashboard localStorage cache all set to 6-hour TTL (was 5 minutes); reduces Yahoo Finance API calls; manual "🔄 Prices" button still forces immediate refresh

### Scroll Fix (Chromium)
- **`overflow-x: clip` replaces `overflow-x: hidden`** — fixes vertical scrolling blocked on Chrome/Edge
- **Pull-to-refresh disabled** — `overscroll-behavior-y: contain` prevents browser pull-to-refresh; eliminates conflict with swipe-to-dismiss

## What's New in v3.7.0

### Holdings — Mobile Search & Filters
- **Inline search + filter chip** — replaced the filter FAB with a compact search bar and "Filters" pill above the table; search is always visible, filters open as a bottom sheet
- **Table-first view** — holdings data immediately visible on mobile without scrolling past UI

### Swipe to Dismiss
- **All bottom sheets** — swipe down to dismiss the New Transaction and Filters sheets; drag handle shown at top
- **Instant dismiss** — no visual snap-back; sheet disappears immediately on threshold

### Font & Style Consistency (with Spend Less)
- **Summary card values** — `1.1rem` (was `1.2rem`)
- **Chart headings (h3)** — `0.75rem`, uppercase, letter-spacing (was `0.9rem`, normal case)
- **Toast weight** — `font-weight: 600` added
- **`.btn-secondary`** — rule added with `font-size: 0.85rem; font-weight: 500`

### FAB Position Fix
- **PWA safe area** — FAB at `bottom: 110px` to clear nav bar in Safari and PWA standalone mode

### Bug Fix
- **Duplicate "New Transaction" heading** — removed duplicate when form card is inside the mobile bottom sheet

## What's New in v3.6.0

### Holdings — Mobile Redesign
- **FAB for new transactions** — on mobile, the "New Transaction" form is hidden; a floating "+" button opens it as a bottom sheet
- **Inline search + filter chip** — compact search bar always visible above the table on mobile; "Filters" chip opens year/month/category/broker/currency in a bottom sheet
- **Table-first view** — holdings table is immediately visible on mobile without scrolling past form or filter UI
- **Scroll lock** — background page locked while any bottom sheet is open
- **Desktop form always visible** — "New Transaction" heading added, form fields shown by default (no toggle)

### Copy Transaction — Confirmation
- **Confirm before copying** — clicking the 📋 copy button now shows a confirmation dialog explaining what will happen (duplicate with today's date) before creating the copy

### App Lock
- **Auto-focus PIN field** — cursor is now in the PIN input with keyboard open when the lock screen appears

## What's New in v3.5.0

### Holdings — Copy Transaction
- **One-click copy** — Each transaction row now has a 📋 copy button that duplicates the transaction with today's date
- **Instant feedback** — Toast notification confirms "Transaction copied"
- **No UI disruption** — The copied transaction appears at the top of the list (sorted by date) and can be edited in place if needed

### Session
- **Extended session duration** — Authenticated session now lasts 7 days (previously 24 hours)

## What's New in v3.4.0

### Dashboard — Investment Vintage Chart
- **New chart: Investment Vintage** — Shows P&L% for each month's purchases (cohort analysis). Answers "which month's investments have performed best?"
- **Category filter** — Toggle between All or any individual category to isolate that category's vintage performance
- **Range selector** — 1Y/2Y/3Y/5Y/All (defaults to All to show full investment history)
- **2x2 chart layout** — Dashboard charts now arranged in a balanced 2-column grid (By Category + Portfolio Value | Monthly Investments + Investment Vintage)

### Performance
- **Gzip compression** — All responses compressed via `compression` middleware (~76% bandwidth reduction)
- **Deferred script loading** — Chart.js and app.js load with `defer`, unblocking first paint
- **CDN preconnect** — DNS prefetch + preconnect to jsdelivr CDN eliminates cold-start latency
- **Static asset caching** — `Cache-Control: max-age=1d` on all static files
- **Service worker pre-caching** — `style.css` and `app.js` now pre-cached for instant repeat visits

### Safari Favicon Fix
- **PNG favicons prioritized over SVG** — Safari now correctly displays the favicon (Safari doesn't support SVG favicons)
- **Mask icon added** — Pinned tab icon for Safari desktop

## What's New in v3.3.0

### Holdings Tab
- **Summary bar moved above table** — The entries/invested/value/P&L summary now displays above the holdings table in a subtle, compact style (matching the Spend Less reports tab)

### Dashboard — By Category Chart
- **Invested line overlay** — The horizontal bar chart now shows a gray line with dots representing invested amounts per category, alongside the colored current-value bars. Legend and tooltips distinguish both datasets.

## What's New in v3.2.0

### Performance — Multi-Layer Caching
- **Client-side localStorage caching** — Dashboard, watchlist render instantly from cache on repeat visits (5 min TTL)
- **Server-side price cache** — Watchlist and quote data cached in-memory, avoids redundant Yahoo Finance calls
- **Server-side exchange rate TTL** — Rates cached for 5 minutes, shared across all endpoints
- **Non-blocking price refresh** — `initApp()` no longer waits for Yahoo price fetch; UI renders immediately, prices update in background
- **Parallel init** — Dropdowns and currency config load concurrently instead of sequentially

### Dashboard Enhancements
- **Day Change card** — Shows total portfolio day change value and percentage (color-coded green/red)
- **Top Gainer Today card** — Highlights the asset with the highest intraday gain % (with ellipsis for long names)
- **Day Chg% column in breakdown table** — Each asset row shows its intraday change percentage with colored arrows

### Watchlist
- **Cached quote data** — Server caches full Yahoo quote (price + day change) per ticker, reducing API calls

## Features

### Dashboard
- Portfolio summary strip (Total Invested, Current Value, P&L, Day Change, Top Gainer Today, exchange rate)
- By Category bar chart
- Portfolio Value trend line chart (invested vs value, 1Y/2Y/3Y/5Y/All)
- Monthly Investments stacked bar chart (by category, 1Y/2Y/3Y/5Y/All)
- Investment Vintage chart (P&L% by purchase month, category filter, 1Y/2Y/3Y/5Y/All)
- Category Breakdown pivot table with day change % per asset
- Currency toggle (switch display between base and alt currency)

### Holdings
- Add/edit transactions (buy/sell, any currency, any broker)
- Asset name autocomplete from history
- Filters (search, category, broker, currency)
- Batch operations (update category/type/broker, rename asset, delete)
- Per-row edit, delete, notes
- CSV export

### Watchlist
- Live prices from Yahoo Finance
- Auto-populated from ticker mappings + manual additions
- Add, edit, remove items

### Settings
- Base currency + exchange rate display
- Categories with custom colors (propagated to all charts), Types, Brokers (rename propagates)
- Ticker mapping (asset name → Yahoo Finance symbol)
- Theme toggle (Auto / Light / Dark)
- Date format (MM/DD/YYYY, DD/MM/YYYY, YYYY-MM-DD)
- Account (signed-in username, change username/password, generate new recovery code, sign out)

### Security
- bcryptjs (cost 12) account password and recovery hashing
- Workspace-style username + password auth with generic login errors and timing-safe username checks
- Legacy PIN migration (bcrypt/SHA-256 verified once, then deleted) — no PIN endpoints
- Persistent session secret, 7-day `connect.sid` cookie (httpOnly, sameSite strict)
- Rate limiting on credential endpoints (10 attempts/minute/IP per action, in-memory)

### PWA & Offline
- Service worker (static asset caching)
- Web App Manifest (installable)

## Setup

```bash
npm install
npm start
```

Runs at http://localhost:3001

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Backend | Node.js, Express |
| Database | SQLite via better-sqlite3 (WAL mode) |
| Frontend | Vanilla JS (no framework, no build step) |
| Charts | Chart.js 4.4.7 (CDN) |
| Price Data | Yahoo Finance (yahoo-finance2) |
| Security | bcrypt, express-session |
| PWA | Service worker, Web App Manifest |

## Data

All data stored in `data/portfolio.db` (SQLite). Back up this file to preserve your portfolio. Use `GET /api/export` for a full JSON backup.
