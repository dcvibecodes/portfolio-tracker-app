// API token lifecycle + permission profile tests for Invest More. Run with: npm test
// Every test starts the real server on a throwaway port and data folder, so
// the live database is never touched.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");

const ROOT = path.join(__dirname, "..");
const dirs = [];
const procs = new Set();
const USER = "owner";
const PASS = "correct horse battery";

function tmpDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "invest-more-tokens-test-"));
  dirs.push(d);
  return d;
}

async function startServer({ dataDir, port }) {
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir },
    stdio: "ignore",
  });
  procs.add(child);
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/session`);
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

class Client {
  constructor(port) { this.base = `http://127.0.0.1:${port}`; this.cookie = ""; this.csrf = ""; }
  async req(method, url, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (this.cookie) headers.Cookie = this.cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (method !== "GET" && this.csrf && !headers["X-CSRF-Token"]) headers["X-CSRF-Token"] = this.csrf;
    const res = await fetch(this.base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of set) {
      const pair = c.split(";")[0];
      if (pair.startsWith("connect.sid=")) this.cookie = pair;
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  async init() {
    const r = await this.req("GET", "/api/csrf-token");
    this.csrf = (r.json && r.json.token) || "";
    return this;
  }
  async refreshCsrf() {
    const r = await this.req("GET", "/api/csrf-token");
    this.csrf = (r.json && r.json.token) || "";
    return this;
  }
}

let nextPort = 6500 + Math.floor(Math.random() * 400);
const port = () => nextPort++;

after(async () => {
  for (const p of procs) p.kill();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

async function setupAccount(client) {
  await client.init();
  const r = await client.req("POST", "/api/setup", { username: USER, password: PASS, confirm: PASS });
  assert.equal(r.status, 200, r.text);
  await client.refreshCsrf();
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function tokenClient(port, raw) {
  const base = `http://127.0.0.1:${port}`;
  return async function call(method, url, body, headers = {}) {
    const h = { Authorization: `Bearer ${raw}`, ...headers };
    if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* not json */ }
    return { status: res.status, json, text };
  };
}

const holdingBody = (overrides = {}) => ({
  date: "2026-01-05",
  name: "Token Fund",
  asset_class: "Indian Mutual Fund",
  txn_type: "buy",
  buy_price: 100,
  quantity: 10,
  invested_amount: 1000,
  currency: "INR",
  ...overrides,
});

test("token lifecycle: revoke returns server revoked_at, delete is revoked-only and cleans idempotency keys", async () => {
  const p = port();
  const dataDir = tmpDir();
  const srv = await startServer({ dataDir, port: p });
  try {
    const owner = await new Client(p).init();
    await setupAccount(owner);

    const created = await owner.req("POST", "/api/tokens", { name: "lifecycle-agent", profile: "write" });
    assert.equal(created.status, 201, created.text);
    const id = created.json.id;
    const raw = created.json.token;
    const call = tokenClient(p, raw);

    // Use the write token once so there is an idempotency row to clean up.
    const made = await call("POST", "/api/holdings", holdingBody(), { "Idempotency-Key": "lifecycle-seed-1" });
    assert.equal(made.status, 201, made.text);
    const db = new Database(path.join(dataDir, "portfolio.db"));
    try {
      assert.ok(db.prepare("SELECT COUNT(*) AS c FROM idempotency_keys WHERE token_id = ?").get(id).c > 0);
    } finally { db.close(); }

    // Bearer tokens can never use token management, even when active.
    assert.equal((await call("DELETE", `/api/tokens/${id}`)).status, 403, "bearer delete denied");
    assert.equal((await call("GET", "/api/tokens")).status, 403, "bearer list denied");

    // Signed-out callers get 401, invalid ids get 404.
    const anon = await new Client(p).init();
    assert.equal((await anon.req("DELETE", `/api/tokens/${id}`)).status, 401);
    assert.equal((await owner.req("DELETE", "/api/tokens/abc")).status, 404);
    assert.equal((await owner.req("DELETE", "/api/tokens/999999")).status, 404);

    // Active token cannot be permanently deleted.
    const activeDelete = await owner.req("DELETE", `/api/tokens/${id}`);
    assert.equal(activeDelete.status, 409, activeDelete.text);
    assert.match(activeDelete.json.error, /revoke the token first/i);

    // CSRF is required for session deletes.
    const noCsrf = await owner.req("DELETE", `/api/tokens/${id}`, undefined, { "X-CSRF-Token": "wrong-token" });
    assert.equal(noCsrf.status, 403);

    const revoked = await owner.req("POST", `/api/tokens/${id}/revoke`);
    assert.equal(revoked.status, 200, revoked.text);
    assert.ok(revoked.json.revoked_at && !Number.isNaN(Date.parse(revoked.json.revoked_at)), "server revoked_at returned");
    const listAfterRevoke = await owner.req("GET", "/api/tokens");
    const listed = listAfterRevoke.json.tokens.find((t) => t.id === id);
    assert.equal(listed.revoked_at, revoked.json.revoked_at, "list exposes the same server revoked_at");
    assert.equal((await owner.req("POST", `/api/tokens/${id}/revoke`)).status, 404, "revoke is single-use");

    // Revoked token stops authenticating immediately.
    assert.equal((await call("GET", "/api/holdings")).status, 401);

    const deleted = await owner.req("DELETE", `/api/tokens/${id}`);
    assert.equal(deleted.status, 200, deleted.text);
    assert.deepEqual(deleted.json, { ok: true, id });
    assert.equal((await owner.req("GET", "/api/tokens")).json.tokens.some((t) => t.id === id), false);
    assert.equal((await owner.req("DELETE", `/api/tokens/${id}`)).status, 404, "delete is idempotent-safe 404 when missing");

    const db2 = new Database(path.join(dataDir, "portfolio.db"));
    try {
      assert.equal(db2.prepare("SELECT COUNT(*) AS c FROM personal_access_tokens WHERE id = ?").get(id).c, 0);
      assert.equal(db2.prepare("SELECT COUNT(*) AS c FROM idempotency_keys WHERE token_id = ?").get(id).c, 0, "idempotency keys cleaned");
    } finally { db2.close(); }
  } finally { await stopServer(srv); }
});

test("opt-in manage profile covers holdings CRUD/batch while read and write keep exact old access", async () => {
  const p = port();
  const srv = await startServer({ dataDir: tmpDir(), port: p });
  try {
    const owner = await new Client(p).init();
    await setupAccount(owner);

    assert.equal((await owner.req("POST", "/api/tokens", { name: "bad", profile: "admin" })).status, 400);

    const readTok = (await owner.req("POST", "/api/tokens", { name: "reader", profile: "read" })).json;
    const writeTok = (await owner.req("POST", "/api/tokens", { name: "writer", profile: "write" })).json;
    const manageTok = (await owner.req("POST", "/api/tokens", { name: "manager", profile: "manage" })).json;
    assert.equal(manageTok.profile, "manage");
    const asRead = tokenClient(p, readTok.token);
    const asWrite = tokenClient(p, writeTok.token);
    const asManage = tokenClient(p, manageTok.token);

    const listed = (await owner.req("GET", "/api/tokens")).json.tokens;
    assert.deepEqual(listed.map((t) => t.profile).sort(), ["manage", "read", "write"]);

    // Seed a holding through the normal session UI path for read/write checks.
    const seeded = await owner.req("POST", "/api/holdings", holdingBody({ name: "Seed Fund", ticker: "" }));
    assert.equal(seeded.status, 200, seeded.text);
    const seedId = seeded.json.id;

    // Read token: GET stays allowed, every mutation stays denied.
    assert.equal((await asRead("GET", "/api/holdings")).status, 200);
    assert.equal((await asRead("POST", "/api/holdings", holdingBody({ name: "Nope" }), { "Idempotency-Key": "r1" })).status, 403);
    assert.equal((await asRead("PUT", `/api/holdings/${seedId}`, { notes: "x" }, { "Idempotency-Key": "r2" })).status, 403);
    assert.equal((await asRead("DELETE", `/api/holdings/${seedId}`)).status, 403);
    assert.equal((await asRead("POST", "/api/holdings/batch-update", { ids: [seedId], updates: { broker: "X" } })).status, 403);
    assert.equal((await asRead("POST", "/api/holdings/batch-delete", { ids: [seedId] })).status, 403);
    assert.equal((await asRead("POST", `/api/holdings/${seedId}/copy`, { date: "2026-02-01" })).status, 403);
    assert.equal((await asRead("POST", "/api/holdings/rename-asset", { old_name: "Seed Fund", new_name: "No" })).status, 403);

    // Write token: create + single edit still work; delete/batch/copy/rename stay denied.
    const writeCreate = await asWrite("POST", "/api/holdings", holdingBody({ name: "Write Fund" }), { "Idempotency-Key": "w-create-1" });
    assert.equal(writeCreate.status, 201, writeCreate.text);
    const writeId = writeCreate.json.id;
    const writeReplay = await asWrite("POST", "/api/holdings", holdingBody({ name: "Write Fund" }), { "Idempotency-Key": "w-create-1" });
    assert.equal(writeReplay.status, 200);
    assert.equal(writeReplay.json.deduplicated, true);
    const writeEdit = await asWrite("PUT", `/api/holdings/${writeId}`, { notes: "write edit" }, { "Idempotency-Key": "w-edit-1" });
    assert.equal(writeEdit.status, 200, writeEdit.text);
    assert.equal((await asWrite("GET", `/api/holdings/${writeId}`)).json.notes, "write edit");
    assert.equal((await asWrite("DELETE", `/api/holdings/${writeId}`)).status, 403, "write cannot delete");
    assert.equal((await asWrite("POST", "/api/holdings/batch-update", { ids: [writeId], updates: { broker: "X" } })).status, 403);
    assert.equal((await asWrite("POST", "/api/holdings/batch-delete", { ids: [writeId] })).status, 403);
    assert.equal((await asWrite("POST", `/api/holdings/${writeId}/copy`, { date: "2026-02-01" })).status, 403);
    assert.equal((await asWrite("POST", "/api/holdings/rename-asset", { old_name: "Write Fund", new_name: "No" })).status, 403);

    // Manage token: create/read/update/delete + copy/batch/rename all work.
    const manageCreate = await asManage("POST", "/api/holdings", holdingBody({ name: "Manage Fund" }), { "Idempotency-Key": "m-create-1" });
    assert.equal(manageCreate.status, 201, manageCreate.text);
    const manageId = manageCreate.json.id;
    assert.equal((await asManage("GET", "/api/holdings")).status, 200);
    assert.equal((await asManage("GET", `/api/holdings/${manageId}`)).status, 200);
    const manageEdit = await asManage("PUT", `/api/holdings/${manageId}`, { notes: "manage edit" }, { "Idempotency-Key": "m-edit-1" });
    assert.equal(manageEdit.status, 200, manageEdit.text);
    assert.equal((await asManage("GET", `/api/holdings/${manageId}`)).json.notes, "manage edit");
    const copy = await asManage("POST", `/api/holdings/${manageId}/copy`, { date: "2026-02-02" });
    assert.equal(copy.status, 200, copy.text);
    assert.ok(copy.json.id);
    const batchUpdate = await asManage("POST", "/api/holdings/batch-update", { ids: [manageId, copy.json.id], updates: { broker: "Batch Broker" } });
    assert.equal(batchUpdate.status, 200, batchUpdate.text);
    assert.equal(batchUpdate.json.updated, 2);
    const renamed = await asManage("POST", "/api/holdings/rename-asset", { old_name: "Manage Fund", new_name: "Manage Fund Renamed" });
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(renamed.json.renamed, 2);
    const deleted = await asManage("DELETE", `/api/holdings/${manageId}`);
    assert.equal(deleted.status, 200, deleted.text);
    assert.deepEqual(deleted.json, { success: true });
    assert.equal((await asManage("GET", `/api/holdings/${manageId}`)).status, 404);
    const batchDelete = await asManage("POST", "/api/holdings/batch-delete", { ids: [copy.json.id] });
    assert.equal(batchDelete.status, 200, batchDelete.text);
    assert.equal(batchDelete.json.deleted, 1);

    // Manage stays scoped to holdings: settings, tokens, sessions and prices stay denied.
    assert.equal((await asManage("PUT", "/api/settings/currency", { currency: "USD" })).status, 403);
    assert.equal((await asManage("GET", "/api/tokens")).status, 403);
    assert.equal((await asManage("POST", "/api/tokens", { name: "escalate", profile: "manage" })).status, 403);
    assert.equal((await asManage("POST", "/api/tokens/1/revoke")).status, 403);
    assert.equal((await asManage("DELETE", "/api/tokens/1")).status, 403);
    assert.equal((await asManage("GET", "/api/session")).status, 403);
    assert.equal((await asManage("POST", "/api/refresh-prices", { force: true })).status, 403);

    // A plain seed holding is still there for cleanup validation.
    assert.equal((await asManage("GET", `/api/holdings/${seedId}`)).status, 200);
    assert.equal((await asManage("DELETE", `/api/holdings/${writeId}`)).status, 200);
  } finally { await stopServer(srv); }
});

test("legacy read/write token databases migrate to the manage-capable schema without changing existing tokens", async () => {
  const p = port();
  const dataDir = tmpDir();
  // Pre-create the previous schema (CHECK only read/write) and existing tokens.
  const db = new Database(path.join(dataDir, "portfolio.db"));
  db.exec(`
    CREATE TABLE personal_access_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      profile TEXT NOT NULL DEFAULT 'read' CHECK (profile IN ('read','write')),
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT
    );
  `);
  const readRaw = "legacy-read-token-1234567890";
  const writeRaw = "legacy-write-token-0987654321";
  const now = new Date().toISOString();
  db.prepare("INSERT INTO personal_access_tokens (name, profile, token_hash, created_at) VALUES (?, ?, ?, ?)").run("legacy-read", "read", sha256(readRaw), now);
  db.prepare("INSERT INTO personal_access_tokens (name, profile, token_hash, created_at) VALUES (?, ?, ?, ?)").run("legacy-write", "write", sha256(writeRaw), now);
  db.close();

  const srv = await startServer({ dataDir, port: p });
  try {
    const asRead = tokenClient(p, readRaw);
    const asWrite = tokenClient(p, writeRaw);
    assert.equal((await asRead("GET", "/api/holdings")).status, 200, "legacy read still reads");
    assert.equal((await asRead("POST", "/api/holdings", holdingBody({ name: "Nope" }), { "Idempotency-Key": "lr-1" })).status, 403, "legacy read still cannot write");
    assert.equal((await asWrite("GET", "/api/holdings")).status, 200, "legacy write still reads");

    const created = await asWrite("POST", "/api/holdings", holdingBody({ name: "Legacy Write Fund" }), { "Idempotency-Key": "lw-1" });
    assert.equal(created.status, 201, created.text);
    const id = created.json.id;
    assert.equal((await asWrite("PUT", `/api/holdings/${id}`, { notes: "legacy edit" }, { "Idempotency-Key": "lw-2" })).status, 200);
    assert.equal((await asWrite("DELETE", `/api/holdings/${id}`)).status, 403, "legacy write still cannot delete");

    const owner = await new Client(p).init();
    await setupAccount(owner);
    const list = await owner.req("GET", "/api/tokens");
    assert.equal(list.status, 200, list.text);
    const legacy = list.json.tokens;
    assert.equal(legacy.length, 2);
    assert.deepEqual(legacy.map((t) => [t.name, t.profile]), [["legacy-read", "read"], ["legacy-write", "write"]]);
    assert.equal(legacy.some((t) => t.revoked_at), false);

    // The migrated table accepts the opt-in manage profile.
    const manage = await owner.req("POST", "/api/tokens", { name: "new-manager", profile: "manage" });
    assert.equal(manage.status, 201, manage.text);
    const asManage = tokenClient(p, manage.json.token);
    assert.equal((await asManage("DELETE", `/api/holdings/${id}`)).status, 200, "new manage token can delete");
    assert.equal((await asRead("GET", "/api/holdings")).status, 200);
  } finally { await stopServer(srv); }
});
