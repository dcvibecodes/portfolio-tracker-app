// Ticker auto-mapping tests for token creates. Run with: npm test
// Starts the real server on throwaway ports/data folders with yahoo-finance2
// replaced by a local stub (ok, unknown, and unavailable modes).
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const Database = require("better-sqlite3");

const ROOT = path.join(__dirname, "..");
const dirs = [];
const procs = new Set();

function tmpDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "invest-more-ticker-test-"));
  dirs.push(d);
  return d;
}

// Shared preload + fake yahoo-finance2 module. The fake returns a quote for
// known symbols, undefined for unknown symbols, and throws when the flag file
// named by YAHOO_STUB_DOWN_FILE exists (simulating Yahoo being unavailable).
const stubDir = tmpDir();
const fakeYahooPath = path.join(stubDir, "fake-yahoo.mjs");
const preloadPath = path.join(stubDir, "preload.js");
fs.writeFileSync(fakeYahooPath, `
import fs from "node:fs";
const QUOTES = {
  MSFT: { symbol: "MSFT", regularMarketPrice: 430.25, regularMarketChange: 1.5, regularMarketChangePercent: 0.35, shortName: "Microsoft Corporation", currency: "USD" },
  NVDA: { symbol: "NVDA", regularMarketPrice: 130.65, regularMarketChange: 0.4, regularMarketChangePercent: 0.31, shortName: "NVIDIA Corp.", currency: "USD" },
  AAPL: { symbol: "AAPL", regularMarketPrice: 210.0, regularMarketChange: -0.5, regularMarketChangePercent: -0.24, shortName: "Apple Inc.", currency: "USD" },
  GOOG: { symbol: "GOOG", regularMarketPrice: 180.0, regularMarketChange: 0.2, regularMarketChangePercent: 0.11, shortName: "Alphabet Inc.", currency: "USD" },
  TSLA: { symbol: "TSLA", regularMarketPrice: 345.96, regularMarketChange: 2.1, regularMarketChangePercent: 0.61, shortName: "Tesla, Inc.", currency: "USD" }
};
export default class FakeYahooFinance {
  constructor() {}
  async quote(ticker) {
    const downFile = process.env.YAHOO_STUB_DOWN_FILE;
    if (downFile && fs.existsSync(downFile)) throw new Error("Yahoo Finance unavailable (stub)");
    if (String(ticker).toUpperCase() === "THROWME") throw new Error("HTTP 429 Too Many Requests (stub)");
    return QUOTES[String(ticker).toUpperCase()];
  }
}
`);
fs.writeFileSync(preloadPath, `
const { registerHooks } = require("node:module");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "yahoo-finance2") {
      return { url: ${JSON.stringify(pathToFileURL(fakeYahooPath).href)}, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
});
`);

async function startServer({ dataDir, port, env = {} }) {
  const nodeOptions = [process.env.NODE_OPTIONS, "--require", preloadPath].filter(Boolean).join(" ");
  const logs = [];
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, NODE_OPTIONS: nodeOptions, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => logs.push(String(d)));
  child.stderr.on("data", (d) => logs.push(String(d)));
  child.logs = logs;
  procs.add(child);
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/`);
      if (r.ok) return child;
    } catch (_) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error("server did not start: " + logs.join(""));
}

async function stopServer(child) {
  if (!child || child.killed || child.exitCode !== null || child.signalCode !== null) return;
  procs.delete(child);
  await new Promise((resolve) => { child.once("exit", resolve); child.kill("SIGTERM"); });
}

class Client {
  constructor(port, headers = {}) { this.base = `http://127.0.0.1:${port}`; this.cookie = ""; this.csrf = ""; this.headers = headers; }
  async req(method, url, body) {
    const headers = { ...this.headers };
    if (this.cookie) headers.Cookie = this.cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (method !== "GET" && this.csrf) headers["X-CSRF-Token"] = this.csrf;
    const res = await fetch(this.base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (set.length) this.cookie = set.map((c) => c.split(";")[0]).join("; ");
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* not json */ }
    return { status: res.status, json, text };
  }
  async init() {
    const r = await this.req("GET", "/api/csrf-token");
    this.csrf = r.json.token || r.json.csrfToken;
    return this;
  }
  async refreshCsrf() {
    const r = await this.req("GET", "/api/csrf-token");
    this.csrf = r.json.token || r.json.csrfToken;
    return this;
  }
}

