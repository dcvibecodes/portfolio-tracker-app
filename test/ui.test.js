// Static regression checks for the Settings API-token UI and the hardened
// in-app update reload. Run with: npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
const js = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "public", "style.css"), "utf8");
const sw = fs.readFileSync(path.join(ROOT, "public", "sw.js"), "utf8");
const server = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `missing end marker after ${startMarker}: ${endMarker}`);
  return source.slice(start, end);
}

test("API token Settings markup: one compact list, separate create block, one-time secret only there", () => {
  const tokensCard = sliceBetween(html, '<section class="card" id="api-tokens-card">', "</section>");
  assert.match(tokensCard, /id="settings-tokens-block" class="token-list"/);
  assert.match(tokensCard, /<option value="read">Read only<\/option>/);
  assert.match(tokensCard, /<option value="write">Read \+ write<\/option>/);
  assert.match(tokensCard, /<option value="manage">Read \+ write \+ delete<\/option>/);
  assert.match(tokensCard, /id="settings-token-once"/);
  const oneTimePos = tokensCard.indexOf('id="settings-token-once"');
  const listPos = tokensCard.indexOf('id="settings-tokens-block"');
  assert.ok(oneTimePos !== -1 && listPos !== -1 && oneTimePos < listPos, "one-time secret stays in the create block above the list");
  assert.doesNotMatch(html, /token-table-desktop|settings-tokens-list|settings-tokens-cards|token-cards/);
  assert.equal((html.match(/Personal access tokens/g) || []).length, 1, "the explanation appears once");
  assert.equal((tokensCard.match(/settings-token-once-value/g) || []).length, 1);

  assert.match(css, /\.token-row\s*\{/);
  assert.match(css, /\.token-row\.is-revoked\s*\{/);
  assert.match(css, /\.token-group-revoked\s*\{/);
  assert.match(css, /\.token-row-actions\s+\.cancel-btn\s*\{[^}]*min-height:\s*44px;/s);
});

test("API token UI: independent async load, stale guard, retry, optimistic revoke/delete, local create", () => {
  const loadSettings = sliceBetween(js, "async function loadSettings()", "//--- API Tokens");
  assert.match(loadSettings, /async function loadSettings\(\) \{\s*\/\/[^\n]*\n(?:[^\n]*\n)?(?:[^\n]*\n)?\s*loadTokens\(\);/);
  assert.match(loadSettings, /loadTokens\(\);\s*try\s*\{[\s\S]*Promise\.all/);

  const loadTokens = sliceBetween(js, "async function loadTokens()", "async function confirmTokenRevoke");
  assert.match(loadTokens, /const seq = \+\+tokenState\.seq;/);
  assert.match(loadTokens, /if \(seq !== tokenState\.seq\) return;/);
  assert.match(loadTokens, /cache: "no-store"/);
  assert.match(loadTokens, /tokenState\.error = e && e\.fromResponse/);
  assert.match(loadTokens, /Could not load API tokens\. Check your connection and try again\./);

  const renderTokens = sliceBetween(js, "function renderTokens()", "async function loadTokens()");
  assert.match(renderTokens, /Loading API tokens…/);
  assert.match(renderTokens, /data-token-retry>Retry<\/button>/);
  assert.match(renderTokens, /tokenState\.tokens\.filter\(\(t\) => !t\.revoked_at\)/);
  assert.match(renderTokens, /tokenState\.tokens\.filter\(\(t\) => !!t\.revoked_at\)/);
  assert.match(renderTokens, /token-group-revoked/);

  const rowHtml = sliceBetween(js, "function tokenRowHtml(t)", "function renderTokens()");
  assert.match(rowHtml, /Last used:/);
  assert.match(rowHtml, /Never/);
  assert.match(rowHtml, /Confirm revoke/);
  assert.match(rowHtml, /Confirm delete/);
  assert.match(rowHtml, /Delete permanently/);
  assert.match(rowHtml, /tokenAccessLabel\(t\.profile\)/);

  const revoke = sliceBetween(js, "async function confirmTokenRevoke(id)", "async function confirmTokenDelete(id)");
  assert.match(revoke, /if \(tokenState\.pending\.has\(id\)\) return;/);
  assert.match(revoke, /tokenState\.pending\.set\(id, "revoke"\);\s*token\.revoked_at = new Date\(\)\.toISOString\(\);\s*renderTokens\(\);/);
  assert.match(revoke, /const snapshot = \{ \.\.\.token \};/);
  assert.match(revoke, /current\.revoked_at = data\.revoked_at/);
  assert.match(revoke, /tokenState\.tokens\[at\] = snapshot;/);
  assert.doesNotMatch(revoke, /loadTokens\s*\(/, "revoke must not refetch the list");

  const del = sliceBetween(js, "async function confirmTokenDelete(id)", "//--- API Tokens UI wiring ---");
  assert.match(del, /if \(tokenState\.pending\.has\(id\)\) return;/);
  assert.match(del, /tokenState\.pending\.set\(id, "delete"\);\s*tokenState\.tokens\.splice\(index, 1\);\s*renderTokens\(\);/);
  assert.match(del, /tokenState\.tokens\.splice\(at, 0, snapshot\);/);
  assert.match(del, /await apiFetch\("\/api\/tokens\/" \+ id, \{ method: "DELETE" \}\)/);
  assert.doesNotMatch(del, /loadTokens\s*\(/, "delete must not refetch the list");

  const wiring = sliceBetween(js, "//--- API Tokens UI wiring ---", "//--- App Initialization Routines ---");
  assert.match(wiring, /tokenState\.armed = \{ id, action \};/);
  assert.match(wiring, /renderTokens\(\);\s*tokenState\.armTimer = window\.setTimeout\(/, "arming renders inline confirm state and starts reset timer");
  assert.match(wiring, /\}, 4000\);/, "two-step confirm resets after ~4s");
  assert.match(wiring, /if \(tokenAddBtn\.disabled\) return;/);
  const createBlock = sliceBetween(wiring, "const tokenAddBtn", "const tokenCopyBtn");
  assert.match(createBlock, /tokenState\.tokens\.push\(\{/);
  assert.match(createBlock, /tokenState\.seq \+= 1;/);
  assert.doesNotMatch(createBlock, /loadTokens\s*\(/, "create adds the returned row locally without refetching");
});

test("update prompt: 5s watchdog, Reloading feedback, cache-busted replace, SW update/SKIP_WAITING, URL cleanup", () => {
  const block = js.slice(js.indexOf("// ===== APP UPDATE PROMPT ====="));
  assert.ok(block.length > 100, "update prompt block found");
  assert.match(block, /const UPDATE_RELOAD_WATCHDOG_MS = 5000;/);
  assert.match(block, /const RELOADING_LABEL = "Reloading…";/);
  assert.match(block, /function clearReloadParamFromUrl\(\)/);
  assert.match(block, /url\.searchParams\.delete\("_invest_reload"\);/);
  assert.match(block, /window\.history\.replaceState\(window\.history\.state, "", clean\);/);
  assert.match(block, /clearReloadParamFromUrl\(\);\s*const meta = document\.querySelector\('meta\[name="app-version"\]'\)/);

  // Existing modal copy/behavior stays intact, with only a subtle stall hint added.
  assert.match(block, /<h2 id="app-update-title">Invest More updated<\/h2>/);
  assert.match(block, /A new version is ready\. Reload to get the latest features and fixes\. If you are typing unsaved text, finish it first — reloading clears it\./);
  assert.match(block, /class="app-update-later">Later<\/button><button type="button" class="app-update-reload">Reload now<\/button>/);
  assert.match(block, /const UPDATE_TIMEOUT_HINT_TEXT = "Reload is taking too long\. Tap Reload now again, or close and reopen Invest More\.";/);
  assert.match(block, /'<p class="app-update-hint" hidden>' \+ UPDATE_TIMEOUT_HINT_TEXT \+ '<\/p>'/);
  assert.match(block, /const UPDATE_DISMISS_KEY = "invest-update-dismissed-version";/);
  assert.match(block, /const UPDATE_OFFLINE_HINT_TEXT =/);
  assert.match(block, /event\.key === "Escape"[\s\S]*dismissPrompt\(\);/);
  assert.match(block, /if \(!typingNow\(\)\)[\s\S]*button\.focus\(\{ preventScroll: true \}\);/);

  const reset = sliceBetween(block, "function resetUpdateReloadState()", "function hardReload()");
  assert.match(reset, /cancelReloadAttempt\(\);/);
  assert.match(reset, /updateState\.dismissed \|\| \(updateState\.version && updateState\.dismissedVersion === updateState\.version\)/);
  assert.doesNotMatch(reset, /showPrompt\(/, "watchdog never resurrects a dismissed modal");
  const cancel = sliceBetween(block, "function cancelReloadAttempt()", "function dismissPrompt()");
  assert.match(cancel, /updateState\.reloading = false;/);
  assert.match(cancel, /window\.clearTimeout\(updateState\.reloadWatchdog\)/);
  assert.match(cancel, /clearReloadParamFromUrl\(\);/);
  assert.match(cancel, /restoreButtons\(\);/);
  const dismiss = sliceBetween(block, "function dismissPrompt()", "function activateRegistration");
  assert.match(dismiss, /cancelReloadAttempt\(\);/);
  assert.match(dismiss, /writeDismissedVersion\(updateState\.dismissedVersion\);/);
  assert.match(dismiss, /updateState\.overlay\.hidden = true;/);
  assert.match(dismiss, /updateState\.ready\.hidden = false;/);

  const hardReload = sliceBetween(block, "function hardReload()", "function checkVersion()");
  assert.match(hardReload, /if \(updateState\.reloading\) return;/);
  assert.match(hardReload, /if \(navigator\.onLine === false\)/);
  assert.match(hardReload, /UPDATE_OFFLINE_HINT_TEXT/);
  assert.match(hardReload, /Offline — try again when online/);
  assert.match(hardReload, /setButtonBusy\(reloadButton, RELOADING_LABEL\);/);
  assert.match(hardReload, /setButtonBusy\(updateState\.ready, RELOADING_LABEL\);/);
  assert.match(hardReload, /next\.searchParams\.set\("_invest_reload", String\(Date\.now\(\)\)\);/);
  assert.match(hardReload, /window\.location\.replace\(target\);/);
  assert.match(hardReload, /sw\.register\(swUrl, \{ scope: "\/" \}\)/);
  assert.match(hardReload, /registration\.update\(\)/);
  assert.match(hardReload, /activateRegistration\(registration\)/);
  assert.match(hardReload, /sw\.addEventListener\("controllerchange"/);
  assert.match(hardReload, /updateState\.reloadWatchdog = window\.setTimeout\(/);
  assert.match(hardReload, /resetUpdateReloadState\(\);/);
  assert.match(hardReload, /\}, UPDATE_RELOAD_WATCHDOG_MS\);/);
  assert.doesNotMatch(hardReload, /location\.reload\s*\(/, "no plain reload that can be served stale");

  const show = sliceBetween(block, "function showPrompt(version)", "function restoreButtons()");
  assert.match(show, /if \(updateState\.dismissedVersion === updateState\.version\) updateState\.dismissed = true;/);
  assert.match(show, /if \(updateState\.dismissed\) \{\s*updateState\.overlay\.hidden = true;\s*updateState\.ready\.hidden = false;\s*return;\s*\}/s);
  const activate = sliceBetween(block, "function activateRegistration(registration)", "function resetUpdateReloadState()");
  assert.match(activate, /worker\.postMessage\(\{ type: "SKIP_WAITING" \}\)/);

  assert.match(sw, /addEventListener\("message", \(event\) => \{\s*if \(event\.data && event\.data\.type === "SKIP_WAITING"\) \{\s*self\.skipWaiting\(\);\s*\}\s*\}\);/);

  assert.match(css, /\.app-update-card p\.app-update-hint\s*\{[^}]*border: 1px solid var\(--border-subtle\);/s);
  assert.match(css, /\.app-update-card p\.app-update-hint\[hidden\]\s*\{\s*display: none;\s*\}/);
  assert.match(css, /\.app-update-ready\s*\{[^}]*position: fixed;/s);
  assert.match(html, /<meta name="app-version" content="__APP_VERSION__" \/>/);
  assert.match(server, /app\.get\("\/api\/version", \(req, res\) => \{\s*res\.setHeader\("Cache-Control", "no-store"\);/);
});
