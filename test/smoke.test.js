// Smoke and regression tests for Invest More. Run with: npm test
// Starts the real server on a throwaway port and data folder, so no live data is touched.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const dirs = [];
const procs = new Set();

function tmpDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "invest-more-test-"));
  dirs.push(d);
  return d;
}

async function startServer({ dataDir, port, env = {} }) {
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, ...env },
    stdio: "ignore",
  });
  procs.add(child);
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/`);
      if (r.ok) return child;
    } catch (_) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error("server did not start");
}

async function stopServer(child) {
  if (!child || child.killed || child.exitCode !== null || child.signalCode !== null) return;
  procs.delete(child);
  await new Promise((resolve) => { child.once("exit", resolve); child.kill("SIGTERM"); });
}

// Tiny client with a cookie jar and CSRF handling.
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

async function setupAccount(client, username = "owner", password = "correct horse battery") {
  await client.init();
  const r = await client.req("POST", "/api/setup", { username, password, confirm: password });
  assert.equal(r.status, 200, r.text);
  await client.refreshCsrf();
  return r.json.recoveryCode;
}

let nextPort = 3600 + Math.floor(Math.random() * 400);
const port = () => nextPort++;

after(async () => {
  for (const p of procs) p.kill();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

const holding = (o = {}) => ({ date: "2026-01-05", name: "Fund A", asset_class: "Indian Mutual Fund", txn_type: "buy", buy_price: 100, quantity: 10, invested_amount: 1000, currency: "INR", ...o });

test("add holdings, list them, summary totals invested", async () => {
  const p = port();
  const srv = await startServer({ dataDir: tmpDir(), port: p });
  try {
    const c = await new Client(p).init();
    await setupAccount(c);
    assert.ok((await c.req("POST", "/api/holdings", holding())).json.id);
    assert.ok((await c.req("POST", "/api/holdings", holding({ date: "2026-02-05", buy_price: 110, invested_amount: 1100 }))).json.id);
    const list = (await c.req("GET", "/api/holdings")).json;
    assert.equal(list.length, 2);
    const sum = (await c.req("GET", "/api/summary")).json;
    assert.equal(sum.total.units, 20);
    assert.ok(sum.total.invested > 0);
  } finally { await stopServer(srv); }
});

test("copy a holding uses the date the browser sends, and falls back for a bad date", async () => {
  const p = port();
  const srv = await startServer({ dataDir: tmpDir(), port: p });
  try {
    const c = await new Client(p).init();
    await setupAccount(c);
    const { id } = (await c.req("POST", "/api/holdings", holding())).json;
    const a = (await c.req("POST", `/api/holdings/${id}/copy`, { date: "2031-02-03" })).json;
    assert.equal((await c.req("GET", `/api/holdings/${a.id}`)).json.date, "2031-02-03");
    const b = (await c.req("POST", `/api/holdings/${id}/copy`, { date: "not-a-date" })).json;
    assert.match((await c.req("GET", `/api/holdings/${b.id}`)).json.date, /^\d{4}-\d{2}-\d{2}$/);
  } finally { await stopServer(srv); }
});

test("JSON backup export imports back into a fresh database", async () => {
  const p1 = port(), p2 = port();
  const s1 = await startServer({ dataDir: tmpDir(), port: p1 });
  const s2 = await startServer({ dataDir: tmpDir(), port: p2 });
  try {
    const a = await new Client(p1).init();
    await setupAccount(a);
    await a.req("POST", "/api/holdings", holding());
    await a.req("POST", "/api/holdings", holding({ name: "Fund B", date: "2026-03-01" }));
    const backup = (await a.req("GET", "/api/export")).json;
    assert.equal(backup.holdings.length, 2);
    const b = await new Client(p2).init();
    await setupAccount(b);
    const r = await b.req("POST", "/api/import", backup);
    assert.equal(r.status, 200);
    const names = (await b.req("GET", "/api/holdings")).json.map((h) => h.name).sort();
    assert.deepEqual(names, ["Fund A", "Fund B"]);
  } finally { await stopServer(s1); await stopServer(s2); }
});

test("currency setting saves", async () => {
  const p = port();
  const srv = await startServer({ dataDir: tmpDir(), port: p });
  try {
    const c = await new Client(p).init();
    await setupAccount(c);
    const r = await c.req("PUT", "/api/settings/currency", { currency: "INR", rate_display: "USD" });
    assert.equal(r.status, 200);
    assert.equal(r.json.default_currency, "INR");
  } finally { await stopServer(srv); }
});

test("account login survives a server restart", async () => {
  const p = port();
  const dir = tmpDir();
  let srv = await startServer({ dataDir: dir, port: p });
  try {
    const c = await new Client(p).init();
    await setupAccount(c);
    assert.equal((await c.req("GET", "/api/holdings")).status, 200);
    await stopServer(srv);
    srv = await startServer({ dataDir: dir, port: p });
    assert.equal((await c.req("GET", "/api/holdings")).status, 200, "same cookie still works after restart");
    const stranger = await new Client(p).init();
    assert.equal((await stranger.req("GET", "/api/holdings")).status, 401);
  } finally { await stopServer(srv); }
});

test("failed login attempts are counted per client when TRUST_PROXY=1", async () => {
  const p = port();
  const dir = tmpDir();
  const srv = await startServer({ dataDir: dir, port: p, env: { TRUST_PROXY: "1" } });
  try {
    const setup = await new Client(p, { "X-Forwarded-For": "10.0.0.1" }).init();
    await setupAccount(setup);
    const attacker = new Client(p, { "X-Forwarded-For": "10.0.0.2" });
    let blocked = false;
    for (let i = 0; i < 30 && !blocked; i++) blocked = (await attacker.req("POST", "/api/login", { username: "owner", password: "wrong password" })).status === 429;
    assert.ok(blocked, "attacker is rate limited");
    const owner = new Client(p, { "X-Forwarded-For": "10.0.0.3" });
    assert.equal((await owner.req("POST", "/api/login", { username: "owner", password: "correct horse battery" })).status, 200, "other client unaffected");
  } finally { await stopServer(srv); }
});

test("local date helper returns the user's calendar day, not the UTC day", () => {
  const src = fs.readFileSync(path.join(ROOT, "public", "app.js"), "utf8");
  const m = src.match(/function localDateStr\([\s\S]*?\r?\n\}/);
  assert.ok(m, "localDateStr exists in app.js");
  const run = (tz) => require("node:child_process").execFileSync(process.execPath, ["-e",
    `${m[0]}\nconsole.log(localDateStr(new Date("2026-11-26T20:00:00Z")))`], { env: { ...process.env, TZ: tz } }).toString().trim();
  assert.equal(run("Asia/Kolkata"), "2026-11-27");
  assert.equal(run("America/Los_Angeles"), "2026-11-26");
});