async function tokenReq(port, token, method, url, body, key) {
  const headers = { Authorization: `Bearer ${token}` };
  if (key !== undefined) headers["Idempotency-Key"] = key;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`http://127.0.0.1:${port}${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* not json */ }
  return { status: res.status, json, text };
}

async function setupWriteToken(port, { baseCurrency = "INR" } = {}) {
  const client = await new Client(port).init();
  const setup = await client.req("POST", "/api/setup", { username: "owner", password: "correct horse battery", confirm: "correct horse battery" });
  assert.equal(setup.status, 200, setup.text);
  await client.refreshCsrf();
  if (baseCurrency) {
    const cur = await client.req("PUT", "/api/settings/currency", { currency: baseCurrency, rate_display: "USD" });
    assert.equal(cur.status, 200);
  }
  const tok = await client.req("POST", "/api/tokens", { name: "ticker-test-agent", profile: "write" });
  assert.equal(tok.status, 201);
  return { client, token: tok.json.token };
}

function openDb(dataDir) {
  return new Database(path.join(dataDir, "portfolio.db"));
}

function tableCounts(dataDir) {
  const db = openDb(dataDir);
  try {
    return {
      holdings: db.prepare("SELECT COUNT(*) AS c FROM holdings").get().c,
      maps: db.prepare("SELECT COUNT(*) AS c FROM ticker_map").get().c,
      claims: db.prepare("SELECT COUNT(*) AS c FROM idempotency_keys").get().c,
    };
  } finally {
    db.close();
  }
}

const usdBudgetHolding = (o = {}) => ({
  date: "2026-12-17",
  name: "Microsoft Corp.",
  asset_class: "US Equity",
  txn_type: "buy",
  buy_price: 430.25,
  quantity: 0.814849,
  invested_amount: 350.59,
  invested_base: 30000,
  currency: "USD",
  notes: "api ticker mapping test",
  ticker: "MSFT",
  ...o,
});

let nextPort = 4100 + Math.floor(Math.random() * 400);
const port = () => nextPort++;

after(async () => {
  for (const p of procs) p.kill();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

test("token create auto-creates a mapping for a valid new ticker, warms the cache, and replays idempotently", async () => {
  const p = port();
  const dataDir = tmpDir();
  const srv = await startServer({ dataDir, port: p });
  try {
    const { token } = await setupWriteToken(p);
    const body = usdBudgetHolding();
    const created = await tokenReq(p, token, "POST", "/api/holdings", body, "k-msft-1");
    assert.equal(created.status, 201);
    assert.deepEqual(Object.keys(created.json).sort(), ["currency", "id", "shortName", "ticker"]);
    assert.equal(created.json.ticker, "MSFT");
    assert.equal(created.json.shortName, "Microsoft Corporation");
    assert.equal(created.json.currency, "USD");
    const id = created.json.id;

    const maps = await tokenReq(p, token, "GET", "/api/settings/tickers");
    assert.equal(maps.status, 200);
    assert.ok(maps.json.some((m) => m.asset_name === "Microsoft Corp." && m.ticker === "MSFT"));

    const holding = await tokenReq(p, token, "GET", `/api/holdings/${id}`);
    assert.equal(holding.status, 200);
    assert.equal(holding.json.ticker, "MSFT");
    assert.equal(holding.json.currency, "USD");
    assert.equal(holding.json.invested_base, 30000);

    const watchlist = await tokenReq(p, token, "GET", "/api/watchlist");
    assert.equal(watchlist.status, 200);
    const item = watchlist.json.find((w) => w.ticker === "MSFT");
    assert.ok(item, "MSFT appears in watchlist as a portfolio holding");
    assert.equal(item.is_portfolio, true);
    assert.equal(item.name, "Microsoft Corp.");
    assert.equal(item.current_price, 430.25);

    const replay = await tokenReq(p, token, "POST", "/api/holdings", body, "k-msft-1");
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.json, { id, deduplicated: true });

    const different = await tokenReq(p, token, "POST", "/api/holdings", { ...body, notes: "changed" }, "k-msft-1");
    assert.equal(different.status, 409);
    assert.equal(different.json.error, "Idempotency key reused with a different payload");

    assert.deepEqual(tableCounts(dataDir), { holdings: 1, maps: 1, claims: 1 });
    assert.ok(srv.logs.join("").includes("[ticker-map] created MSFT for Microsoft Corporation (USD) via token create"));
  } finally { await stopServer(srv); }
});

test("token create returns 400 for an unknown ticker and writes nothing", async () => {
  const p = port();
  const dataDir = tmpDir();
  const srv = await startServer({ dataDir, port: p });
  try {
    const { token } = await setupWriteToken(p);
    const body = usdBudgetHolding({ name: "Bogus Corp", ticker: "ZZZZQQ" });
    const r = await tokenReq(p, token, "POST", "/api/holdings", body, "k-bogus-1");
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'Could not resolve ticker "ZZZZQQ" on Yahoo Finance. Check the symbol and retry.');
    assert.deepEqual(tableCounts(dataDir), { holdings: 0, maps: 0, claims: 0 });

    const corrected = await tokenReq(p, token, "POST", "/api/holdings", { ...body, ticker: "MSFT" }, "k-bogus-fixed-1");
    assert.equal(corrected.status, 201);
    assert.equal(corrected.json.ticker, "MSFT");
    assert.deepEqual(tableCounts(dataDir), { holdings: 1, maps: 1, claims: 1 });
  } finally { await stopServer(srv); }
});

test("token create returns 503 when Yahoo is unavailable; the same key and body then succeed with 201", async () => {
  const p = port();
  const dataDir = tmpDir();
  const downFile = path.join(dataDir, "yahoo-down.flag");
  fs.writeFileSync(downFile, "down");
  const srv = await startServer({ dataDir, port: p, env: { YAHOO_STUB_DOWN_FILE: downFile } });
  try {
    const { token } = await setupWriteToken(p);
    const body = usdBudgetHolding({ name: "Apple Inc.", ticker: "AAPL", buy_price: 210, invested_base: 20000 });
    const down = await tokenReq(p, token, "POST", "/api/holdings", body, "k-retry-1");
    assert.equal(down.status, 503);
    assert.equal(down.json.error, "Yahoo Finance is unavailable right now; nothing was written. Retry with the same Idempotency-Key.");
    assert.deepEqual(tableCounts(dataDir), { holdings: 0, maps: 0, claims: 0 });

    fs.rmSync(downFile);
    const retried = await tokenReq(p, token, "POST", "/api/holdings", body, "k-retry-1");
    assert.equal(retried.status, 201);
    assert.equal(retried.json.ticker, "AAPL");
    assert.equal(retried.json.shortName, "Apple Inc.");
    assert.equal(retried.json.currency, "USD");
    assert.deepEqual(tableCounts(dataDir), { holdings: 1, maps: 1, claims: 1 });

    const replay = await tokenReq(p, token, "POST", "/api/holdings", body, "k-retry-1");
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.json, { id: retried.json.id, deduplicated: true });
  } finally { await stopServer(srv); }
});

test("mapping rules: existing case-insensitive reuse, conflicts 409, blank stays blank, backfill only blanks", async () => {
  const p = port();
  const dataDir = tmpDir();
  const srv = await startServer({ dataDir, port: p });
  try {
    const { client, token } = await setupWriteToken(p);

    // Existing mapping stored as lowercase is reused without rewriting its casing.
    const mapPut = await client.req("PUT", "/api/settings/tickers", { asset_name: "Nvidia", ticker: "nvda" });
    assert.equal(mapPut.status, 200);
    const reused = await tokenReq(p, token, "POST", "/api/holdings", usdBudgetHolding({ name: "Nvidia", ticker: "NVDA" }), "k-reuse-1");
    assert.equal(reused.status, 201);
    assert.equal(reused.json.ticker, "nvda");
    const db = openDb(dataDir);
    try {
      assert.deepEqual(db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get("Nvidia"), { ticker: "nvda" });
      assert.deepEqual(db.prepare("SELECT ticker FROM holdings WHERE id = ?").get(reused.json.id), { ticker: "nvda" });
    } finally { db.close(); }

    const conflict = await tokenReq(p, token, "POST", "/api/holdings", usdBudgetHolding({ name: "Nvidia", ticker: "MSFT" }), "k-conflict-1");
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json.error, "Ticker conflicts with the existing mapping; change it in the app UI");

    // Blank ticker with no mapping: saved blank, no mapping guessed/created.
    const blank = await tokenReq(p, token, "POST", "/api/holdings", usdBudgetHolding({ name: "Blank Asset", ticker: "" }), "k-blank-1");
    assert.equal(blank.status, 201);
    assert.equal(blank.json.ticker, "");

    // Blank ticker with existing mapping resolves to the mapping (as before).
    const blankMapped = await tokenReq(p, token, "POST", "/api/holdings", usdBudgetHolding({ name: "Nvidia", ticker: "" }), "k-blank-mapped-1");
    assert.equal(blankMapped.status, 201);
    assert.equal(blankMapped.json.ticker, "nvda");

    // Earlier blank rows get backfilled only when a token creates a new mapping;
    // a non-blank ticker is never overwritten.
    const pre = openDb(dataDir);
    try {
      pre.prepare("INSERT INTO holdings (date, name, asset_class, txn_type, quantity, ticker) VALUES (?, ?, ?, 'buy', 1, '')").run("2026-01-01", "Backfill Corp", "US Equity");
      pre.prepare("INSERT INTO holdings (date, name, asset_class, txn_type, quantity, ticker) VALUES (?, ?, ?, 'buy', 1, 'KEEP')").run("2026-01-02", "Backfill Corp", "US Equity");
    } finally { pre.close(); }
    const backfilled = await tokenReq(p, token, "POST", "/api/holdings", usdBudgetHolding({ name: "Backfill Corp", ticker: "GOOG", invested_base: 5000 }), "k-backfill-1");
    assert.equal(backfilled.status, 201);
    assert.equal(backfilled.json.ticker, "GOOG");
    const check = openDb(dataDir);
    try {
      const map = check.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get("Blank Asset");
      assert.equal(map, undefined);
      assert.equal(check.prepare("SELECT ticker FROM holdings WHERE name = ? AND date = ?").get("Backfill Corp", "2026-01-01").ticker, "GOOG");
      assert.equal(check.prepare("SELECT ticker FROM holdings WHERE name = ? AND date = ?").get("Backfill Corp", "2026-01-02").ticker, "KEEP");
      assert.equal(check.prepare("SELECT COUNT(*) AS c FROM holdings WHERE name = 'Nvidia'").get().c, 2);
    } finally { check.close(); }
  } finally { await stopServer(srv); }
});

test("session (browser form) path still saves brand-new and bogus tickers without Yahoo validation", async () => {
  const p = port();
  const dataDir = tmpDir();
  const srv = await startServer({ dataDir, port: p });
  try {
    const { client } = await setupWriteToken(p);
    const body = usdBudgetHolding({ name: "Form Asset", ticker: "BRANDNEW", currency: "INR", invested_base: undefined });
    const a = await client.req("POST", "/api/holdings", body);
    assert.equal(a.status, 200);
    assert.ok(a.json.id);
    const b = await client.req("POST", "/api/holdings", { ...body, name: "Form Bogus", ticker: "ZZZZQQ" });
    assert.equal(b.status, 200);
    assert.ok(b.json.id);
    const c = await client.req("POST", "/api/holdings", { ...body, name: "Form Blank", ticker: "" });
    assert.equal(c.status, 200);
    assert.ok(c.json.id);

    const db = openDb(dataDir);
    try {
      assert.deepEqual(db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get("Form Asset"), { ticker: "BRANDNEW" });
      assert.deepEqual(db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get("Form Bogus"), { ticker: "ZZZZQQ" });
      assert.equal(db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get("Form Blank"), undefined);
      assert.equal(db.prepare("SELECT ticker FROM holdings WHERE id = ?").get(c.json.id).ticker, "");
    } finally { db.close(); }
  } finally { await stopServer(srv); }
});

test("five parallel creates with one idempotency key leave exactly one row and one mapping", async () => {
  const p = port();
  const dataDir = tmpDir();
  const srv = await startServer({ dataDir, port: p });
  try {
    const { token } = await setupWriteToken(p);
    const body = usdBudgetHolding({ name: "Tesla Inc.", ticker: "TSLA", buy_price: 345.96 });
    const results = await Promise.all(Array.from({ length: 5 }, () => tokenReq(p, token, "POST", "/api/holdings", body, "k-parallel-1")));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 200, 200, 200, 201]);
    const ids = new Set(results.map((r) => r.json.id));
    assert.equal(ids.size, 1);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 200 && r.json.deduplicated === true).length, 4);
    assert.deepEqual(tableCounts(dataDir), { holdings: 1, maps: 1, claims: 1 });
    const db = openDb(dataDir);
    try {
      assert.deepEqual(db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get("Tesla Inc."), { ticker: "TSLA" });
    } finally { db.close(); }
  } finally { await stopServer(srv); }
});
