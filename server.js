const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const session = require("express-session");
const compression = require("compression");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const auth = require("./auth");

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const VERSION = require("./package.json").version;
const INDEX_HTML = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf8").replace(/__APP_VERSION__/g, VERSION);

// --- Rate Limiting (in-memory) ---
const rateLimitMap = new Map(); // key -> { count, resetAt }
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 10; // 10 attempts per window

function rateLimit(key) {
  const now = Date.now();
  let entry = rateLimitMap.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 1, resetAt: now + RATE_LIMIT_WINDOW };
    rateLimitMap.set(key, entry);
    return true;
  }
  entry.count++;
  if (entry.count > RATE_LIMIT_MAX) {
    return false;
  }
  return true;
}

// Periodic cleanup of expired rate limit entries
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitMap) {
    if (now > entry.resetAt) rateLimitMap.delete(key);
  }
  for (const [key, entry] of tokenFailMap) {
    if (now > entry.resetAt) tokenFailMap.delete(key);
  }
  for (const [key, entry] of tokenBucketMap) {
    if (now > entry.resetAt) tokenBucketMap.delete(key);
  }
}, 5 * 60 * 1000);

// --- Token rate limiting (windowed buckets, same in-memory pattern) ---
const tokenFailMap = new Map(); // key `tokenfail:<ip>` -> { count, resetAt }, 60/hour
const tokenBucketMap = new Map(); // key `token:<tokenHash>` -> { count, resetAt }, 300/hour
const TOKEN_FAIL_MAX = 60;
const TOKEN_FAIL_WINDOW = 60 * 60 * 1000; // 1 hour
const TOKEN_BUCKET_MAX = 300;
const TOKEN_BUCKET_WINDOW = 60 * 60 * 1000; // 1 hour

function rateLimitWindowed(map, key, max, windowMs) {
  const now = Date.now();
  let entry = map.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 1, resetAt: now + windowMs };
    map.set(key, entry);
    return true;
  }
  entry.count++;
  if (entry.count > max) {
    return false;
  }
  return true;
}

const dataDir = process.env.DATA_DIR || path.join(__dirname, "data");
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

//--- SQLite setup ---
const dbPath = path.join(dataDir, "portfolio.db");
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

//--- Schema ---
db.exec(`
  CREATE TABLE IF NOT EXISTS holdings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    name TEXT NOT NULL,
    asset_class TEXT NOT NULL,
    asset_type TEXT DEFAULT '',
    broker TEXT DEFAULT '',
    txn_type TEXT DEFAULT 'buy',
    buy_price REAL DEFAULT 0,
    quantity REAL DEFAULT 0,
    invested_amount REAL DEFAULT 0,
    currency TEXT DEFAULT 'INR',
    current_price REAL,
    notes TEXT DEFAULT '',
    ticker TEXT DEFAULT '',
    invested_base REAL,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS asset_classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    sort_order INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS asset_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    sort_order INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS brokers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    sort_order INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS ticker_map (
    asset_name TEXT PRIMARY KEY,
    ticker TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS watchlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticker TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    currency TEXT DEFAULT '',
    is_portfolio INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );

  -- Legacy PIN lock table. Kept so existing installs can migrate in the
  -- browser; the single row is deleted after a successful migration.
  CREATE TABLE IF NOT EXISTS app_lock (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    pin_hash TEXT NOT NULL,
    recovery_hash TEXT NOT NULL,
    locked INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT,
    password_hash TEXT NOT NULL,
    recovery_hash TEXT,
    created_at TEXT NOT NULL
  );
`);

//--- New tables for realized P&L (FIFO) ---
db.exec(`
  CREATE TABLE IF NOT EXISTS realized_lots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_name TEXT NOT NULL,
    buy_id INTEGER,
    sell_id INTEGER,
    qty REAL NOT NULL,
    buy_price REAL,
    sell_price REAL,
    cost REAL NOT NULL,
    proceeds REAL NOT NULL,
    gain REAL NOT NULL,
    buy_date TEXT,
    sell_date TEXT,
    holding_days INTEGER,
    gain_type TEXT
  );
  CREATE TABLE IF NOT EXISTS closed_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    asset_class TEXT NOT NULL,
    asset_type TEXT DEFAULT '',
    broker TEXT DEFAULT '',
    currency TEXT DEFAULT 'INR',
    ticker TEXT DEFAULT '',
    total_qty REAL NOT NULL,
    total_cost REAL NOT NULL,
    total_proceeds REAL NOT NULL,
    realized_gain REAL NOT NULL,
    open_date TEXT,
    close_date TEXT,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS personal_access_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    profile TEXT NOT NULL DEFAULT 'read' CHECK (profile IN ('read','write','manage')),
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
`);
try { db.exec("ALTER TABLE holdings ADD COLUMN ticker TEXT DEFAULT '';"); } catch (e) {}
try { db.exec("ALTER TABLE holdings ADD COLUMN txn_type TEXT DEFAULT 'buy';"); } catch (e) {}
try { db.exec("ALTER TABLE holdings ADD COLUMN invested_base REAL;"); } catch (e) {}
try { db.exec("ALTER TABLE asset_classes ADD COLUMN color TEXT DEFAULT '';"); } catch (e) {}

// Widen token profiles with the opt-in `manage` ledger profile.
// Existing read/write tokens keep their exact access (no row is rewritten).
const tokenTableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'personal_access_tokens'").get();
if (tokenTableInfo && tokenTableInfo.sql && !/'manage'/.test(tokenTableInfo.sql)) {
  db.transaction(() => {
    db.exec(`
      ALTER TABLE personal_access_tokens RENAME TO personal_access_tokens_legacy;
      CREATE TABLE personal_access_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        profile TEXT NOT NULL DEFAULT 'read' CHECK (profile IN ('read','write','manage')),
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT
      );
      INSERT INTO personal_access_tokens (id, name, profile, token_hash, created_at, last_used_at, revoked_at)
        SELECT id, name, profile, token_hash, created_at, last_used_at, revoked_at FROM personal_access_tokens_legacy;
      DROP TABLE personal_access_tokens_legacy;
    `);
  })();
}

// Seed default settings
const defaultCurrSetting = db.prepare("SELECT value FROM settings WHERE key = 'default_currency'").get();
if (!defaultCurrSetting) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('default_currency', '')").run();
}
const rateDisplaySetting = db.prepare("SELECT value FROM settings WHERE key = 'rate_display'").get();
if (!rateDisplaySetting) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('rate_display', '')").run();
}
const dateFormatSetting = db.prepare("SELECT value FROM settings WHERE key = 'date_format'").get();
if (!dateFormatSetting) {
  db.prepare("INSERT INTO settings (key, value) VALUES ('date_format', 'MM/DD/YYYY')").run();
}

// Seed defaults if empty
const classCount = db.prepare("SELECT COUNT(*) as c FROM asset_classes").get().c;
if (classCount === 0) {
  const insertClass = db.prepare("INSERT OR IGNORE INTO asset_classes (name, sort_order) VALUES (?, ?)");
  const defaults = ["Indian Stock", "Indian Mutual Fund", "US Stock", "Crypto", "ETF", "Bond", "Gold"];
  defaults.forEach((name, i) => insertClass.run(name, i));
}

const typeCount = db.prepare("SELECT COUNT(*) as c FROM asset_types").get().c;
if (typeCount === 0) {
  const insertType = db.prepare("INSERT OR IGNORE INTO asset_types (name, sort_order) VALUES (?, ?)");
  ["Stocks", "Mutual Fund", "Shares", "Cryptocurrency", "ETF", "Bond", "Commodity"].forEach((name, i) => insertType.run(name, i));
}

const brokerCount = db.prepare("SELECT COUNT(*) as c FROM brokers").get().c;
if (brokerCount === 0) {
  const insertBroker = db.prepare("INSERT OR IGNORE INTO brokers (name, sort_order) VALUES (?, ?)");
  const existingBrokers = db.prepare("SELECT DISTINCT broker FROM holdings WHERE broker != ''").all();
  existingBrokers.forEach((row, i) => insertBroker.run(row.broker, i));
  if (existingBrokers.length === 0) {
    ["Zerodha", "Groww", "INDmoney", "SBI Direct", "Coin by Zerodha"].forEach((name, i) => insertBroker.run(name, i));
  }
}

//--- Helpers ---
// New account password/recovery hashes use bcryptjs cost 12 (same as Workspace).
const BCRYPT_ROUNDS = 12;
// A fixed valid bcrypt hash used to keep timing similar when no account exists.
// It is not a credential and never matches a real password.
const DUMMY_HASH = "$2b$12$DuIFr3rU1QqnBqoGD7yHCOH2puMuj.6VaAXVGk97Y3wOwbKikCfcq";

async function hashPassword(value) {
  return bcrypt.hash(value, BCRYPT_ROUNDS);
}

async function comparePassword(value, hash) {
  try {
    return await bcrypt.compare(String(value), String(hash));
  } catch (e) {
    return false;
  }
}

// Verify a legacy app_lock PIN or recovery hash. Old rows are bcrypt cost 10
// (native bcrypt, portable with bcryptjs) or unsalted SHA-256 (64 hex chars).
async function verifyLegacyAppLockSecret(value, hash) {
  if (typeof hash !== "string" || !hash) {
    await comparePassword(value, DUMMY_HASH);
    return false;
  }
  if (/^[a-f0-9]{64}$/.test(hash)) {
    const computed = crypto.createHash("sha256").update(String(value)).digest("hex");
    const a = Buffer.from(computed, "utf8");
    const b = Buffer.from(hash, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  return comparePassword(value, hash);
}

function generateRecoveryCode() {
  // 16 uppercase hex characters (64 bits) — shown once, stored as a bcrypt hash.
  return crypto.randomBytes(8).toString("hex").toUpperCase();
}

//--- Account auth helpers ---
function getAccountUser() {
  return db.prepare("SELECT id, username, password_hash, recovery_hash, created_at FROM users ORDER BY id LIMIT 1").get() || null;
}

function hasLegacyLock() {
  return !!db.prepare("SELECT id FROM app_lock WHERE id = 1").get();
}

// A session is authenticated when it belongs to the single account. Sessions
// that proved the PIN before this upgrade (`authenticated === true`) stay
// valid (and are upgraded to a userId session on their next request).
function sessionIsAuthenticated(req, user) {
  if (!req.session) return false;
  if (user) {
    if (req.session.userId && Number(req.session.userId) === Number(user.id)) return true;
    if (req.session.authenticated === true) {
      req.session.userId = user.id;
      delete req.session.authenticated;
      return true;
    }
    return false;
  }
  return req.session.authenticated === true && hasLegacyLock();
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()));
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((err) => (err ? reject(err) : resolve()));
  });
}

function credentialRateLimited(req, action) {
  // Same in-memory 10 attempts/minute/IP policy as the old PIN endpoints,
  // applied separately to each credential action. Resets on server restart.
  return !rateLimit(`${action}:${req.ip}`);
}

//--- FIFO / Realized P&L helpers ---
const EPSILON_QTY = 1e-6;

function getBaseInvestedForRow(row, fxMap, defaultCur) {
  if (row.invested_base != null) return row.invested_base;
  const fx = row.currency === defaultCur ? 1 : (fxMap[row.currency] || 1);
  return (row.invested_amount || 0) * fx;
}

function rebuildAssetLots(assetName) {
  db.prepare("DELETE FROM realized_lots WHERE asset_name = ?").run(assetName);
  db.prepare("DELETE FROM closed_positions WHERE name = ?").run(assetName);
  const rows = db.prepare("SELECT * FROM holdings WHERE name = ? ORDER BY date ASC, id ASC").all(assetName);
  if (rows.length === 0) return;
  const defaultCur = getDefaultCurrency();
  // Build fx map from cached rates synchronously (fallback 1)
  const fxMap = {};
  // Use session cache if available; otherwise assume 1 (INR holdings unaffected)
  for (const k of Object.keys(ratesSessionCache)) {
    // keys are like "USDINR" — extract fromCurrency
    // We stored ratesSessionCache as key `${from}${to}` -> rate
    // For holdings we need rate fromCurrency->defaultCur, so reverse lookup by suffix
    if (k.endsWith(defaultCur)) {
      const from = k.slice(0, k.length - defaultCur.length);
      fxMap[from] = ratesSessionCache[k];
    }
  }
  // Queue of buys with remaining qty
  const buyQueue = [];
  for (const r of rows) {
    if ((r.txn_type || 'buy') === 'buy' && (r.quantity || 0) > 0) {
      const totalCost = getBaseInvestedForRow(r, fxMap, defaultCur);
      const qty = r.quantity;
      const costPerUnit = qty !== 0 ? totalCost / qty : 0;
      buyQueue.push({ id: r.id, date: r.date, qty, remaining: qty, costPerUnit, totalCost, asset_class: r.asset_class, asset_type: r.asset_type, broker: r.broker, currency: r.currency, ticker: r.ticker, buy_price: r.buy_price });
    }
  }
  const sells = rows.filter(r => (r.txn_type || 'buy') === 'sell' && (r.quantity || 0) < 0).sort((a,b) => a.date.localeCompare(b.date) || a.id - b.id);
  let totalProceeds = 0;
  let totalCostMatched = 0;
  const insertLot = db.prepare("INSERT INTO realized_lots (asset_name, buy_id, sell_id, qty, buy_price, sell_price, cost, proceeds, gain, buy_date, sell_date, holding_days, gain_type) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)");
  for (const sell of sells) {
    const sellQty = Math.abs(sell.quantity || 0);
    const sellTotalBase = Math.abs(getBaseInvestedForRow(sell, fxMap, defaultCur));
    const pricePerUnit = Math.abs(sell.buy_price) || 0;
    const investedPerUnit = sellQty !== 0 && sellTotalBase !== 0 ? sellTotalBase / sellQty : 0;
    const fxSell = sell.currency === defaultCur ? 1 : (fxMap[sell.currency] || 1);
    // Proceeds in base currency: if invested_base manually entered, use it (already base); else convert price (txn currency) to base via FX
    let proceedsPerUnit = 0;
    if (sell.invested_base != null && sellQty !== 0) {
      proceedsPerUnit = investedPerUnit; // already in base
    } else if (pricePerUnit > 0) {
      proceedsPerUnit = pricePerUnit * fxSell;
      // If price-derived base differs wildly from investedPerUnit (user entered different manual proceeds), prefer manual
      if (sellTotalBase !== 0 && Math.abs(proceedsPerUnit - investedPerUnit) / (investedPerUnit || 1) > 0.20) {
        proceedsPerUnit = investedPerUnit;
      }
    } else {
      proceedsPerUnit = investedPerUnit;
    }
    let remainingSellQty = sellQty;
    totalProceeds += proceedsPerUnit * sellQty;
    while (remainingSellQty > EPSILON_QTY && buyQueue.length > 0) {
      const buy = buyQueue[0];
      const take = Math.min(buy.remaining, remainingSellQty);
      const cost = take * buy.costPerUnit;
      const proceeds = take * proceedsPerUnit;
      const gain = proceeds - cost;
      const holdingDays = Math.floor((new Date(sell.date) - new Date(buy.date)) / (1000*60*60*24));
      const gainType = holdingDays > 365 ? 'LTCG' : 'STCG';
      // For equity MF Indian, threshold is 12 months; we use 365 as proxy. LTCG/STCG label is indicative.
      insertLot.run(assetName, buy.id, sell.id, take, buy.costPerUnit, proceedsPerUnit, cost, proceeds, gain, buy.date, sell.date, holdingDays, gainType);
      totalCostMatched += cost;
      buy.remaining -= take;
      remainingSellQty -= take;
      if (buy.remaining <= EPSILON_QTY) buyQueue.shift();
    }
    // If sells exceed buys (short), remaining qty is ignored for lots — gain already counted with no cost
    if (remainingSellQty > EPSILON_QTY) {
      const gain = remainingSellQty * proceedsPerUnit;
      const holdingDays = 0;
      insertLot.run(assetName, null, sell.id, remainingSellQty, 0, proceedsPerUnit, 0, remainingSellQty * proceedsPerUnit, gain, null, sell.date, holdingDays, 'STCG');
      totalCostMatched += 0;
    }
  }
  // Determine if closed (net qty ~0)
  const netQty = rows.reduce((s, r) => s + (r.quantity || 0), 0);
  if (Math.abs(netQty) < EPSILON_QTY && sells.length > 0) {
    const buys = rows.filter(r => (r.txn_type || 'buy') !== 'sell');
    const totalQty = buys.reduce((s, r) => s + Math.abs(r.quantity || 0), 0);
    const totalCost = buys.reduce((s, r) => s + Math.abs(getBaseInvestedForRow(r, fxMap, defaultCur)), 0);
    // Use sell sum as proceeds if lots total differs due to zero-cost sells
    const realizedGain = db.prepare("SELECT COALESCE(SUM(gain),0) as g FROM realized_lots WHERE asset_name = ?").get(assetName).g;
    const assetRow = buys[0] || sells[0];
    const openDate = buys.length ? buys[0].date : sells[0].date;
    const closeDate = sells[sells.length-1].date;
    db.prepare("INSERT OR REPLACE INTO closed_positions (name, asset_class, asset_type, broker, currency, ticker, total_qty, total_cost, total_proceeds, realized_gain, open_date, close_date, notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(assetName, assetRow.asset_class || 'Other', assetRow.asset_type || '', assetRow.broker || '', assetRow.currency || 'INR', assetRow.ticker || '', totalQty, totalCost, totalCost + realizedGain, realizedGain, openDate, closeDate, '');
  }
}

function rebuildAllLots() {
  const names = db.prepare("SELECT DISTINCT name FROM holdings").all().map(r => r.name);
  for (const n of names) rebuildAssetLots(n);
  // Cleanup orphan closed_positions (asset no longer has sells)
  const closedNames = db.prepare("SELECT name FROM closed_positions").all().map(r => r.name);
  for (const n of closedNames) {
    const holdings = db.prepare("SELECT * FROM holdings WHERE name = ?").all(n);
    const netQty = holdings.reduce((s, r) => s + (r.quantity || 0), 0);
    if (Math.abs(netQty) >= EPSILON_QTY) {
      db.prepare("DELETE FROM closed_positions WHERE name = ?").run(n);
    }
  }
}

// --- Persistent session secret ---
const secretPath = path.join(dataDir, "session-secret.key");
let SESSION_SECRET;
if (fs.existsSync(secretPath)) {
  SESSION_SECRET = fs.readFileSync(secretPath, "utf-8").trim();
} else {
  SESSION_SECRET = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(secretPath, SESSION_SECRET, "utf-8");
}

// --- Price refresh TTL ---
let lastPriceRefreshTime = 0;
const PRICE_REFRESH_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

// --- Watchlist price cache (in-memory with TTL) ---
const WATCHLIST_PRICE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const watchlistPriceCache = {}; // { ticker: { data, timestamp } }

function getCachedQuote(ticker) {
  const entry = watchlistPriceCache[ticker.toUpperCase()];
  if (entry && (Date.now() - entry.timestamp < WATCHLIST_PRICE_CACHE_TTL_MS)) {
    return entry.data;
  }
  return null;
}

function setCachedQuote(ticker, data) {
  watchlistPriceCache[ticker.toUpperCase()] = { data, timestamp: Date.now() };
}

// Legacy helper for non-watchlist use (just returns price)
function getCachedPrice(ticker) {
  const quote = getCachedQuote(ticker);
  return quote ? quote.price : null;
}

function setCachedPrice(ticker, price) {
  setCachedQuote(ticker, { price, day_change: 0, day_change_pct: 0 });
}

let yfInstance = null;
let ratesSessionCache = {};
const RATES_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let ratesCacheTimestamp = 0;

function getDefaultCurrency() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'default_currency'").get();
  return (row && row.value) || "";
}

async function getYF() {
  if (yfInstance) return yfInstance;
  try {
    const mod = await import("yahoo-finance2");
    const YahooFinance = mod.default || mod;
    if (typeof YahooFinance === "function" && YahooFinance.prototype) {
      yfInstance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });
    } else if (YahooFinance.quote) {
      yfInstance = YahooFinance;
    } else if (typeof YahooFinance === "function") {
      yfInstance = YahooFinance({ suppressNotices: ['yahooSurvey'] });
    } else {
      yfInstance = YahooFinance;
    }
    return yfInstance;
  } catch (e) {
    console.error("Failed to initialize yahoo-finance2:", e.message);
    return null;
  }
}

async function fetchExchangeRate(fromCurrency, toCurrency) {
  if (fromCurrency === toCurrency) return 1;
  const key = `${fromCurrency}${toCurrency}`;
  // Return cached rate if still fresh
  if (ratesSessionCache[key] && (Date.now() - ratesCacheTimestamp < RATES_CACHE_TTL_MS)) {
    return ratesSessionCache[key];
  }
  try {
    const yf = await getYF();
    if (!yf) return ratesSessionCache[key] || 1;
    const ticker = `${fromCurrency}${toCurrency}=X`;
    const result = await yf.quote(ticker);
    if (result && result.regularMarketPrice) {
      ratesSessionCache[key] = result.regularMarketPrice;
      ratesCacheTimestamp = Date.now();
      return result.regularMarketPrice;
    }
  } catch (e) {
    console.error(`Failed to fetch ${fromCurrency} to ${toCurrency} rate:`, e.message);
  }
  return ratesSessionCache[key] || 1;
}

function getForeignCurrencies() {
  const defaultCur = getDefaultCurrency();
  const rows = db.prepare("SELECT DISTINCT currency FROM holdings WHERE currency != ? AND currency IS NOT NULL").all(defaultCur);
  return rows.map(r => r.currency);
}

async function getAllRates() {
  const defaultCur = getDefaultCurrency();
  const foreign = getForeignCurrencies();
  const rates = {};
  for (const cur of foreign) {
    rates[cur] = await fetchExchangeRate(cur, defaultCur);
  }
  return { default_currency: defaultCur, rates };
}

async function fetchPrice(ticker) {
  if (!ticker) return null;
  try {
    const yf = await getYF();
    if (!yf) return null;
    const result = await yf.quote(ticker);
    if (result && result.regularMarketPrice) {
      return result.regularMarketPrice;
    }
  } catch (e) {
    console.error(`Failed to fetch price for ${ticker}:`, e.message);
  }
  return null;
}

// Fetch full quote data including day change for watchlist
async function fetchQuoteData(ticker) {
  if (!ticker) return null;
  try {
    const yf = await getYF();
    if (!yf) return null;
    const result = await yf.quote(ticker);
    if (result && result.regularMarketPrice) {
      return {
        price: result.regularMarketPrice,
        day_change: result.regularMarketChange || 0,
        day_change_pct: result.regularMarketChangePercent || 0
      };
    }
  } catch (e) {
    console.error(`Failed to fetch quote for ${ticker}:`, e.message);
  }
  return null;
}

// Hard timeout for the token-create ticker probe (Yahoo can be slow or hang).
const YAHOO_TICKER_PROBE_TIMEOUT_MS = 8000;

// Raw quote for the token-create ticker probe. Unlike fetchPrice/fetchQuoteData,
// this lets errors (network, timeout, rate limit) propagate so the caller can
// tell "Yahoo is unavailable" (throw) apart from "Yahoo does not know this
// symbol" (resolves to undefined/null).
async function fetchYahooQuoteForProbe(ticker) {
  let timer;
  try {
    return await Promise.race([
      (async () => {
        const yf = await getYF();
        if (!yf) throw new Error("yahoo-finance2 could not be initialized");
        return await yf.quote(ticker);
      })(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Yahoo Finance quote timed out after ${YAHOO_TICKER_PROBE_TIMEOUT_MS}ms`)),
          YAHOO_TICKER_PROBE_TIMEOUT_MS
        );
        if (timer.unref) timer.unref();
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function isValidDate(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

// Backfill lots after all helpers are defined (deferred to avoid TDZ on ratesSessionCache)
setImmediate(() => { try { rebuildAllLots(); } catch(e) { console.error("rebuildAllLots startup error:", e.message); } });

//--- Async route wrapper (fix #1.1) ---
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

app.use(express.json());

// --- Persistent session store (survives restarts and deploys) ---
// Sessions are kept in the app database. Only a SHA-256 of the session id is stored,
// so a copied database file cannot be used to hijack a login.
class SqliteSessionStore extends session.Store {
  constructor(database) {
    super();
    this.db = database;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid_hash TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires);
    `);
    this.purge();
    this.timer = setInterval(() => this.purge(), 15 * 60 * 1000);
    this.timer.unref();
  }
  static key(sid) { return crypto.createHash("sha256").update(String(sid)).digest("hex"); }
  static expiry(sess) {
    const e = sess && sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : NaN;
    return Number.isFinite(e) ? e : Date.now() + 7 * 24 * 60 * 60 * 1000;
  }
  purge() {
    try { this.db.prepare("DELETE FROM sessions WHERE expires < ?").run(Date.now()); } catch (e) { console.error("session purge:", e.message); }
  }
  get(sid, cb) {
    try {
      const row = this.db.prepare("SELECT sess, expires FROM sessions WHERE sid_hash = ?").get(SqliteSessionStore.key(sid));
      if (!row) return cb(null, null);
      if (row.expires < Date.now()) { this.destroy(sid, () => cb(null, null)); return; }
      cb(null, JSON.parse(row.sess));
    } catch (e) { cb(e); }
  }
  set(sid, sess, cb) {
    try {
      this.db.prepare("INSERT OR REPLACE INTO sessions (sid_hash, sess, expires) VALUES (?, ?, ?)")
        .run(SqliteSessionStore.key(sid), JSON.stringify(sess), SqliteSessionStore.expiry(sess));
      if (cb) cb(null);
    } catch (e) { if (cb) cb(e); }
  }
  touch(sid, sess, cb) {
    try {
      this.db.prepare("UPDATE sessions SET expires = ? WHERE sid_hash = ?").run(SqliteSessionStore.expiry(sess), SqliteSessionStore.key(sid));
      if (cb) cb(null);
    } catch (e) { if (cb) cb(e); }
  }
  destroy(sid, cb) {
    try {
      this.db.prepare("DELETE FROM sessions WHERE sid_hash = ?").run(SqliteSessionStore.key(sid));
      if (cb) cb(null);
    } catch (e) { if (cb) cb(e); }
  }
}

// Optional reverse-proxy settings, off unless set in the environment:
//   TRUST_PROXY=1        trust one proxy hop (nginx) so req.ip is the real client address
//   COOKIE_SECURE=auto   mark the session cookie Secure when the request arrived over HTTPS
//                        (needs TRUST_PROXY and nginx sending X-Forwarded-Proto); "true" forces it
if (process.env.TRUST_PROXY) {
  const tp = process.env.TRUST_PROXY;
  app.set("trust proxy", /^\d+$/.test(tp) ? Number(tp) : tp === "true" ? true : tp);
}
const cookieSecure = process.env.COOKIE_SECURE === "auto" ? "auto" : process.env.COOKIE_SECURE === "true";

// Express-session writes only Expires for connect.sid. iOS Home Screen web
// apps have intermittently dropped/reverted Expires-only session cookies;
// append Max-Age (computed from Expires) so the cookie is explicitly persistent
// and matches the working apps. Also covers clearCookie (Max-Age=0).
function sessionCookieMaxAge(value) {
  const add = (header) => {
    if (typeof header !== "string" || !/^connect\.sid=/.test(header)) return header;
    if (/;\s*Max-Age=/i.test(header)) return header;
    const match = /;\s*Expires=([^;]+)/i.exec(header);
    const expires = match ? Date.parse(match[1]) : NaN;
    if (!Number.isFinite(expires)) return header;
    return `${header}; Max-Age=${Math.max(0, Math.floor((expires - Date.now()) / 1000))}`;
  };
  return Array.isArray(value) ? value.map(add) : add(value);
}
app.use((req, res, next) => {
  const original = res.setHeader;
  res.setHeader = function setHeaderWithSessionAge(name, value) {
    if (String(name).toLowerCase() === "set-cookie") value = sessionCookieMaxAge(value);
    return original.call(this, name, value);
  };
  next();
});

// Session Setup
app.use(session({
  store: new SqliteSessionStore(db),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: cookieSecure, sameSite: "strict", maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

// Indexes for the lookups that run per asset or per ticker (safe to re-run).
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_holdings_name ON holdings(name);
  CREATE INDEX IF NOT EXISTS idx_holdings_ticker ON holdings(ticker);
  CREATE INDEX IF NOT EXISTS idx_holdings_date ON holdings(date);
`);


// --- Personal access tokens (Bearer auth for external agents) ---
function hashToken(raw) {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function bearerToken(req) {
  const header = req.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function denyToken(res) {
  return res.status(403).json({ error: "This token is not allowed to use this endpoint" });
}

function tokenAuth(req, res, next) {
  const header = req.get("authorization") || "";
  if (!header) return next(); // no token: session flow proceeds exactly as today
  // An Authorization header IS present: it must be a valid Bearer token.
  // A bad Bearer token must NEVER fall through to cookie auth or fail-open mode.
  const raw = bearerToken(req);
  const failKey = `tokenfail:${req.ip}`;
  if (!raw) {
    if (!rateLimitWindowed(tokenFailMap, failKey, TOKEN_FAIL_MAX, TOKEN_FAIL_WINDOW)) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(429).json({ error: "Too many invalid token attempts. Try again later." });
    }
    res.setHeader("Cache-Control", "no-store");
    return res.status(401).json({ error: "Invalid or revoked token" });
  }
  const tokenHash = hashToken(raw);
  let row;
  try {
    row = db.prepare("SELECT id, name, profile FROM personal_access_tokens WHERE token_hash = ? AND revoked_at IS NULL").get(tokenHash);
  } catch (e) {
    return next(e);
  }
  if (!row) {
    if (!rateLimitWindowed(tokenFailMap, failKey, TOKEN_FAIL_MAX, TOKEN_FAIL_WINDOW)) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(429).json({ error: "Too many invalid token attempts. Try again later." });
    }
    res.setHeader("Cache-Control", "no-store");
    return res.status(401).json({ error: "Invalid or revoked token" });
  }
  req.token = { id: row.id, name: row.name, profile: row.profile };
  req.tokenHash = tokenHash;
  try {
    db.prepare("UPDATE personal_access_tokens SET last_used_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
  } catch (e) {}
  return next();
}

// Per-token rate limit bucket: 300 requests/hour. Runs after tokenAuth.
function tokenRateLimit(req, res, next) {
  if (!req.token) return next();
  if (!rateLimitWindowed(tokenBucketMap, `token:${req.tokenHash}`, TOKEN_BUCKET_MAX, TOKEN_BUCKET_WINDOW)) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(429).json({ error: "Token rate limit reached. Slow down and try again later." });
  }
  return next();
}

// Cache hygiene: every token-authenticated response and every /api/tokens*
// response carries `Cache-Control: no-store`.
function tokenCacheHeaders(req, res, next) {
  if (req.token || req.path.startsWith("/api/tokens")) {
    res.setHeader("Cache-Control", "no-store");
  }
  return next();
}

// Token scope gate (default-deny). Mounted at app root so req.path is the full
// pathname; MUST run before any route handler that can terminate a request
// (including GET /api/csrf-token, /api/session and the auth routes registered
// before/around authMiddleware).
const TOKEN_READ_GETS = new Set([
  "/api/holdings",
  "/api/summary",
  "/api/allocation",
  "/api/breakdown",
  "/api/closed-positions",
  "/api/capital-gains",
  "/api/monthly-investments",
  "/api/vintage-returns",
  "/api/watchlist",
  "/api/settings/asset-classes",
  "/api/settings/asset-types",
  "/api/settings/brokers",
  "/api/settings/tickers",
  "/api/settings/currency",
  "/api/autocomplete/assets",
  "/api/assets/names",
  "/api/ticker-for-asset",
  "/api/exchange-rate",
]);

function tokenScopeGate(req, res, next) {
  if (!req.token) return next();
  const method = req.method;
  const pathname = req.path;
  if (method === "GET") {
    if (TOKEN_READ_GETS.has(pathname)) return next();
    if (/^\/api\/holdings\/\d+$/.test(pathname)) return next(); // numeric id only
    if (/^\/api\/price\/[^/]+$/.test(pathname)) return next();
    return denyToken(res);
  }
  const profile = req.token.profile;
  if (method === "POST" && pathname === "/api/holdings" && (profile === "write" || profile === "manage")) {
    return next();
  }
  // Option A (v4.21.0): write tokens may edit one existing transaction at a
  // time. Numeric id only, so batch-delete, batch-update, rename-asset and
  // :id/copy can never slip through. DELETE always stays denied for write.
  if (method === "PUT" && /^\/api\/holdings\/\d+$/.test(pathname) && (profile === "write" || profile === "manage")) {
    return next();
  }
  // Opt-in `manage` profile: full single-ledger holding CRUD plus the primary
  // bulk/copy/rename holding actions. Settings, watchlist, prices, import/export
  // and token management stay denied. Legacy read/write are not widened.
  if (profile === "manage") {
    if (method === "DELETE" && /^\/api\/holdings\/\d+$/.test(pathname)) return next();
    if (method === "POST" && /^\/api\/holdings\/\d+\/copy$/.test(pathname)) return next();
    if (method === "POST" && (
      pathname === "/api/holdings/batch-update" ||
      pathname === "/api/holdings/batch-delete" ||
      pathname === "/api/holdings/rename-asset"
    )) return next();
  }
  return denyToken(res);
}

// --- CSRF Protection ---
const CSRF_EXEMPT_PATHS = [
  "/api/setup",
  "/api/login",
  "/api/auth/migrate",
  "/api/auth/recovery",
  "/api/csrf-token"
];

// Initialize CSRF only for authenticated sessions. Unauthenticated/static
// requests must not create anonymous sessions or emit Set-Cookie: asset and
// manifest fetches without cookies were creating hundreds of junk rows and
// noisy Set-Cookie headers on iOS web apps.
function csrfTokenMiddleware(req, res, next) {
  if (req.session && (req.session.userId || req.session.authenticated === true) && !req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  }
  next();
}

function csrfProtectionMiddleware(req, res, next) {
  if (req.token) return next(); // token-authenticated requests skip CSRF (no session)
  // Token management is handled (including its own CSRF check for sessions)
  // by requireTokenManager so unauthenticated callers get 401/403, not a
  // CSRF error.
  if (req.path === "/api/tokens" || req.path.startsWith("/api/tokens/")) return next();
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  if (CSRF_EXEMPT_PATHS.includes(req.path)) return next();
  const token = req.headers["x-csrf-token"];
  if (!token || token !== req.session.csrfToken) {
    return res.status(403).json({ error: "Invalid CSRF token. Please refresh and try again." });
  }
  next();
}

function authMiddleware(req, res, next) {
  // Token-authenticated requests: allow /api/* through (the scope gate
  // decides); never serve app HTML or the sign-in page to a token. Applies
  // regardless of whether an account exists yet.
  if (req.token) {
    if (req.path.startsWith("/api/")) return next();
    return denyToken(res);
  }
  const openPaths = [
    "/api/session",
    "/api/version",
    "/api/setup",
    "/api/login",
    "/api/auth/migrate",
    "/api/auth/recovery",
    "/api/csrf-token",
    "/manifest.json",
    "/sw.js",
    "/style.css",
    "/app.js",
    "/shortcuts.js",
    "/favicon.svg",
    "/favicon-32.png",
    "/favicon-16.png",
    "/favicon-32x32.png",
    "/favicon-16x16.png",
    "/apple-touch-icon.png",
    "/icon-192.png",
    "/icon-512.png"
  ];

  if (openPaths.includes(req.path)) {
    return next();
  }
  // Self-hosted fonts must load on the sign-in page itself
  if (req.path.startsWith("/fonts/")) {
    return next();
  }
  // Token management decides its own 401/403 (requires session + configured account).
  if (req.path === "/api/tokens" || req.path.startsWith("/api/tokens/")) {
    return next();
  }

  const user = getAccountUser();
  if (sessionIsAuthenticated(req, user)) {
    return next();
  }
  if (req.path.startsWith("/api/")) {
    return res.status(401).json({ error: "Unauthorized. Please sign in first." });
  }
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Auth-Page", "1");
  return res.send(getAuthPage());
}

function getAuthPage() {
  const APP_NAME = "Invest More";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>${APP_NAME} — Sign in</title>
<link rel="icon" href="/favicon-32x32.png" sizes="32x32" type="image/png">
<link rel="icon" href="/favicon-16x16.png" sizes="16x16" type="image/png">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="manifest" href="/manifest.json">
<meta name="theme-color" content="#f5efe6">
<link rel="preload" href="/fonts/fraunces-latin-var.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/outfit-latin-var.woff2" as="font" type="font/woff2" crossorigin>
<script>
(function(){
  try {
    var s = localStorage.getItem("theme-preference");
    var theme = s === "dark" ? "dark" : s === "light" ? "light" : (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", theme);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", theme === "dark" ? "#000000" : "#f5efe6");
  } catch (e) {}
})();
</script>
<style>
  @font-face { font-family: 'Fraunces'; font-style: normal; font-weight: 100 900; font-display: swap; src: url('/fonts/fraunces-latin-var.woff2') format('woff2'); }
  @font-face { font-family: 'Outfit'; font-style: normal; font-weight: 300 700; font-display: swap; src: url('/fonts/outfit-latin-var.woff2') format('woff2'); }
  :root {
    --bg: #f5efe6; --surface: #fdfbf7; --elevated: #fcfcfc; --text: #2c241b;
    --text-secondary: #6b5c4c; --text-faint: #9a8a7a; --border: #e8ddd0;
    --accent: #111111; --accent-glow: rgba(44,36,27,0.11); --red: #c53030;
  }
  [data-theme="dark"] {
    --bg: #000000; --surface: #141414; --elevated: #1c1c1c; --text: #e4e4e4;
    --text-secondary: #a0a0a0; --text-faint: #737373; --border: #2a2a2a;
    --accent: #f5f5f5; --accent-glow: rgba(255,255,255,0.10); --red: #f87171;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #000000; --surface: #141414; --elevated: #1c1c1c; --text: #e4e4e4;
      --text-secondary: #a0a0a0; --text-faint: #737373; --border: #2a2a2a;
      --accent: #f5f5f5; --accent-glow: rgba(255,255,255,0.10); --red: #f87171;
    }
  }
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: 'Outfit', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    background: var(--bg); color: var(--text); min-height: 100vh; min-height: 100dvh;
    display: flex; align-items: center; justify-content: center; padding: 16px;
    -webkit-font-smoothing: antialiased; overflow-x: hidden;
  }
  [hidden] { display: none !important; }
  .auth-card {
    width: 100%; max-width: 380px; background: var(--surface);
    border: 1px solid var(--border); border-radius: 14px; padding: 30px 26px;
    box-shadow: var(--shadow-card, 0 1px 2px rgba(0,0,0,0.05));
  }
  h1 {
    font-family: 'Fraunces', Georgia, serif; font-size: 1.25rem; font-weight: 700;
    margin: 0 0 8px; color: var(--text); text-align: center; letter-spacing: -0.01em;
  }
  .subtitle {
    color: var(--text-faint); font-size: 0.78rem; line-height: 1.45;
    margin: 0 0 18px; text-align: center;
  }
  label {
    display: block; font-size: 0.72rem; color: var(--text-secondary);
    margin: 12px 0 4px; text-align: left;
  }
  input[type="text"], input[type="password"] {
    display: block; width: 100%; min-height: 42px; padding: 10px 12px;
    border: 1px solid var(--border); border-radius: 6px; background: var(--elevated);
    color: var(--text); font-family: inherit; font-size: 1rem; outline: none;
    transition: border-color 0.15s, box-shadow 0.15s;
  }
  input:focus { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-glow); }
  .pw-wrap { position: relative; }
  .pw-wrap input { padding-right: 62px; }
  .pw-toggle {
    position: absolute; right: 4px; top: 50%; transform: translateY(-50%);
    background: transparent; border: none; color: var(--text-secondary);
    font-family: inherit; font-size: 0.7rem; font-weight: 600; cursor: pointer;
    padding: 8px 8px; min-height: 36px; min-width: 48px;
  }
  .pw-toggle:hover { color: var(--text); }
  .primary {
    width: 100%; margin-top: 18px; padding: 10px 16px; min-height: 42px;
    background: var(--accent); color: var(--surface); border: none; border-radius: 6px;
    font-family: inherit; font-size: 0.82rem; font-weight: 600; cursor: pointer;
    transition: opacity 0.15s;
  }
  .primary:hover { opacity: 0.85; }
  .primary:disabled { opacity: 0.5; cursor: not-allowed; }
  .secondary {
    width: 100%; margin-top: 8px; padding: 9px 16px; min-height: 40px;
    background: transparent; color: var(--text-secondary); border: 1px solid var(--border);
    border-radius: 6px; font-family: inherit; font-size: 0.78rem; font-weight: 600; cursor: pointer;
  }
  .secondary:hover { color: var(--text); border-color: var(--accent); }
  .error { color: var(--red); font-size: 0.74rem; margin: 10px 0 0; min-height: 1.1em; text-align: center; }
  .hint { color: var(--text-faint); font-size: 0.68rem; margin: 6px 0 0; }
  .link-row { font-size: 0.74rem; margin: 12px 0 0; text-align: center; }
  .link-row a { color: var(--accent); font-weight: 600; text-decoration: none; }
  .link-row a:hover { text-decoration: underline; }
  .recovery-code {
    display: block; font-family: 'SF Mono', 'Fira Code', monospace; font-size: 1.05rem;
    font-weight: 700; letter-spacing: 0.08em; word-break: break-all; text-align: center;
    background: var(--elevated); border: 1px dashed var(--border); border-radius: 6px;
    padding: 12px; margin: 14px 0; color: var(--accent); user-select: all;
  }
  .loading { text-align: center; color: var(--text-faint); font-size: 0.82rem; padding: 12px 0; }
  @media (max-width: 420px) { .auth-card { padding: 24px 18px; } }
</style>
</head>
<body>
<main class="auth-card">
  <div id="loading-view" class="loading">Loading…</div>

  <form id="setup-form" class="view" hidden novalidate>
    <h1>Create your account</h1>
    <p class="subtitle">Set up the username and password you'll use to sign in to ${APP_NAME}.</p>
    <label for="setup-username">Username</label>
    <input type="text" id="setup-username" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="50" required />
    <label for="setup-password">Password</label>
    <div class="pw-wrap">
      <input type="password" id="setup-password" name="password" autocomplete="new-password" maxlength="200" required />
      <button type="button" class="pw-toggle" data-target="setup-password" aria-label="Show password">Show</button>
    </div>
    <label for="setup-confirm">Confirm password</label>
    <div class="pw-wrap">
      <input type="password" id="setup-confirm" name="confirm" autocomplete="new-password" maxlength="200" required />
      <button type="button" class="pw-toggle" data-target="setup-confirm" aria-label="Show password">Show</button>
    </div>
    <p class="hint">At least 8 characters.</p>
    <button type="submit" class="primary" id="setup-submit">Create account</button>
    <p class="error" role="alert" aria-live="assertive" id="setup-error"></p>
  </form>

  <form id="migrate-form" class="view" hidden novalidate>
    <h1>Migrate your account</h1>
    <p class="subtitle">${APP_NAME} now uses a username and password instead of a PIN. Enter your current PIN and choose your new sign-in.</p>
    <div id="migrate-pin-group">
      <label for="migrate-pin">Current PIN</label>
      <input type="password" id="migrate-pin" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" />
    </div>
    <div id="migrate-recovery-group" hidden>
      <label for="migrate-recovery">Recovery code</label>
      <input type="text" id="migrate-recovery" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" />
    </div>
    <p class="link-row"><a href="#" id="migrate-toggle">Forgot PIN? Use recovery code</a></p>
    <label for="migrate-username">Username</label>
    <input type="text" id="migrate-username" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="50" required />
    <label for="migrate-password">New password</label>
    <div class="pw-wrap">
      <input type="password" id="migrate-password" name="password" autocomplete="new-password" maxlength="200" required />
      <button type="button" class="pw-toggle" data-target="migrate-password" aria-label="Show password">Show</button>
    </div>
    <label for="migrate-confirm">Confirm password</label>
    <div class="pw-wrap">
      <input type="password" id="migrate-confirm" name="confirm" autocomplete="new-password" maxlength="200" required />
      <button type="button" class="pw-toggle" data-target="migrate-confirm" aria-label="Show password">Show</button>
    </div>
    <p class="hint">At least 8 characters.</p>
    <button type="submit" class="primary" id="migrate-submit">Migrate account</button>
    <p class="error" role="alert" aria-live="assertive" id="migrate-error"></p>
  </form>

  <form id="login-form" class="view" hidden novalidate>
    <h1>Sign in</h1>
    <p class="subtitle">Sign in to ${APP_NAME}.</p>
    <label for="login-username">Username</label>
    <input type="text" id="login-username" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="50" required />
    <label for="login-password">Password</label>
    <div class="pw-wrap">
      <input type="password" id="login-password" name="password" autocomplete="current-password" maxlength="200" required />
      <button type="button" class="pw-toggle" data-target="login-password" aria-label="Show password">Show</button>
    </div>
    <button type="submit" class="primary" id="login-submit">Sign in</button>
    <p class="error" role="alert" aria-live="assertive" id="login-error"></p>
    <p class="link-row"><a href="#" id="login-forgot">Forgot password?</a></p>
  </form>

  <form id="recovery-form" class="view" hidden novalidate>
    <h1>Reset password</h1>
    <p class="subtitle">Enter your username and recovery code, then choose a new password.</p>
    <label for="recovery-username">Username</label>
    <input type="text" id="recovery-username" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="50" required />
    <label for="recovery-code-input">Recovery code</label>
    <input type="text" id="recovery-code-input" name="recoveryCode" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" required />
    <label for="recovery-password">New password</label>
    <div class="pw-wrap">
      <input type="password" id="recovery-password" name="password" autocomplete="new-password" maxlength="200" required />
      <button type="button" class="pw-toggle" data-target="recovery-password" aria-label="Show password">Show</button>
    </div>
    <label for="recovery-confirm">Confirm password</label>
    <div class="pw-wrap">
      <input type="password" id="recovery-confirm" name="confirm" autocomplete="new-password" maxlength="200" required />
      <button type="button" class="pw-toggle" data-target="recovery-confirm" aria-label="Show password">Show</button>
    </div>
    <p class="hint">At least 8 characters.</p>
    <button type="submit" class="primary" id="recovery-submit">Reset password</button>
    <p class="error" role="alert" aria-live="assertive" id="recovery-error"></p>
    <p class="link-row"><a href="#" id="recovery-back">Back to sign in</a></p>
  </form>

  <div id="result-view" class="view" hidden>
    <h1>Save your recovery code</h1>
    <p class="subtitle">This is the only time this code will be shown. You won't see it again — save it somewhere safe. You'll need it if you forget your password.</p>
    <code id="recovery-code" class="recovery-code"></code>
    <button type="button" class="secondary" id="copy-recovery">Copy code</button>
    <p class="hint" id="copy-status" role="status"></p>
    <button type="button" class="primary" id="continue-btn">I've saved it — continue</button>
  </div>
</main>
<script>
(function () {
  var $ = function (id) { return document.getElementById(id); };
  function show(id) {
    var views = document.querySelectorAll(".view");
    for (var i = 0; i < views.length; i++) views[i].hidden = views[i].id !== id;
    $("loading-view").hidden = true;
  }
  function setError(id, msg) { $(id).textContent = msg || ""; }
  function setBusy(btn, busy, busyLabel) {
    if (busy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = busyLabel;
      btn.disabled = true;
    } else {
      if (btn.dataset.label) btn.textContent = btn.dataset.label;
      btn.disabled = false;
    }
  }
  async function postJson(url, body) {
    try {
      var res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {})
      });
      var data = {};
      try { data = await res.json(); } catch (e) {}
      return { ok: res.ok, status: res.status, data: data };
    } catch (e) {
      return { ok: false, status: 0, data: { error: "Network error. Check your connection and try again." } };
    }
  }
  function showRecovery(code) {
    $("recovery-code").textContent = code || "";
    $("copy-status").textContent = "";
    $("continue-btn").textContent = "I've saved it — continue";
    show("result-view");
  }

  // Show/hide password toggles
  var toggles = document.querySelectorAll(".pw-toggle");
  for (var t = 0; t < toggles.length; t++) {
    toggles[t].addEventListener("click", function () {
      var input = $(this.getAttribute("data-target"));
      if (!input) return;
      var showPw = input.type === "password";
      input.type = showPw ? "text" : "password";
      this.textContent = showPw ? "Hide" : "Show";
      this.setAttribute("aria-label", showPw ? "Hide password" : "Show password");
    });
  }

  // Migration: PIN vs recovery code
  var migrationUsesRecovery = false;
  $("migrate-toggle").addEventListener("click", function (e) {
    e.preventDefault();
    migrationUsesRecovery = !migrationUsesRecovery;
    $("migrate-pin-group").hidden = migrationUsesRecovery;
    $("migrate-recovery-group").hidden = !migrationUsesRecovery;
    $("migrate-toggle").textContent = migrationUsesRecovery ? "Use PIN instead" : "Forgot PIN? Use recovery code";
    setError("migrate-error", "");
    (migrationUsesRecovery ? $("migrate-recovery") : $("migrate-pin")).focus();
  });

  $("login-forgot").addEventListener("click", function (e) {
    e.preventDefault();
    setError("login-error", "");
    setError("recovery-error", "");
    show("recovery-form");
    $("recovery-username").focus();
  });
  $("recovery-back").addEventListener("click", function (e) {
    e.preventDefault();
    setError("recovery-error", "");
    show("login-form");
    $("login-username").focus();
  });

  $("setup-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    var btn = $("setup-submit");
    setError("setup-error", "");
    setBusy(btn, true, "Creating account…");
    var r = await postJson("/api/setup", {
      username: $("setup-username").value,
      password: $("setup-password").value,
      confirm: $("setup-confirm").value
    });
    setBusy(btn, false);
    if (r.ok) showRecovery(r.data.recoveryCode);
    else setError("setup-error", r.data.error || "Could not create account.");
  });

  $("migrate-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    var btn = $("migrate-submit");
    setError("migrate-error", "");
    var body = {
      username: $("migrate-username").value,
      password: $("migrate-password").value,
      confirm: $("migrate-confirm").value
    };
    if (migrationUsesRecovery) body.recoveryCode = $("migrate-recovery").value;
    else body.pin = $("migrate-pin").value;
    setBusy(btn, true, "Migrating…");
    var r = await postJson("/api/auth/migrate", body);
    setBusy(btn, false);
    if (r.ok) showRecovery(r.data.recoveryCode);
    else setError("migrate-error", r.data.error || "Incorrect PIN or recovery code.");
  });

  $("login-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    var btn = $("login-submit");
    setError("login-error", "");
    setBusy(btn, true, "Signing in…");
    var r = await postJson("/api/login", {
      username: $("login-username").value,
      password: $("login-password").value
    });
    if (r.ok) { window.location.reload(); return; }
    setBusy(btn, false);
    setError("login-error", r.data.error || "Incorrect username or password.");
  });

  $("recovery-form").addEventListener("submit", async function (e) {
    e.preventDefault();
    var btn = $("recovery-submit");
    setError("recovery-error", "");
    setBusy(btn, true, "Resetting…");
    var r = await postJson("/api/auth/recovery", {
      username: $("recovery-username").value,
      recoveryCode: $("recovery-code-input").value,
      password: $("recovery-password").value,
      confirm: $("recovery-confirm").value
    });
    if (r.ok) { showRecovery(r.data.recoveryCode); setBusy(btn, false); return; }
    setBusy(btn, false);
    setError("recovery-error", r.data.error || "Invalid username or recovery code.");
  });

  $("copy-recovery").addEventListener("click", async function () {
    var code = $("recovery-code").textContent || "";
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        var range = document.createRange();
        range.selectNodeContents($("recovery-code"));
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand("copy");
      }
      $("copy-status").textContent = "Copied.";
    } catch (e) {
      $("copy-status").textContent = "Could not copy automatically — select the code and copy it manually.";
    }
  });
  $("continue-btn").addEventListener("click", function () { window.location.reload(); });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(function () {});
  }

  (async function init() {
    let session = null;
    try {
      var res = await fetch("/api/session");
      if (res.ok) session = await res.json();
    } catch (e) {}
    if (!session) {
      show("login-form");
      setError("login-error", "Could not reach the server. Reload to try again.");
      return;
    }
    if (session.authenticated && !session.needsMigration) { window.location.reload(); return; }
    if (session.needsSetup) {
      show("setup-form");
      $("setup-username").focus();
    } else if (session.needsMigration) {
      show("migrate-form");
      $("migrate-pin").focus();
    } else {
      show("login-form");
      $("login-username").focus();
    }
  })();
})();
</script>
</body>
</html>`;
}

app.use(tokenAuth);
app.use(tokenRateLimit);
app.use(tokenCacheHeaders);
// Scope gate MUST run before any route handler that can terminate a request,
// including the early GET /api/csrf-token handler below.
app.use(tokenScopeGate);

app.use(csrfTokenMiddleware);

// CSRF token endpoint — returns the current session's CSRF token
// Must be registered after csrfTokenMiddleware so the token is initialized
app.get("/api/csrf-token", (req, res) => {
  return res.json({ token: req.session.csrfToken || "" });
});

app.use(csrfProtectionMiddleware);
app.use(authMiddleware);
app.use(compression());
app.get("/api/version", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ version: VERSION });
});

app.get(["/", "/index.html"], (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(INDEX_HTML);
});

app.use(express.static(path.join(__dirname, "public"), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith(".html")) {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    } else if (filePath.endsWith(".js") || filePath.endsWith(".css")) {
      res.setHeader("Cache-Control", "public, no-cache");
    } else if (filePath.endsWith(".woff2") || filePath.endsWith(".woff")) {
      res.setHeader("Cache-Control", "public, max-age=604800");
    } else if (/\.(png|svg|ico|webp)$/i.test(filePath) || filePath.endsWith("manifest.json")) {
      res.setHeader("Cache-Control", "public, max-age=86400");
    }
  }
}));

// --- SETTINGS APIS ---
app.get("/api/settings/asset-classes", (req, res) => {
  res.json(db.prepare("SELECT * FROM asset_classes ORDER BY sort_order, id").all());
});

app.post("/api/settings/asset-classes", (req, res) => {
  const { name, color } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Name is required." });
  const count = db.prepare("SELECT COUNT(*) as c FROM asset_classes").get().c;
  if (count >= 10) return res.status(400).json({ error: "Maximum 10 categories allowed." });
  try {
    const result = db.prepare("INSERT INTO asset_classes (name, color, sort_order) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order),0)+1 FROM asset_classes))").run(name.trim(), color || '');
    res.json({ id: result.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: "Already exists." });
  }
});

app.put("/api/settings/asset-classes/:id", (req, res) => {
  const id = Number(req.params.id);
  const { name, color } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Name is required." });
  const old = db.prepare("SELECT name FROM asset_classes WHERE id = ?").get(id);
  if (!old) return res.status(404).json({ error: "Not found." });

  db.transaction(() => {
    db.prepare("UPDATE asset_classes SET name = ?, color = ? WHERE id = ?").run(name.trim(), color || '', id);
    db.prepare("UPDATE holdings SET asset_class = ? WHERE asset_class = ?").run(name.trim(), old.name);
  })();
  res.json({ success: true });
});

app.delete("/api/settings/asset-classes/:id", (req, res) => {
  const id = Number(req.params.id);
  const item = db.prepare("SELECT name FROM asset_classes WHERE id = ?").get(id);
  if (!item) return res.status(404).json({ error: "Not found." });
  const count = db.prepare("SELECT COUNT(*) as c FROM holdings WHERE asset_class = ?").get(item.name).c;
  if (count > 0) {
    return res.status(400).json({ error: `Cannot delete "${item.name}" - ${count} holdings use this category. Batch reassign them first.` });
  }
  db.prepare("DELETE FROM asset_classes WHERE id = ?").run(id);
  res.json({ success: true });
});

//--- Asset Types ---
app.get("/api/settings/asset-types", (req, res) => {
  res.json(db.prepare("SELECT * FROM asset_types ORDER BY sort_order, id").all());
});

app.post("/api/settings/asset-types", (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Name is required." });
  const count = db.prepare("SELECT COUNT(*) as c FROM asset_types").get().c;
  if (count >= 10) return res.status(400).json({ error: "Maximum 10 types allowed." });
  try {
    const result = db.prepare("INSERT INTO asset_types (name, sort_order) VALUES (?, (SELECT COALESCE(MAX(sort_order),0)+1 FROM asset_types))").run(name.trim());
    res.json({ id: result.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: "Already exists." });
  }
});

app.put("/api/settings/asset-types/:id", (req, res) => {
  const id = Number(req.params.id);
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Name is required." });
  const old = db.prepare("SELECT name FROM asset_types WHERE id = ?").get(id);
  if (!old) return res.status(404).json({ error: "Not found." });

  db.transaction(() => {
    db.prepare("UPDATE asset_types SET name = ? WHERE id = ?").run(name.trim(), id);
    db.prepare("UPDATE holdings SET asset_type = ? WHERE asset_type = ?").run(name.trim(), old.name);
  })();
  res.json({ success: true });
});

app.delete("/api/settings/asset-types/:id", (req, res) => {
  const id = Number(req.params.id);
  const item = db.prepare("SELECT name FROM asset_types WHERE id = ?").get(id);
  if (!item) return res.status(404).json({ error: "Not found." });
  const count = db.prepare("SELECT COUNT(*) as c FROM holdings WHERE asset_type = ?").get(item.name).c;
  if (count > 0) {
    return res.status(400).json({ error: `Cannot delete "${item.name}" - ${count} holdings use this type. Batch reassign them first.` });
  }
  db.prepare("DELETE FROM asset_types WHERE id = ?").run(id);
  res.json({ success: true });
});

//--- Brokers ---
app.get("/api/settings/brokers", (req, res) => {
  res.json(db.prepare("SELECT * FROM brokers ORDER BY sort_order, id").all());
});

app.post("/api/settings/brokers", (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Name is required." });
  try {
    const result = db.prepare("INSERT INTO brokers (name, sort_order) VALUES (?, (SELECT COALESCE(MAX(sort_order),0)+1 FROM brokers))").run(name.trim());
    res.json({ id: result.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: "Already exists." });
  }
});

app.put("/api/settings/brokers/:id", (req, res) => {
  const id = Number(req.params.id);
  const { name } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: "Name is required." });
  const old = db.prepare("SELECT name FROM brokers WHERE id = ?").get(id);
  if (!old) return res.status(404).json({ error: "Not found." });

  db.transaction(() => {
    db.prepare("UPDATE brokers SET name = ? WHERE id = ?").run(name.trim(), id);
    db.prepare("UPDATE holdings SET broker = ? WHERE broker = ?").run(name.trim(), old.name);
  })();
  res.json({ success: true });
});

app.delete("/api/settings/brokers/:id", (req, res) => {
  const id = Number(req.params.id);
  const item = db.prepare("SELECT name FROM brokers WHERE id = ?").get(id);
  if (!item) return res.status(404).json({ error: "Not found." });
  const count = db.prepare("SELECT COUNT(*) as c FROM holdings WHERE broker = ?").get(item.name).c;
  if (count > 0) {
    return res.status(400).json({ error: `Cannot delete "${item.name}" - ${count} holdings use this broker. Batch reassign them first.` });
  }
  db.prepare("DELETE FROM brokers WHERE id = ?").run(id);
  res.json({ success: true });
});

//--- Ticker mapping ---
app.get("/api/settings/tickers", (req, res) => {
  res.json(db.prepare("SELECT * FROM ticker_map ORDER BY asset_name").all());
});

app.put("/api/settings/tickers", (req, res) => {
  const { asset_name, ticker } = req.body;
  if (!asset_name || !ticker) return res.status(400).json({ error: "Asset name and ticker are required." });
  db.prepare("INSERT OR REPLACE INTO ticker_map (asset_name, ticker) VALUES (?, ?)").run(asset_name.trim(), ticker.trim());
  db.prepare("UPDATE holdings SET ticker = ? WHERE name = ?").run(ticker.trim(), asset_name.trim());
  res.json({ success: true });
});

app.delete("/api/settings/tickers/:name", (req, res) => {
  const assetName = req.params.name;
  const count = db.prepare("SELECT COUNT(*) as c FROM holdings WHERE name = ?").get(assetName).c;
  if (count > 0) {
    return res.status(400).json({ error: `Cannot delete - ${count} holdings use this ticker. Update the ticker value instead.` });
  }
  db.prepare("DELETE FROM ticker_map WHERE asset_name = ?").run(assetName);
  res.json({ success: true });
});

// --- HOLDINGS APIS ---
app.get("/api/autocomplete/assets", (req, res) => {
  const q = (req.query.q || "").toLowerCase();
  if (!q) return res.json([]);
  const rows = db.prepare("SELECT DISTINCT name FROM holdings WHERE LOWER(name) LIKE ? ORDER BY name LIMIT 10").all(`%${q}%`);
  res.json(rows.map(r => r.name));
});

app.get("/api/assets/names", (req, res) => {
  const rows = db.prepare("SELECT DISTINCT name, COUNT(*) as count FROM holdings GROUP BY name ORDER BY name").all();
  res.json(rows);
});

app.get("/api/ticker-for-asset", (req, res) => {
  const name = (req.query.name || "").trim();
  if (!name) return res.json({ ticker: "" });
  const row = db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get(name);
  res.json({ ticker: row ? row.ticker : "" });
});

// GET single holding by ID (fix #1.11)
app.get("/api/holdings/:id", (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare("SELECT * FROM holdings WHERE id = ?").get(id);
  if (!row) return res.status(404).json({ error: "Not found." });
  const isSell = row.txn_type === "sell";
  const current_value = (!isSell && row.current_price && row.quantity > 0) ? (row.current_price * row.quantity) : null;
  const gain_loss = current_value != null ? (current_value - row.invested_amount) : null;
  const gain_loss_pct = (gain_loss != null && row.invested_amount) ? (gain_loss / row.invested_amount * 100) : null;
  res.json({ ...row, current_value, gain_loss, gain_loss_pct });
});

app.get("/api/holdings", (req, res) => {
  let rows = db.prepare("SELECT * FROM holdings ORDER BY date DESC, id DESC").all();

  const {
    name,
    year,
    month,
    asset_class,
    asset_type,
    broker,
    currency,
    txn_type
  } = req.query;

  if (name) rows = rows.filter(r => r.name.toLowerCase().includes(name.toLowerCase()));

  if (year) {
    rows = rows.filter(r => r.date && r.date.substring(0, 4) === year);
  }

  if (month) {
    rows = rows.filter(r => r.date && r.date.substring(5, 7) === month);
  }

  if (asset_class) rows = rows.filter(r => r.asset_class === asset_class);
  if (asset_type) rows = rows.filter(r => r.asset_type === asset_type);
  if (broker) rows = rows.filter(r => r.broker === broker);
  if (currency) rows = rows.filter(r => r.currency === currency);
  if (txn_type) rows = rows.filter(r => (r.txn_type || 'buy') === txn_type);

  rows = rows.map(r => {
    const isSell = r.txn_type === "sell";
    const current_value = (!isSell && r.current_price && r.quantity > 0) ? (r.current_price * r.quantity) : null;
    const gain_loss = current_value != null ? (current_value - r.invested_amount) : null;
    const gain_loss_pct = (gain_loss != null && r.invested_amount) ? (gain_loss / r.invested_amount * 100) : null;
    return { ...r, current_value, gain_loss, gain_loss_pct };
  });
  res.json(rows);
});

// --- Token-authenticated idempotent holding creation (tokens only) ---
const TOKEN_NUMERIC_FIELDS = ["buy_price", "quantity", "invested_amount", "invested_base"];

function validateTokenNumerics(body) {
  // Strict validation: each declared numeric field, when present, must be a
  // finite number. Garbage and null must never collapse into one fingerprint.
  const normalized = {};
  for (const field of TOKEN_NUMERIC_FIELDS) {
    const v = body[field];
    if (v === undefined || v === null || v === "") continue; // absent
    let n;
    if (typeof v === "number") {
      n = v;
    } else if (typeof v === "string") {
      if (!v.trim()) continue; // blank string counts as absent
      n = Number(v);
    } else {
      return { error: `Invalid numeric field: ${field}. Must be a finite number.` };
    }
    if (!Number.isFinite(n)) {
      return { error: `Invalid numeric field: ${field}. Must be a finite number.` };
    }
    normalized[field] = n;
  }
  return { normalized };
}

function fingerprintTokenPayload(body, normalized) {
  // Canonical form: object keys sorted; declared numeric fields in normalized
  // number form (1700 vs "1700" stable); string fields kept exact, no case
  // folding or extra trimming. The idempotency_key body field is excluded.
  const canonical = {};
  for (const k of Object.keys(body).filter((key) => key !== "idempotency_key").sort()) {
    if (TOKEN_NUMERIC_FIELDS.includes(k) && normalized[k] !== undefined) {
      canonical[k] = normalized[k];
    } else {
      canonical[k] = body[k];
    }
  }
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function sleepSyncMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch (e) {}
}

// Decides the ticker for a token create BEFORE the synchronous transaction
// opens. Order: blank ticker keeps today's behavior (reuse an existing mapping,
// otherwise save blank with no mapping); an existing mapping is reused when it
// matches (case-insensitive, stored casing untouched) or is a 409 conflict;
// a ticker with no mapping is validated against Yahoo so a new mapping can be
// created atomically inside the transaction. Throws { status, message } for
// conflicts, unknown symbols (400) and Yahoo unavailability (503).
async function resolveTickerForTokenCreate(assetName, ticker) {
  const name = String(assetName || "").trim();
  const inputTicker = ticker === undefined || ticker === null ? "" : String(ticker).trim();
  const mapped = db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get(name);

  if (!inputTicker) {
    return { ticker: mapped ? mapped.ticker : "", probe: null };
  }
  if (mapped) {
    if (String(mapped.ticker).toUpperCase() !== inputTicker.toUpperCase()) {
      throw { status: 409, message: "Ticker conflicts with the existing mapping; change it in the app UI" };
    }
    return { ticker: mapped.ticker, probe: null };
  }

  const cleanTicker = inputTicker.toUpperCase();
  let result;
  try {
    result = await fetchYahooQuoteForProbe(cleanTicker);
  } catch (e) {
    console.error(`Ticker probe failed for ${cleanTicker}:`, e && e.message ? e.message : e);
    throw {
      status: 503,
      message: "Yahoo Finance is unavailable right now; nothing was written. Retry with the same Idempotency-Key."
    };
  }
  if (!result || !result.regularMarketPrice) {
    throw {
      status: 400,
      message: `Could not resolve ticker "${cleanTicker}" on Yahoo Finance. Check the symbol and retry.`
    };
  }

  return {
    ticker: cleanTicker,
    probe: {
      ticker: cleanTicker,
      quoteData: {
        price: result.regularMarketPrice,
        day_change: result.regularMarketChange || 0,
        day_change_pct: result.regularMarketChangePercent || 0
      },
      shortName: result.shortName || result.longName || "",
      currency: result.currency || ""
    }
  };
}

async function handleTokenHoldingCreate(req, res) {
  const body = req.body || {};
  const rawKey = req.get("Idempotency-Key") !== undefined ? req.get("Idempotency-Key") : body.idempotency_key;
  if (rawKey === undefined || rawKey === null) {
    return res.status(400).json({ error: "Idempotency-Key header is required for API creates" });
  }
  if (typeof rawKey !== "string" || !rawKey.trim() || rawKey.trim().length > 200) {
    return res.status(400).json({ error: "Invalid idempotency key" });
  }
  const idemKey = rawKey.trim();

  const numCheck = validateTokenNumerics(body);
  if (numCheck.error) return res.status(400).json({ error: numCheck.error });
  const normalized = numCheck.normalized;
  const payloadHash = fingerprintTokenPayload(body, normalized);

  const tokenId = req.token.id;
  const now = new Date().toISOString();
  const inputTicker = body.ticker === undefined || body.ticker === null ? "" : String(body.ticker).trim();

  const createTxn = db.transaction((tickerPlan) => {
    const claim = db.prepare("SELECT method, route, payload_hash, holding_id FROM idempotency_keys WHERE token_id = ? AND key = ?").get(tokenId, idemKey);
    if (claim) {
      if (claim.method !== "POST" || claim.route !== "/api/holdings" || claim.payload_hash !== payloadHash) {
        throw { status: 409, message: "Idempotency key reused with a different payload" };
      }
      if (claim.holding_id != null) {
        const holding = db.prepare("SELECT id FROM holdings WHERE id = ?").get(claim.holding_id);
        if (holding) return { id: claim.holding_id, deduplicated: true };
        return { id: claim.holding_id, deduplicated: true, deleted: true };
      }
      throw { status: 409, message: "Idempotency key already in use" };
    }

    // Claim the key first; everything below commits atomically or rolls back
    // together (claim + mapping + holding + FIFO rebuild), so a retry is safe.
    db.prepare("INSERT INTO idempotency_keys (token_id, key, method, route, payload_hash, holding_id, created_at) VALUES (?, ?, 'POST', '/api/holdings', ?, NULL, ?)").run(tokenId, idemKey, payloadHash, now);

    // Same validation semantics as the session route
    const { date, name, asset_class, asset_type, broker, txn_type, currency, notes } = body;
    if (!isValidDate(date)) throw { status: 400, message: "Invalid date format (YYYY-MM-DD)." };
    if (!name || !asset_class) throw { status: 400, message: "Name and asset class are required." };

    const type = (txn_type || "buy").toLowerCase();
    let qty = normalized.quantity !== undefined ? normalized.quantity : 0;
    let amt = normalized.invested_amount !== undefined ? normalized.invested_amount : 0;
    if (type === "sell") {
      qty = -Math.abs(qty);
      amt = -Math.abs(amt);
    }

    // Ticker resolution (the Yahoo probe already ran before the transaction).
    // Re-read the mapping here: another request may have created it while the
    // probe was in flight, in which case it is reused, never overwritten.
    const assetName = name.trim();
    const probe = tickerPlan && tickerPlan.probe ? tickerPlan.probe : null;
    const mapped = db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get(assetName);
    let resolvedTicker = "";
    let mappingCreated = false;
    if (!inputTicker) {
      if (mapped) resolvedTicker = mapped.ticker;
    } else if (mapped) {
      if (String(mapped.ticker).toUpperCase() !== inputTicker.toUpperCase()) {
        throw { status: 409, message: "Ticker conflicts with the existing mapping; change it in the app UI" };
      }
      resolvedTicker = mapped.ticker;
    } else {
      if (!probe || probe.ticker.toUpperCase() !== inputTicker.toUpperCase()) {
        // Mapping vanished/changed between the preflight and the transaction;
        // the caller re-probes outside the transaction and retries.
        throw { needsTickerProbe: true };
      }
      const cleanTicker = inputTicker.toUpperCase();
      const insertInfo = db.prepare("INSERT OR IGNORE INTO ticker_map (asset_name, ticker) VALUES (?, ?)").run(assetName, cleanTicker);
      const storedMapping = db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get(assetName);
      if (!storedMapping) throw new Error("Ticker mapping insert failed");
      if (String(storedMapping.ticker).toUpperCase() !== cleanTicker) {
        throw { status: 409, message: "Ticker conflicts with the existing mapping; change it in the app UI" };
      }
      if (insertInfo.changes > 0) {
        mappingCreated = true;
        // Backfill only blank tickers for this asset; never overwrite a non-blank ticker.
        db.prepare("UPDATE holdings SET ticker = ? WHERE name = ? AND (ticker IS NULL OR ticker = '')").run(storedMapping.ticker, assetName);
      }
      resolvedTicker = storedMapping.ticker;
    }

    const defaultCur = getDefaultCurrency();
    const holdingCurrency = (currency || defaultCur || "INR").toUpperCase();
    const baseMissing = body.invested_base === undefined || body.invested_base === null || body.invested_base === "" || (typeof body.invested_base === "string" && !body.invested_base.trim());
    if (defaultCur && holdingCurrency && holdingCurrency !== defaultCur && baseMissing) {
      throw { status: 400, message: "invested_base is required for foreign-currency entries" };
    }
    let investedBase = null;
    if (defaultCur && holdingCurrency && holdingCurrency !== defaultCur && !baseMissing) {
      const baseNum = normalized.invested_base;
      investedBase = type === "sell" ? -Math.abs(baseNum) : baseNum;
    }

    const result = db.prepare(`
      INSERT INTO holdings (date, name, asset_class, asset_type, broker, txn_type, buy_price, quantity, invested_amount, currency, notes, ticker, invested_base)
      VALUES (@date, @name, @asset_class, @asset_type, @broker, @txn_type, @buy_price, @quantity, @invested_amount, @currency, @notes, @ticker, @invested_base)
    `).run({
      date,
      name: assetName,
      asset_class: asset_class.trim(),
      asset_type: (asset_type || "").trim(),
      broker: (broker || "").trim(),
      txn_type: type,
      buy_price: normalized.buy_price !== undefined ? normalized.buy_price : 0,
      quantity: qty,
      invested_amount: amt,
      currency: holdingCurrency,
      notes: (notes || "").trim(),
      ticker: resolvedTicker,
      invested_base: investedBase
    });

    rebuildAssetLots(assetName);
    db.prepare("UPDATE idempotency_keys SET holding_id = ? WHERE token_id = ? AND key = ?").run(result.lastInsertRowid, tokenId, idemKey);
    return {
      id: Number(result.lastInsertRowid),
      ticker: resolvedTicker,
      shortName: probe ? (probe.shortName || "") : "",
      currency: probe ? (probe.currency || "") : "",
      cacheQuote: probe ? probe.quoteData : null,
      mappingCreated,
      mappingCurrency: probe && probe.currency ? probe.currency : holdingCurrency
    };
  });

  const resolvePlan = () => resolveTickerForTokenCreate(String(body.name || "").trim(), body.ticker);

  const execute = async () => {
    let tickerPlan = null;
    // If a claim already exists, let the transaction answer the replay/409
    // first without calling Yahoo (an identical retry works even if Yahoo is down).
    const preClaim = db.prepare("SELECT method, route, payload_hash, holding_id FROM idempotency_keys WHERE token_id = ? AND key = ?").get(tokenId, idemKey);
    if (!preClaim) {
      // Preserve today's 400 ordering before touching Yahoo.
      if (!isValidDate(body.date)) throw { status: 400, message: "Invalid date format (YYYY-MM-DD)." };
      if (!body.name || !body.asset_class) throw { status: 400, message: "Name and asset class are required." };
      tickerPlan = await resolvePlan();
    }

    for (let probeRound = 0; probeRound < 3; probeRound++) {
      // Bounded busy handling: BEGIN IMMEDIATE can hit SQLITE_BUSY under
      // contention (e.g. a second connection touching the same DB file).
      for (let attempt = 0; ; attempt++) {
        try {
          const outcome = createTxn.immediate(tickerPlan);
          if (outcome.deduplicated) return res.json(outcome); // 200 replay
          if (outcome.cacheQuote) setCachedQuote(outcome.ticker, outcome.cacheQuote);
          if (outcome.mappingCreated) {
            console.log(`[ticker-map] created ${outcome.ticker} for ${outcome.shortName || outcome.ticker} (${outcome.mappingCurrency}) via token create`);
          }
          return res.status(201).json({
            id: outcome.id,
            ticker: outcome.ticker,
            shortName: outcome.shortName,
            currency: outcome.currency
          });
        } catch (e) {
          if (e && e.needsTickerProbe) break;
          if (e && e.status) return res.status(e.status).json({ error: e.message });
          if (e && /BUSY|LOCKED/i.test(e && e.message ? e.message : "") && attempt < 5) {
            sleepSyncMs(50);
            continue;
          }
          throw e;
        }
      }
      tickerPlan = await resolvePlan();
    }
    throw new Error("Ticker resolution did not converge");
  };

  try {
    await execute();
  } catch (e) {
    if (e && e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  }
}

// --- Token-authenticated partial holding edits (tokens only) ---
// Strict, partial, idempotent updates on ONE numeric-id row. Sessions keep
// the full-replacement semantics below in app.put. See README "API Tokens".
const TOKEN_EDITABLE_FIELDS = ["date", "name", "asset_class", "asset_type", "broker", "txn_type", "buy_price", "quantity", "invested_amount", "invested_base", "currency", "notes", "ticker"];
const TOKEN_EDIT_BODY_FIELDS = new Set([...TOKEN_EDITABLE_FIELDS, "idempotency_key", "expected"]);

function handleTokenHoldingUpdate(req, res) {
  const id = Number(req.params.id);
  const body = (req.body && typeof req.body === "object" && !Array.isArray(req.body)) ? req.body : {};

  const rawKey = req.get("Idempotency-Key") !== undefined ? req.get("Idempotency-Key") : body.idempotency_key;
  if (rawKey === undefined || rawKey === null) {
    return res.status(400).json({ error: "Idempotency-Key header is required for API edits" });
  }
  if (typeof rawKey !== "string" || !rawKey.trim() || rawKey.trim().length > 200) {
    return res.status(400).json({ error: "Invalid idempotency key" });
  }
  const idemKey = rawKey.trim();
  const route = req.path; // concrete path, e.g. /api/holdings/123

  // Strict body contract: unknown top-level fields fail loudly so a typo
  // like `note` never silently does nothing.
  for (const key of Object.keys(body)) {
    if (!TOKEN_EDIT_BODY_FIELDS.has(key)) {
      return res.status(400).json({ error: `Unknown field: ${key}` });
    }
  }

  // Optional stale-write precondition. Structural checks only here; the
  // comparison against the stored row happens inside the transaction, AFTER
  // the idempotency-claim lookup (a retry carries pre-edit expectations).
  let expected = body.expected;
  if (expected !== undefined) {
    if (!expected || typeof expected !== "object" || Array.isArray(expected)) {
      return res.status(400).json({ error: "Invalid expected precondition" });
    }
    for (const key of Object.keys(expected)) {
      if (!TOKEN_EDITABLE_FIELDS.includes(key)) {
        return res.status(400).json({ error: `Unknown field in expected: ${key}` });
      }
    }
    for (const field of TOKEN_NUMERIC_FIELDS) {
      if (expected[field] === undefined || expected[field] === null || expected[field] === "") continue;
      const n = typeof expected[field] === "number" ? expected[field] : Number(expected[field]);
      if (typeof expected[field] !== "number" && typeof expected[field] !== "string") {
        return res.status(400).json({ error: `Invalid numeric value in expected for field: ${field}` });
      }
      if (!Number.isFinite(n)) {
        return res.status(400).json({ error: `Invalid numeric value in expected for field: ${field}` });
      }
    }
    for (const key of Object.keys(expected)) {
      if (key === "txn_type") {
        if (typeof expected[key] !== "string") {
          return res.status(400).json({ error: "Invalid expected value for field: txn_type" });
        }
      } else if (!TOKEN_NUMERIC_FIELDS.includes(key)) {
        if (typeof expected[key] !== "string") {
          return res.status(400).json({ error: `Invalid expected value for field: ${key}` });
        }
      }
    }
  } else {
    expected = {};
  }

  // Numeric normalization is needed to fingerprint the payload; like the
  // create path, blank/numeric-garbage validation happens before the txn.
  const numCheck = validateTokenNumerics(body);
  if (numCheck.error) return res.status(400).json({ error: numCheck.error });
  const normalized = numCheck.normalized;
  const payloadHash = fingerprintTokenPayload(body, normalized);

  const tokenId = req.token.id;
  const now = new Date().toISOString();

  const editTxn = db.transaction(() => {
    // Claim lookup comes FIRST: before the `expected` comparison, before
    // merged-row validation, and before the holding existence check, so a
    // retry with stale-looking `expected` still replays from the claim.
    const claim = db.prepare("SELECT method, route, payload_hash, holding_id FROM idempotency_keys WHERE token_id = ? AND key = ?").get(tokenId, idemKey);
    if (claim) {
      if (claim.method !== "PUT" || claim.route !== route || claim.payload_hash !== payloadHash) {
        throw { status: 409, message: "Idempotency key reused with a different operation or payload" };
      }
      if (claim.holding_id != null) {
        const holding = db.prepare("SELECT id FROM holdings WHERE id = ?").get(claim.holding_id);
        if (holding) return { id: claim.holding_id, deduplicated: true };
        return { id: claim.holding_id, deduplicated: true, deleted: true };
      }
      throw { status: 409, message: "Idempotency key already in use" };
    }

    // Claim the key first; everything below commits atomically or rolls
    // back together (row update + FIFO rebuild), so a retry is always safe.
    db.prepare("INSERT INTO idempotency_keys (token_id, key, method, route, payload_hash, holding_id, created_at) VALUES (?, ?, 'PUT', ?, ?, ?, ?)").run(tokenId, idemKey, route, payloadHash, id, now);

    const stored = db.prepare("SELECT * FROM holdings WHERE id = ?").get(id);
    if (!stored) throw { status: 404, message: "Holding not found" };

    // Stale-write precondition: compare against the current stored row.
    for (const key of Object.keys(expected)) {
      const want = expected[key];
      if (TOKEN_NUMERIC_FIELDS.includes(key)) {
        const wantNum = typeof want === "number" ? want : Number(want);
        if (Number(stored[key]) !== wantNum) {
          throw { status: 409, message: "Holding changed since you read it; re-read and retry" };
        }
      } else if (key === "txn_type") {
        if (String(stored[key] || "buy").toLowerCase() !== String(want).toLowerCase()) {
          throw { status: 409, message: "Holding changed since you read it; re-read and retry" };
        }
      } else {
        if (String(stored[key] ?? "") !== want) {
          throw { status: 409, message: "Holding changed since you read it; re-read and retry" };
        }
      }
    }

    // Partial update: omitted fields keep their stored values. Stored
    // numerics already carry their persisted signs and are never re-negated.
    const type = body.txn_type !== undefined ? String(body.txn_type).toLowerCase() : (stored.txn_type || "buy");
    const typeChanged = body.txn_type !== undefined && type !== String(stored.txn_type || "buy").toLowerCase();
    const merged = {
      date: body.date !== undefined ? body.date : stored.date,
      name: (body.name !== undefined ? String(body.name) : (stored.name || "")).trim(),
      asset_class: (body.asset_class !== undefined ? String(body.asset_class) : (stored.asset_class || "")).trim(),
      asset_type: body.asset_type !== undefined ? String(body.asset_type).trim() : (stored.asset_type || ""),
      broker: body.broker !== undefined ? String(body.broker).trim() : (stored.broker || ""),
      txn_type: type,
      buy_price: normalized.buy_price !== undefined ? normalized.buy_price : (stored.buy_price ?? 0),
      notes: body.notes !== undefined ? String(body.notes).trim() : (stored.notes || ""),
      currency: body.currency !== undefined ? String(body.currency).toUpperCase() : (stored.currency || "INR"),
      ticker: body.ticker !== undefined ? String(body.ticker).trim() : (stored.ticker || ""),
    };
    // Sign convention: callers send positive magnitudes; the server signs
    // PROVIDED magnitude fields for the merged txn_type (sell = negative).
    // buy_price is never signed (session convention; FIFO uses abs()).
    // Omitted stored values pass through untouched with their stored signs.
    if (normalized.quantity !== undefined) {
      merged.quantity = type === "sell" ? -Math.abs(normalized.quantity) : normalized.quantity;
    } else {
      merged.quantity = stored.quantity ?? 0;
    }
    if (normalized.invested_amount !== undefined) {
      merged.invested_amount = type === "sell" ? -Math.abs(normalized.invested_amount) : normalized.invested_amount;
    } else {
      merged.invested_amount = stored.invested_amount ?? 0;
    }

    // Same validation semantics as the session route, on the merged row.
    if (!isValidDate(merged.date)) throw { status: 400, message: "Invalid date format (YYYY-MM-DD)." };
    if (!merged.name || !merged.asset_class) throw { status: 400, message: "Name and asset class are required." };

    // A txn_type change re-signs persisted magnitudes, so the new
    // magnitudes must be supplied in the same edit.
    if (typeChanged) {
      if (normalized.quantity === undefined || normalized.invested_amount === undefined) {
        throw { status: 400, message: "Changing txn_type requires quantity and invested_amount in the same edit" };
      }
    }

    const defaultCur = getDefaultCurrency();
    const investedBaseProvided = normalized.invested_base !== undefined;
    let investedBase;
    if (defaultCur && merged.currency && merged.currency !== defaultCur) {
      if (typeChanged && !investedBaseProvided) {
        throw { status: 400, message: "Changing txn_type on a foreign-currency entry requires invested_base in the same edit" };
      }
      const mergedBase = investedBaseProvided
        ? (type === "sell" ? -Math.abs(normalized.invested_base) : normalized.invested_base)
        : stored.invested_base;
      const baseMissing = mergedBase === undefined || mergedBase === null || mergedBase === "" || (typeof mergedBase === "number" && !Number.isFinite(mergedBase));
      if (baseMissing) throw { status: 400, message: "invested_base is required for foreign-currency entries" };
      investedBase = mergedBase;
    } else {
      investedBase = null;
    }

    // Ticker map is read-only for tokens: resolve blank tickers, never upsert.
    let resolvedTicker = merged.ticker;
    if (!resolvedTicker) {
      const mapped = db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get(merged.name);
      if (mapped) resolvedTicker = mapped.ticker;
    } else {
      const mapped = db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get(merged.name);
      if (!mapped) throw { status: 409, message: "Add the ticker mapping in the app UI first" };
      if (mapped.ticker !== resolvedTicker) throw { status: 409, message: "Ticker conflicts with the existing mapping; change it in the app UI" };
    }

    db.prepare(`
      UPDATE holdings SET
        date = @date, name = @name, asset_class = @asset_class, asset_type = @asset_type,
        broker = @broker, txn_type = @txn_type, buy_price = @buy_price, quantity = @quantity, invested_amount = @invested_amount,
        currency = @currency, notes = @notes, ticker = @ticker, invested_base = @invested_base
      WHERE id = @id
    `).run({
      id,
      date: merged.date,
      name: merged.name,
      asset_class: merged.asset_class,
      asset_type: merged.asset_type,
      broker: merged.broker,
      txn_type: type,
      buy_price: merged.buy_price,
      quantity: merged.quantity,
      invested_amount: merged.invested_amount,
      currency: merged.currency,
      notes: merged.notes,
      ticker: resolvedTicker,
      invested_base: investedBase
    });

    rebuildAssetLots(merged.name);
    if (stored.name !== merged.name) rebuildAssetLots(stored.name);
    return { id };
  });

  // Bounded busy handling, same pattern as the create path.
  for (let attempt = 0; ; attempt++) {
    try {
      const outcome = editTxn.immediate();
      return res.json(outcome); // 200: fresh edit, deduplicated replay, or deleted replay
    } catch (e) {
      if (e && e.status) return res.status(e.status).json({ error: e.message });
      if (e && /BUSY|LOCKED/i.test(e && e.message ? e.message : "") && attempt < 5) {
        sleepSyncMs(50);
        continue;
      }
      throw e;
    }
  }
}

app.post("/api/holdings", asyncHandler(async (req, res) => {
  if (req.token) return handleTokenHoldingCreate(req, res);
  const { date, name, asset_class, asset_type, broker, txn_type, buy_price, quantity, invested_amount, currency, notes, ticker, invested_base } = req.body;
  if (!isValidDate(date)) return res.status(400).json({ error: "Invalid date format (YYYY-MM-DD)." });
  if (!name || !asset_class) return res.status(400).json({ error: "Name and asset class are required." });

  const type = (txn_type || "buy").toLowerCase();
  let qty = Number(quantity) || 0;
  let amt = Number(invested_amount) || 0;
  if (type === "sell") {
    qty = -Math.abs(qty);
    amt = -Math.abs(amt);
  }

  let resolvedTicker = (ticker || "").trim();
  if (!resolvedTicker) {
    const mapped = db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get(name.trim());
    if (mapped) resolvedTicker = mapped.ticker;
  }

  const defaultCur = getDefaultCurrency();
  const holdingCurrency = (currency || defaultCur || "INR").toUpperCase();
  let investedBase = null;
  if (defaultCur && holdingCurrency && holdingCurrency !== defaultCur && invested_base != null && invested_base !== "") {
    investedBase = type === "sell" ? -Math.abs(Number(invested_base)) : Number(invested_base) || null;
  }

  const result = db.prepare(`
    INSERT INTO holdings (date, name, asset_class, asset_type, broker, txn_type, buy_price, quantity, invested_amount, currency, notes, ticker, invested_base)
    VALUES (@date, @name, @asset_class, @asset_type, @broker, @txn_type, @buy_price, @quantity, @invested_amount, @currency, @notes, @ticker, @invested_base)
  `).run({
    date,
    name: name.trim(),
    asset_class: asset_class.trim(),
    asset_type: (asset_type || "").trim(),
    broker: (broker || "").trim(),
    txn_type: type,
    buy_price: Number(buy_price) || 0,
    quantity: qty,
    invested_amount: amt,
    currency: holdingCurrency,
    notes: (notes || "").trim(),
    ticker: resolvedTicker,
    invested_base: investedBase
  });

  if (resolvedTicker) {
    db.prepare("INSERT OR REPLACE INTO ticker_map (asset_name, ticker) VALUES (?, ?)").run(name.trim(), resolvedTicker);
  }

  try { rebuildAssetLots(name.trim()); } catch(e) { console.error("rebuildAssetLots:", e.message); }
  res.json({ id: result.lastInsertRowid });
}));

app.put("/api/holdings/:id", (req, res) => {
  if (req.token) return handleTokenHoldingUpdate(req, res);
  const id = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM holdings WHERE id = ?").get(id);
  if (!existing) return res.status(404).json({ error: "Not found." });

  const { date, name, asset_class, asset_type, broker, txn_type, buy_price, quantity, invested_amount, currency, notes, ticker, invested_base } = req.body;
  if (!isValidDate(date)) return res.status(400).json({ error: "Invalid date format (YYYY-MM-DD)." });

  const type = (txn_type || existing.txn_type || "buy").toLowerCase();
  let qty = Number(quantity) || 0;
  let amt = Number(invested_amount) || 0;
  if (type === "sell") {
    qty = -Math.abs(qty);
    amt = -Math.abs(amt);
  }

  const defaultCur = getDefaultCurrency();
  const holdingCurrency = (currency || defaultCur || "INR").toUpperCase();
  let investedBase = null;
  if (defaultCur && holdingCurrency && holdingCurrency !== defaultCur && invested_base != null && invested_base !== "") {
    investedBase = type === "sell" ? -Math.abs(Number(invested_base)) : Number(invested_base) || null;
  }

  db.prepare(`
    UPDATE holdings SET
      date = @date, name = @name, asset_class = @asset_class, asset_type = @asset_type,
      broker = @broker, txn_type = @txn_type, buy_price = @buy_price, quantity = @quantity, invested_amount = @invested_amount,
      currency = @currency, notes = @notes, ticker = @ticker, invested_base = @invested_base
    WHERE id = @id
  `).run({
    id, date,
    name: name.trim(),
    asset_class: asset_class.trim(),
    asset_type: (asset_type || "").trim(),
    broker: (broker || "").trim(),
    txn_type: type,
    buy_price: Number(buy_price) || 0,
    quantity: qty,
    invested_amount: amt,
    currency: holdingCurrency,
    notes: (notes || "").trim(),
    ticker: (ticker || "").trim(),
    invested_base: investedBase
  });

  try {
    rebuildAssetLots(name.trim());
    if (existing.name !== name.trim()) rebuildAssetLots(existing.name);
  } catch(e) { console.error("rebuildAssetLots:", e.message); }
  res.json({ success: true });
});

app.delete("/api/holdings/:id", (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM holdings WHERE id = ?").get(id);
  if (!existing) return res.status(404).json({ error: "Not found." });
  db.prepare("DELETE FROM holdings WHERE id = ?").run(id);
  try { rebuildAssetLots(existing.name); } catch(e) { console.error("rebuildAssetLots:", e.message); }
  res.json({ success: true });
});

// --- Copy Transaction (duplicate with today's date) ---
app.post("/api/holdings/:id/copy", (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM holdings WHERE id = ?").get(id);
  if (!existing) return res.status(404).json({ error: "Not found." });

  // Prefer the browser's local date (the server runs in UTC); fall back to the server date.
  const clientDate = req.body && typeof req.body.date === "string" ? req.body.date : "";
  const today = isValidDate(clientDate) ? clientDate : new Date().toISOString().slice(0, 10); // YYYY-MM-DD

  const result = db.prepare(`
    INSERT INTO holdings (date, name, asset_class, asset_type, broker, txn_type, buy_price, quantity, invested_amount, currency, notes, ticker, invested_base)
    VALUES (@date, @name, @asset_class, @asset_type, @broker, @txn_type, @buy_price, @quantity, @invested_amount, @currency, @notes, @ticker, @invested_base)
  `).run({
    date: today,
    name: existing.name,
    asset_class: existing.asset_class,
    asset_type: existing.asset_type || "",
    broker: existing.broker || "",
    txn_type: existing.txn_type || "buy",
    buy_price: existing.buy_price || 0,
    quantity: existing.quantity || 0,
    invested_amount: existing.invested_amount || 0,
    currency: existing.currency || "INR",
    notes: existing.notes || "",
    ticker: existing.ticker || "",
    invested_base: existing.invested_base
  });

  try { rebuildAssetLots(existing.name); } catch(e) { console.error("rebuildAssetLots:", e.message); }
  res.json({ id: result.lastInsertRowid });
});

//--- Batch Operations ---
app.post("/api/holdings/batch-update", (req, res) => {
  const { ids, updates } = req.body;
  if (!ids || !Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: "No IDs provided." });
  if (!updates || typeof updates !== "object") return res.status(400).json({ error: "No updates provided." });

  const allowedFields = ["asset_class", "asset_type", "broker", "currency", "name", "ticker"];
  const setClauses = [];
  const values = [];

  for (const [key, value] of Object.entries(updates)) {
    if (allowedFields.includes(key) && value !== undefined && value !== null) {
      setClauses.push(`${key} = ?`);
      values.push(typeof value === "string" ? value.trim() : value);
    }
  }

  if (setClauses.length === 0) return res.status(400).json({ error: "No valid fields to update." });
  const safeIds = ids.map(Number).filter(n => Number.isFinite(n) && n > 0);
  if (safeIds.length === 0) return res.status(400).json({ error: "No valid IDs." });
  const placeholders = safeIds.map(() => "?").join(",");
  const sql = `UPDATE holdings SET ${setClauses.join(", ")} WHERE id IN (${placeholders})`;
  const stmt = db.prepare(sql);
  const result = stmt.run(...values, ...safeIds);
  try {
    const names = db.prepare(`SELECT DISTINCT name FROM holdings WHERE id IN (${safeIds.map(() => "?").join(",")})`).all(...safeIds).map(r=>r.name);
    // Also need to handle rename case via updates.name
    const affected = new Set(names);
    if (updates.name) affected.add(updates.name.trim());
    // If name wasn't in current holdings (rename old names), also rebuild old names from pre-update snapshot
    for (const n of affected) { try { rebuildAssetLots(n); } catch(e){} }
  } catch(e){}
  res.json({ success: true, updated: result.changes });
});

app.post("/api/holdings/batch-delete", (req, res) => {
  const { ids } = req.body;
  if (!ids || !Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: "No IDs provided." });
  const safeIds = ids.map(Number).filter(n => Number.isFinite(n) && n > 0);
  if (safeIds.length === 0) return res.status(400).json({ error: "No valid IDs." });
  const names = db.prepare(`SELECT DISTINCT name FROM holdings WHERE id IN (${safeIds.map(() => "?").join(",")})`).all(...safeIds).map(r=>r.name);
  const placeholders = safeIds.map(() => "?").join(",");
  const result = db.prepare(`DELETE FROM holdings WHERE id IN (${placeholders})`).run(...safeIds);
  for (const n of names) { try { rebuildAssetLots(n); } catch(e){} }
  res.json({ success: true, deleted: result.changes });
});

app.post("/api/holdings/rename-asset", (req, res) => {
  const { old_name, new_name } = req.body;
  if (!old_name || !old_name.trim()) return res.status(400).json({ error: "Old name is required." });
  if (!new_name || !new_name.trim()) return res.status(400).json({ error: "New name is required." });

  const oldName = old_name.trim();
  const newName = new_name.trim();
  if (oldName === newName) return res.status(400).json({ error: "Names are the same." });

  const count = db.prepare("SELECT COUNT(*) as c FROM holdings WHERE name = ?").get(oldName).c;
  if (count === 0) return res.status(404).json({ error: `No holdings found with name "${oldName}".` });

  db.transaction(() => {
    db.prepare("UPDATE holdings SET name = ? WHERE name = ?").run(newName, oldName);
    const tickerRow = db.prepare("SELECT ticker FROM ticker_map WHERE asset_name = ?").get(oldName);
    if (tickerRow) {
      db.prepare("DELETE FROM ticker_map WHERE asset_name = ?").run(oldName);
      db.prepare("INSERT OR REPLACE INTO ticker_map (asset_name, ticker) VALUES (?,?)").run(newName, tickerRow.ticker);
    }
  })();

  try { rebuildAssetLots(oldName); } catch(e){}
  try { rebuildAssetLots(newName); } catch(e){}
  res.json({ success: true, renamed: count, old_name: oldName, new_name: newName });
});

//--- Price updates & refresh ---
app.post("/api/refresh-prices", asyncHandler(async (req, res) => {
  // TTL check — skip if refreshed within last 5 minutes (unless force=true)
  const force = req.body && req.body.force;
  if (!force && (Date.now() - lastPriceRefreshTime < PRICE_REFRESH_TTL_MS)) {
    return res.json({ updated: 0, failed: 0, details: [], skipped: true, message: "Prices were refreshed recently. Use force:true to override." });
  }

  ratesSessionCache = {};
  const holdings = db.prepare("SELECT DISTINCT name, ticker FROM holdings WHERE ticker != '' AND ticker IS NOT NULL").all();
  const results = { updated: 0, failed: 0, details: [] };

  // Fetch prices in parallel batches of 5, also caches day change data
  const batchSize = 5;
  for (let i = 0; i < holdings.length; i += batchSize) {
    const batch = holdings.slice(i, i + batchSize);
    const quoteResults = await Promise.allSettled(batch.map(h => fetchQuoteData(h.ticker)));
    for (let j = 0; j < batch.length; j++) {
      const h = batch[j];
      const result = quoteResults[j];
      const quoteData = result.status === "fulfilled" ? result.value : null;
      const price = quoteData ? quoteData.price : null;
      if (price != null) {
        setCachedQuote(h.ticker, quoteData);
        db.prepare("UPDATE holdings SET current_price = ? WHERE name = ? AND ticker = ?").run(price, h.name, h.ticker);
        results.updated++;
        results.details.push({ name: h.name, ticker: h.ticker, price });
      } else {
        results.failed++;
        results.details.push({ name: h.name, ticker: h.ticker, price: null, error: "Failed" });
      }
    }
  }

  const defaultCur = getDefaultCurrency();
  const foreign = getForeignCurrencies();
  const rates = {};
  for (const cur of foreign) {
    rates[cur] = await fetchExchangeRate(cur, defaultCur);
  }
  results.rates = rates;
  lastPriceRefreshTime = Date.now();
  res.json(results);
}));

app.get("/api/price/:ticker", asyncHandler(async (req, res) => {
  const price = await fetchPrice(req.params.ticker);
  if (price != null) {
    res.json({ ticker: req.params.ticker, price });
  } else {
    res.status(404).json({ error: "Could not fetch price." });
  }
}));

app.get("/api/exchange-rate", asyncHandler(async (req, res) => {
  const defaultCur = getDefaultCurrency();
  const rateDisplay = db.prepare("SELECT value FROM settings WHERE key = 'rate_display'").get();
  const displayCur = (rateDisplay && rateDisplay.value) || "";
  const rates = {};

  if (displayCur && displayCur !== defaultCur) {
    rates[displayCur] = await fetchExchangeRate(displayCur, defaultCur);
  }
  const foreign = getForeignCurrencies();
  for (const cur of foreign) {
    if (!rates[cur]) {
      rates[cur] = await fetchExchangeRate(cur, defaultCur);
    }
  }
  res.json({ default_currency: defaultCur, rates, display_rate: displayCur });
}));

//--- Settings Currency endpoints ---
app.get("/api/settings/currency", (req, res) => {
  const defaultCur = getDefaultCurrency();
  const rateDisplay = db.prepare("SELECT value FROM settings WHERE key = 'rate_display'").get();
  const dateFormat = db.prepare("SELECT value FROM settings WHERE key = 'date_format'").get();
  const prevCurrency = db.prepare("SELECT value FROM settings WHERE key = 'previous_default_currency'").get();
  const prevRateDisplay = db.prepare("SELECT value FROM settings WHERE key = 'previous_rate_display'").get();
  const currencies = db.prepare("SELECT DISTINCT currency FROM holdings WHERE currency != '' AND currency IS NOT NULL").all().map(r => r.currency);
  const investedBaseCount = db.prepare("SELECT COUNT(*) as c FROM holdings WHERE invested_base IS NOT NULL").get().c;

  res.json({
    default_currency: defaultCur,
    rate_display: (rateDisplay && rateDisplay.value) || "",
    date_format: (dateFormat && dateFormat.value) || "MM/DD/YYYY",
    previous_default_currency: (prevCurrency && prevCurrency.value) || "",
    previous_rate_display: (prevRateDisplay && prevRateDisplay.value) || "",
    holding_currencies: currencies,
    invested_base_count: investedBaseCount
  });
});

app.put("/api/settings/currency", (req, res) => {
  const { currency, rate_display, date_format, save_previous } = req.body;
  if (save_previous) {
    const currentCur = getDefaultCurrency();
    const currentRate = db.prepare("SELECT value FROM settings WHERE key = 'rate_display'").get();
    if (currentCur) {
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('previous_default_currency', ?);").run(currentCur);
    }
    if (currentRate && currentRate.value) {
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('previous_rate_display', ?);").run(currentRate.value);
    }
  }

  if (currency !== undefined) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('default_currency', ?);").run(currency ? currency.toUpperCase() : "");
  }
  if (rate_display !== undefined) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('rate_display', ?);").run(rate_display ? rate_display.toUpperCase() : "");
  }
  if (date_format !== undefined) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('date_format', ?);").run(date_format);
  }

  const cur = getDefaultCurrency();
  const rd = db.prepare("SELECT value FROM settings WHERE key = 'rate_display'").get();
  const df = db.prepare("SELECT value FROM settings WHERE key = 'date_format'").get();
  res.json({ success: true, default_currency: cur, rate_display: (rd && rd.value) || "", date_format: (df && df.value) || "MM/DD/YYYY" });
});

app.post("/api/settings/currency/restore", (req, res) => {
  const prevCurrency = db.prepare("SELECT value FROM settings WHERE key = 'previous_default_currency'").get();
  const prevRateDisplay = db.prepare("SELECT value FROM settings WHERE key = 'previous_rate_display'").get();
  if (!prevCurrency || !prevCurrency.value) {
    return res.status(400).json({ error: "No previous currency configuration to restore." });
  }
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('default_currency', ?);").run(prevCurrency.value);
  if (prevRateDisplay && prevRateDisplay.value) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('rate_display', ?);").run(prevRateDisplay.value);
  }
  db.prepare("DELETE FROM settings WHERE key = 'previous_default_currency'").run();
  db.prepare("DELETE FROM settings WHERE key = 'previous_rate_display'").run();
  res.json({ success: true, default_currency: prevCurrency.value, rate_display: (prevRateDisplay && prevRateDisplay.value) || "" });
});

//--- Analytics & Summary APIs ---
app.get("/api/summary", asyncHandler(async (req, res) => {
  const rows = db.prepare("SELECT * FROM holdings").all();
  const defaultCur = getDefaultCurrency();
  const rateData = await getAllRates();
  const summary = {
  by_class: {},
  by_type: {},
  total: { invested: 0, current_value: 0, gain_loss: 0, units: 0, realized_gain: 0, unrealized_gain: 0 },
  default_currency: defaultCur,
  rates: rateData.rates
};

const classesArr = db.prepare(
  "SELECT name FROM asset_classes ORDER BY sort_order, id"
).all();

classesArr.forEach(({ name }) => {
  summary.by_class[name] = {
    invested: 0,
    current_value: 0,
    gain_loss: 0,
    count: 0,
    units: 0
  };
});

  const rateDisplay = db.prepare("SELECT value FROM settings WHERE key = 'rate_display'").get();
  const displayCur = (rateDisplay && rateDisplay.value) || "";
  let displayRate = null;
  if (displayCur && displayCur !== defaultCur) {
    displayRate = rateData.rates[displayCur] || await fetchExchangeRate(displayCur, defaultCur);
  }
  summary.display_rate = displayRate;
  summary.display_rate_currency = displayCur;

  // Compute open positions via FIFO (remaining cost) and realized gain from lots
  const assetGroups = {};
  for (const h of rows) {
    const key = h.name;
    if (!assetGroups[key]) assetGroups[key] = [];
    assetGroups[key].push(h);
  }
  let totalRealized = 0;
  try {
    const row = db.prepare("SELECT COALESCE(SUM(gain),0) as g FROM realized_lots").get();
    totalRealized = row ? row.g : 0;
  } catch(e) {}
  // For FX, build map from rateData
  const fxFor = (cur) => cur === defaultCur ? 1 : (rateData.rates[cur] || 1);
  let totalUnrealized = 0;
  let totalOpenInvested = 0;
  let totalOpenValue = 0;
  let totalUnits = 0;
  for (const [assetName, assetRows] of Object.entries(assetGroups)) {
    assetRows.sort((a,b) => a.date.localeCompare(b.date) || a.id - b.id);
    const buyQueue = [];
    for (const r of assetRows) {
      if ((r.txn_type||'buy')==='buy' && (r.quantity||0)>0) {
        const fx = fxFor(r.currency);
        const totCost = r.invested_base != null ? r.invested_base : (r.invested_amount||0)*fx;
        const qty = r.quantity;
        const cpu = qty!==0 ? totCost/qty : 0;
        buyQueue.push({ remaining: qty, costPerUnit: cpu, asset_class: r.asset_class, asset_type: r.asset_type, currency: r.currency });
      }
    }
    const sells = assetRows.filter(r => (r.txn_type||'buy')==='sell');
    for (const s of sells) {
      let rem = Math.abs(s.quantity||0);
      while (rem > EPSILON_QTY && buyQueue.length>0) {
        const b = buyQueue[0];
        const take = Math.min(b.remaining, rem);
        b.remaining -= take;
        rem -= take;
        if (b.remaining <= EPSILON_QTY) buyQueue.shift();
      }
    }
    const remainingCost = buyQueue.reduce((sum,b)=> sum + b.remaining * b.costPerUnit, 0);
    const netQty = assetRows.reduce((s,r)=> s + (r.quantity||0), 0);
    if (Math.abs(netQty) < EPSILON_QTY) continue; // closed, not in open summary
    // Find current price for asset (prefer cached quote, fallback to row current_price)
    let price = null; let buyPriceFallback = null;
    let ticker = "";
    let cls = "Other";
    let typ = "Other";
    let cur = "INR";
    for (const r of assetRows) {
      if (r.ticker) ticker = r.ticker;
      if (r.asset_class) cls = r.asset_class;
      if (r.asset_type) typ = r.asset_type;
      if (r.currency) cur = r.currency;
      if (r.current_price) price = r.current_price;
      if (r.buy_price) buyPriceFallback = r.buy_price;
    }
    const cached = ticker ? getCachedQuote(ticker) : null;
    if (cached && cached.price) price = cached.price;
    if (price == null) price = buyPriceFallback;
    const fx = fxFor(cur);
    const curval = price ? netQty * price * fx : 0;
    const invested = remainingCost; // already in base
    const unrealized = curval - invested;
    if (!summary.by_class[cls]) summary.by_class[cls] = { invested:0, current_value:0, gain_loss:0, count:0, units:0 };
    if (!summary.by_type[typ]) summary.by_type[typ] = { invested:0, current_value:0, count:0 };
    summary.by_class[cls].invested += invested;
    summary.by_class[cls].current_value += curval;
    summary.by_class[cls].gain_loss += unrealized;
    summary.by_class[cls].count++;
    summary.by_class[cls].units += netQty;
    summary.by_type[typ].invested += invested;
    summary.by_type[typ].current_value += curval;
    summary.by_type[typ].count++;
    totalOpenInvested += invested;
    totalOpenValue += curval;
    totalUnits += netQty;
    totalUnrealized += unrealized;
  }
  summary.total.invested = totalOpenInvested;
  summary.total.current_value = totalOpenValue;
  summary.total.units = totalUnits;
  summary.total.unrealized_gain = totalUnrealized;
  summary.total.realized_gain = totalRealized;
  summary.total.gain_loss = totalUnrealized + totalRealized;

  // Calculate best performer (highest day change %) from cached quote data
  const assetDayChange = {};
  for (const h of rows) {
    if (h.txn_type === "sell" || !h.ticker) continue;
    const cached = getCachedQuote(h.ticker);
    if (!cached || cached.day_change_pct == null) continue;
    const key = h.name;
    if (!assetDayChange[key]) assetDayChange[key] = { name: key, day_change_pct: cached.day_change_pct };
  }
  let topGainer = null;
  let topGainPct = -Infinity;
  for (const a of Object.values(assetDayChange)) {
    if (a.day_change_pct > topGainPct) {
      topGainPct = a.day_change_pct;
      topGainer = { name: a.name, pct: a.day_change_pct };
    }
  }
  summary.top_gainer = topGainer;

  // Worst performer of the day (only when actually down — a "loser" that is up is misleading)
  let topLoser = null;
  let topLossPct = Infinity;
  for (const a of Object.values(assetDayChange)) {
    if (a.day_change_pct < topLossPct) {
      topLossPct = a.day_change_pct;
      topLoser = { name: a.name, pct: a.day_change_pct };
    }
  }
  summary.top_loser = topLoser && topLoser.pct < 0 ? topLoser : null;

  // Calculate total day change from cached quote data
  let totalDayChange = 0;
  const seenTickers = new Set();
  for (const h of rows) {
    if (!h.ticker || h.txn_type === "sell") continue;
    const cached = getCachedQuote(h.ticker);
    if (cached && cached.day_change != null) {
      const fx = h.currency === defaultCur ? 1 : (rateData.rates[h.currency] || 1);
      totalDayChange += cached.day_change * h.quantity * fx;
    }
  }
  summary.total.day_change = totalDayChange;
  summary.total.day_change_pct = summary.total.current_value > 0
    ? (totalDayChange / (summary.total.current_value - totalDayChange)) * 100
    : 0;

  res.json(summary);
}));

app.get("/api/allocation", asyncHandler(async (req, res) => {
  const rows = db.prepare("SELECT * FROM holdings").all();
  const defaultCur = getDefaultCurrency();
  const rateData = await getAllRates();
  const map = {};
  const groups = {};
  for (const h of rows) { if (!groups[h.name]) groups[h.name]=[]; groups[h.name].push(h); }
  for (const [name, assetRows] of Object.entries(groups)) {
    const netQty = assetRows.reduce((s,r)=> s + (r.quantity||0), 0);
    if (Math.abs(netQty) < EPSILON_QTY) continue;
    const rep = assetRows[0];
    let price = null; let ticker = ""; let buyFallback = null;
    for (const r of assetRows) { if (r.current_price) price = r.current_price; if (r.buy_price) buyFallback = r.buy_price; if (r.ticker) ticker = r.ticker; }
    const cached = ticker ? getCachedQuote(ticker) : null;
    if (cached && cached.price) price = cached.price;
    if (price == null) price = buyFallback;
    const fx = rep.currency === defaultCur ? 1 : (rateData.rates[rep.currency] || 1);
    const curval = price ? netQty * price * fx : 0;
    if (!map[name]) map[name] = { name, asset_class: rep.asset_class, value: 0 };
    map[name].value = curval;
  }
  res.json(Object.values(map).sort((a, b) => b.value - a.value));
}));

app.get("/api/breakdown", asyncHandler(async (req, res) => {
  const rows = db.prepare("SELECT * FROM holdings").all();
  const defaultCur = getDefaultCurrency();
  const rateData = await getAllRates();
  const classes = {};
  const fxFor = (cur) => cur === defaultCur ? 1 : (rateData.rates[cur] || 1);
  const groups = {};
  for (const h of rows) { if (!groups[h.name]) groups[h.name]=[]; groups[h.name].push(h); }
  for (const [assetName, assetRows] of Object.entries(groups)) {
    assetRows.sort((a,b)=> a.date.localeCompare(b.date) || a.id - b.id);
    const netQty = assetRows.reduce((s,r)=> s + (r.quantity||0), 0);
    if (Math.abs(netQty) < EPSILON_QTY) continue; // closed -> not in breakdown
    // FIFO remaining cost
    const buyQueue = [];
    for (const r of assetRows) {
      if ((r.txn_type||'buy')==='buy' && (r.quantity||0)>0) {
        const fx = fxFor(r.currency);
        const totCost = r.invested_base != null ? r.invested_base : (r.invested_amount||0)*fx;
        const qty = r.quantity;
        const cpu = qty!==0 ? totCost/qty : 0;
        buyQueue.push({ remaining: qty, costPerUnit: cpu });
      }
    }
    const sells = assetRows.filter(r => (r.txn_type||'buy')==='sell');
    for (const s of sells) {
      let rem = Math.abs(s.quantity||0);
      while (rem > EPSILON_QTY && buyQueue.length>0) {
        const b = buyQueue[0];
        const take = Math.min(b.remaining, rem);
        b.remaining -= take; rem -= take;
        if (b.remaining <= EPSILON_QTY) buyQueue.shift();
      }
    }
    const remainingCost = buyQueue.reduce((sum,b)=> sum + b.remaining * b.costPerUnit, 0);
    // Price / class from latest row with ticker/price
    let price = null; let buyFallback = null; let ticker = ""; let cls = "Other"; let assetType=""; let currency="INR";
    for (const r of assetRows) {
      if (r.ticker) ticker = r.ticker;
      if (r.asset_class) cls = r.asset_class;
      if (r.asset_type) assetType = r.asset_type;
      if (r.currency) currency = r.currency;
      if (r.current_price) price = r.current_price;
      if (r.buy_price) buyFallback = r.buy_price;
    }
    const cached = ticker ? getCachedQuote(ticker) : null;
    if (cached && cached.price) price = cached.price;
    if (price == null) price = buyFallback;
    const fx = fxFor(currency);
    const curval = price ? netQty * price * fx : 0;
    const invested = remainingCost;
    if (!classes[cls]) classes[cls] = { asset_class: cls, invested: 0, current_value: 0, units: 0, count: 0, assets: {} };
    classes[cls].invested += invested;
    classes[cls].current_value += curval;
    classes[cls].units += netQty;
    classes[cls].count++;
    const assetKey = assetName;
    if (!classes[cls].assets[assetKey]) {
      classes[cls].assets[assetKey] = { name: assetKey, asset_type: assetType, invested: 0, current_value: 0, units: 0, count: assetRows.length, current_price: null, currency, ticker: ticker || "", transactions: [] };
    }
    classes[cls].assets[assetKey].invested = invested;
    classes[cls].assets[assetKey].current_value = curval;
    classes[cls].assets[assetKey].units = netQty;
    // Build transactions for XIRR (buys negative, sells positive)
    for (const r of assetRows) {
      const fx2 = fxFor(r.currency);
      const amtBase = r.invested_base != null ? r.invested_base : (r.invested_amount||0)*fx2;
      classes[cls].assets[assetKey].transactions.push({ date: r.date, amount: -amtBase });
    }
    if (price) classes[cls].assets[assetKey].current_price = price * fx;
    if (ticker) classes[cls].assets[assetKey].ticker = ticker;
  }

  // Attach day_change_pct from cached quote data (no extra API calls)
  const result = Object.values(classes).map(c => ({
    ...c,
    gain_loss: c.current_value - c.invested,
    assets: Object.values(c.assets).sort((a, b) => b.invested - a.invested).map(a => {
      let day_change_pct = null;
      if (a.ticker) {
        const cached = getCachedQuote(a.ticker);
        if (cached && cached.day_change_pct != null) {
          day_change_pct = cached.day_change_pct;
        }
      }
      return {
        ...a,
        gain_loss: a.current_value - a.invested,
        day_change_pct
      };
    })
  })).sort((a, b) => b.current_value - a.current_value);

  res.json({ classes: result, default_currency: defaultCur });
}));

// Closed positions (realized) — open vs closed split
app.get("/api/closed-positions", (req, res) => {
  const rows = db.prepare("SELECT * FROM closed_positions ORDER BY close_date DESC, id DESC").all();
  const lots = db.prepare("SELECT * FROM realized_lots ORDER BY sell_date DESC, id DESC").all();
  res.json({ closed: rows, lots });
});

app.get("/api/capital-gains", (req, res) => {
  const fy = req.query.fy; // e.g. 2026-27
  const asset = req.query.asset;
  const search = (req.query.search || req.query.name || "").toLowerCase();
  const year = req.query.year;
  const month = req.query.month;
  let lots = db.prepare("SELECT * FROM realized_lots ORDER BY sell_date DESC, id DESC").all();
  if (asset) lots = lots.filter(l => l.asset_name === asset);
  if (search) lots = lots.filter(l => l.asset_name.toLowerCase().includes(search));
  if (year && /^\d{4}$/.test(year)) lots = lots.filter(l => l.sell_date && l.sell_date.substring(0,4) === year);
  if (month && /^\d{2}$/.test(month)) lots = lots.filter(l => l.sell_date && l.sell_date.substring(5,7) === month);
  // FY filter: FY 2026-27 = 2026-04-01 to 2027-03-31 (kept for backward compat)
  if (fy && /^\d{4}-\d{2}$/.test(fy)) {
    const startYear = parseInt(fy.slice(0,4),10);
    const fyStart = `${startYear}-04-01`;
    const fyEnd = `${startYear+1}-03-31`;
    lots = lots.filter(l => l.sell_date >= fyStart && l.sell_date <= fyEnd);
  }
  const summary = { total_gain: 0, ltcg: 0, stcg: 0, count: lots.length };
  for (const l of lots) {
    summary.total_gain += l.gain || 0;
    if (l.gain_type === 'LTCG') summary.ltcg += l.gain || 0;
    else summary.stcg += l.gain || 0;
  }
  res.json({ lots, summary, fy: fy || null });
});

app.get("/api/monthly-investments", asyncHandler(async (req, res) => {
  const monthsParam = req.query.months;
  const months = monthsParam !== undefined ? Number(monthsParam) : 12;
  const defaultCur = getDefaultCurrency();
  const rateData = await getAllRates();
  const rows = db.prepare("SELECT date, invested_amount, invested_base, currency, current_price, quantity, txn_type, asset_class FROM holdings ORDER BY date").all();
  const classesArr = db.prepare("SELECT name FROM asset_classes ORDER BY sort_order, id").all().map(r => r.name);
  const monthMap = {};

  for (const h of rows) {
    if ((h.txn_type || 'buy') === 'sell') continue;
    const month = h.date.substring(0, 7);
    if (!monthMap[month]) {
      monthMap[month] = { total: 0, by_class: {} };
      classesArr.forEach(c => { monthMap[month].by_class[c] = 0; });
    }
    const fx = h.currency === defaultCur ? 1 : (rateData.rates[h.currency] || 1);
    const amt = (h.invested_base != null) ? h.invested_base : (h.invested_amount || 0) * fx;
    monthMap[month].total += amt;
    const cls = h.asset_class || "Other";
    monthMap[month].by_class[cls] = (monthMap[month].by_class[cls] || 0) + amt;
  }

  const allMonths = Object.keys(monthMap).sort();
  if (allMonths.length === 0) return res.json({ months: [], classes: classesArr, default_currency: defaultCur });

  const now = new Date();
  const currentMonth = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0");
  const firstMonth = allMonths[0];
  const sortedRows = [...rows].sort((a,b) => a.date.localeCompare(b.date) || a.id - b.id);
  const fxFor = (cur) => cur === defaultCur ? 1 : (rateData.rates[cur] || 1);
  const result = [];
  let cursor = new Date(firstMonth + "-01");
  const end = new Date(currentMonth + "-01");

  while (cursor <= end) {
    const key = cursor.getFullYear() + "-" + String(cursor.getMonth() + 1).padStart(2, "0");
    const entry = monthMap[key];
    const invested = entry ? entry.total : 0;
    // FIFO cumulative open invested up to this month (matches /api/summary cards)
    const monthEnd = key + "-31";
    const buyQueue = [];
    for (const h of sortedRows) {
      if (h.date > monthEnd) break;
      if ((h.txn_type || "buy") === "buy" && (h.quantity || 0) > 0) {
        const fx = fxFor(h.currency);
        const totCost = h.invested_base != null ? h.invested_base : (h.invested_amount || 0) * fx;
        const qty = h.quantity;
        const cpu = qty !== 0 ? totCost / qty : 0;
        buyQueue.push({ remaining: qty, costPerUnit: cpu });
      } else if ((h.txn_type || "buy") === "sell") {
        let rem = Math.abs(h.quantity || 0);
        while (rem > EPSILON_QTY && buyQueue.length > 0) {
          const b = buyQueue[0];
          const take = Math.min(b.remaining, rem);
          b.remaining -= take;
          rem -= take;
          if (b.remaining <= EPSILON_QTY) buyQueue.shift();
        }
      }
    }
    const cumInvested = buyQueue.reduce((s, b) => s + b.remaining * b.costPerUnit, 0);
    const byClass = {};
    classesArr.forEach(c => { byClass[c] = entry ? (entry.by_class[c] || 0) : 0; });

    result.push({ month: key, invested, cumulative_invested: cumInvested, by_class: byClass });
    cursor.setMonth(cursor.getMonth() + 1);
  }

  // totalCurrentValue: open positions only (net qty * price), not sum of row quantities including sells
  const groupsCur = {};
  for (const h of rows) { if (!groupsCur[h.name]) groupsCur[h.name]=[]; groupsCur[h.name].push(h); }
  let totalCurrentValue = 0;
  for (const [nm, gr] of Object.entries(groupsCur)) {
    const netQty = gr.reduce((s,r)=> s + (r.quantity||0), 0);
    if (Math.abs(netQty) < EPSILON_QTY) continue;
    const rep = gr.find(r=> r.current_price) || gr.find(r=> r.buy_price) || gr[0];
    const fx = rep.currency === defaultCur ? 1 : (rateData.rates[rep.currency] || 1);
    let price = rep.current_price || rep.buy_price || 0;
    const tickerRow = gr.find(r=> r.ticker);
    const cached = tickerRow && tickerRow.ticker ? getCachedQuote(tickerRow.ticker) : null;
    const effPrice = (cached && cached.price) ? cached.price : price;
    totalCurrentValue += effPrice ? effPrice * netQty * fx : 0;
  }

  const sliced = months === 0 ? result : result.slice(-months);
  res.json({ months: sliced, classes: classesArr, total_current_value: totalCurrentValue, default_currency: defaultCur });
}));

//--- Vintage / Cohort Return Analysis ---
app.get("/api/vintage-returns", asyncHandler(async (req, res) => {
  const rows = db.prepare("SELECT date, invested_amount, invested_base, currency, current_price, quantity, txn_type, asset_class, name FROM holdings ORDER BY date").all();
  const defaultCur = getDefaultCurrency();
  const rateData = await getAllRates();

  // Exclude fully-closed assets (netQty ~0) — matches summary/breakdown open-only (SBI ELSS would otherwise inflate winter)
  const EPSILON_QTY = 1e-6;
  const closedSet = new Set();
  {
    const groups = {};
    for (const r of rows) {
      if (!groups[r.name]) groups[r.name] = [];
      groups[r.name].push(r);
    }
    for (const [nm, gr] of Object.entries(groups)) {
      const netQty = gr.reduce((s, x) => s + (x.quantity || 0), 0);
      if (Math.abs(netQty) < EPSILON_QTY) closedSet.add(nm);
    }
  }

  // Group by purchase month: for each month, sum invested and current value (total + per category)
  const monthMap = {};
  const categoriesSet = new Set();

  for (const h of rows) {
    if (h.txn_type === "sell") continue;
    if (closedSet.has(h.name)) continue;
    const month = h.date.substring(0, 7);
    const cls = h.asset_class || "Other";
    categoriesSet.add(cls);

    if (!monthMap[month]) monthMap[month] = { invested: 0, current_value: 0, by_class: {} };
    if (!monthMap[month].by_class[cls]) monthMap[month].by_class[cls] = { invested: 0, current_value: 0 };

    const fx = h.currency === defaultCur ? 1 : (rateData.rates[h.currency] || 1);
    const invested = (h.invested_base != null) ? h.invested_base : (h.invested_amount || 0) * fx;
    const curval = h.current_price ? (h.current_price * h.quantity * fx) : invested;

    monthMap[month].invested += invested;
    monthMap[month].current_value += curval;
    monthMap[month].by_class[cls].invested += invested;
    monthMap[month].by_class[cls].current_value += curval;
  }

  const months = Object.keys(monthMap).sort();
  const result = months.map(month => {
    const d = monthMap[month];
    const pnl_pct = d.invested > 0 ? ((d.current_value - d.invested) / d.invested) * 100 : 0;
    const by_class = {};
    for (const cls of categoriesSet) {
      const cd = d.by_class[cls];
      if (cd && cd.invested > 0) {
        by_class[cls] = { invested: cd.invested, current_value: cd.current_value, pnl_pct: ((cd.current_value - cd.invested) / cd.invested) * 100 };
      }
    }
    return { month, invested: d.invested, current_value: d.current_value, pnl_pct: Math.round(pnl_pct * 100) / 100, by_class };
  });

  res.json({ months: result, categories: Array.from(categoriesSet).sort(), default_currency: defaultCur });
}));

// --- WATCHLIST APIS ---
app.get("/api/watchlist", asyncHandler(async (req, res) => {
  const portfolioTickers = db.prepare("SELECT asset_name, ticker FROM ticker_map ORDER BY asset_name").all();
  const manualItems = db.prepare("SELECT * FROM watchlist WHERE is_portfolio = 0 ORDER BY created_at DESC").all();
  const items = [];
  const seenTickers = new Set();

  for (const pt of portfolioTickers) {
    seenTickers.add(pt.ticker.toUpperCase());
    const holding = db.prepare("SELECT currency FROM holdings WHERE ticker = ? LIMIT 1").get(pt.ticker);
    items.push({ id: null, ticker: pt.ticker, name: pt.asset_name, currency: holding ? holding.currency : "", is_portfolio: true, current_price: null, day_change: null, day_change_pct: null });
  }

  for (const mi of manualItems) {
    if (!seenTickers.has(mi.ticker.toUpperCase())) {
      items.push({ id: mi.id, ticker: mi.ticker, name: mi.name, currency: mi.currency || "", is_portfolio: false, current_price: null, day_change: null, day_change_pct: null });
      seenTickers.add(mi.ticker.toUpperCase());
    }
  }

  let orderedItems = items;
  const orderRow = db.prepare("SELECT value FROM settings WHERE key = 'watchlist_order'").get();
  if (orderRow && orderRow.value) {
    try {
      const savedOrder = JSON.parse(orderRow.value);
      const itemMap = {};
      for (const item of items) { itemMap[item.ticker.toUpperCase()] = item; }
      const sorted = [];
      for (const ticker of savedOrder) {
        const key = ticker.toUpperCase();
        if (itemMap[key]) { sorted.push(itemMap[key]); delete itemMap[key]; }
      }
      for (const remaining of Object.values(itemMap)) { sorted.push(remaining); }
      orderedItems = sorted;
    } catch(e) {}
  }

  // Fetch prices — use cache where available, only call Yahoo for stale/missing (fix #1.2)
  const batchSize = 5;
  for (let i = 0; i < orderedItems.length; i += batchSize) {
    const batch = orderedItems.slice(i, i + batchSize);
    const quoteResults = await Promise.allSettled(batch.map(item => {
      const cached = getCachedQuote(item.ticker);
      if (cached != null) return Promise.resolve(cached);
      return fetchQuoteData(item.ticker).then(data => {
        if (data != null) setCachedQuote(item.ticker, data);
        return data;
      });
    }));
    for (let j = 0; j < batch.length; j++) {
      const result = quoteResults[j];
      if (result.status === "fulfilled" && result.value != null) {
        batch[j].current_price = result.value.price;
        batch[j].day_change = result.value.day_change;
        batch[j].day_change_pct = result.value.day_change_pct;
      }
    }
  }
  res.json(orderedItems);
}));

app.post("/api/watchlist", asyncHandler(async (req, res) => {
  const { ticker, name } = req.body;
  if (!ticker || !ticker.trim()) return res.status(400).json({ error: "Ticker is required." });
  const cleanTicker = ticker.trim().toUpperCase();
  const displayName = (name || "").trim();

  const inPortfolio = db.prepare("SELECT ticker FROM ticker_map WHERE UPPER(ticker) = ?").get(cleanTicker);
  if (inPortfolio) return res.status(400).json({ error: "This ticker is already in your portfolio. It appears automatically in the watchlist." });

  const existing = db.prepare("SELECT id FROM watchlist WHERE UPPER(ticker) = ?").get(cleanTicker);
  if (existing) return res.status(400).json({ error: "This ticker is already in your watchlist." });

  const price = await fetchPrice(cleanTicker);
  if (price == null) return res.status(400).json({ error: `Could not fetch price for "${cleanTicker}". Verify the Yahoo Finance ticker symbol.` });

  let currency = '';
  let resolvedName = displayName;
  try {
    const yf = await getYF();
    if (yf) {
      const result = await yf.quote(cleanTicker);
      if (result) {
        if (result.currency) currency = result.currency;
        if (!resolvedName && (result.shortName || result.longName)) {
          resolvedName = result.shortName || result.longName;
        }
      }
    }
  } catch(e) {}
  if (!resolvedName) resolvedName = cleanTicker;

  const result = db.prepare("INSERT INTO watchlist (ticker, name, currency, is_portfolio) VALUES (?, ?, ?, 0)").run(cleanTicker, resolvedName, currency);
  res.json({ id: result.lastInsertRowid, ticker: cleanTicker, name: resolvedName, currency, current_price: price });
}));

app.delete("/api/watchlist/:id", (req, res) => {
  const id = Number(req.params.id);
  const item = db.prepare("SELECT * FROM watchlist WHERE id = ? AND is_portfolio = 0").get(id);
  if (!item) return res.status(404).json({ error: "Not found or cannot remove portfolio ticker." });
  db.prepare("DELETE FROM watchlist WHERE id = ?").run(id);
  res.json({ success: true });
});

app.put("/api/watchlist/:id", (req, res) => {
  const id = Number(req.params.id);
  const item = db.prepare("SELECT * FROM watchlist WHERE id = ? AND is_portfolio = 0").get(id);
  if (!item) return res.status(404).json({ error: "Not found or cannot edit portfolio ticker." });
  const { name, ticker } = req.body;
  if (!ticker || !ticker.trim()) return res.status(400).json({ error: "Ticker is required." });

  const cleanTicker = ticker.trim().toUpperCase();
  const cleanName = (name || "").trim() || cleanTicker;

  const dup = db.prepare("SELECT id FROM watchlist WHERE UPPER(ticker) = ? AND id != ?").get(cleanTicker, id);
  if (dup) return res.status(400).json({ error: "This ticker already exists in your watchlist." });

  db.prepare("UPDATE watchlist SET name = ?, ticker = ? WHERE id = ?").run(cleanName, cleanTicker, id);
  res.json({ success: true });
});

// --- ACCOUNT & AUTH APIS (Workspace-style username + password) ---
// Rate limited credential endpoints share the in-memory limiter above:
// 10 attempts/minute/IP per action. In-memory limits reset on restart.
function credentialBlocked(req, res, action) {
  if (credentialRateLimited(req, action)) {
    res.status(429).json({ error: "Too many attempts. Please wait a minute." });
    return true;
  }
  return false;
}

app.get("/api/session", (req, res) => {
  const user = getAccountUser();
  const legacyLock = user ? false : hasLegacyLock();
  const authenticated = sessionIsAuthenticated(req, user);
  res.setHeader("Cache-Control", "no-store");
  res.json({
    needsSetup: !user && !legacyLock,
    needsMigration: !user && legacyLock,
    authenticated,
    username: authenticated && user ? (user.username || null) : null,
    // Public hint only; the username itself is never exposed before sign-in.
    usernameRequired: Boolean(user && user.username),
    csrfToken: authenticated ? (req.session.csrfToken || null) : null,
    version: VERSION
  });
});

app.post("/api/setup", asyncHandler(async (req, res) => {
  if (credentialBlocked(req, res, "setup")) return;
  if (getAccountUser()) return res.status(409).json({ error: "This app is already set up" });
  if (hasLegacyLock()) {
    return res.status(409).json({ error: "This app has a legacy PIN lock. Migrate it to a username and password instead." });
  }
  const nameCheck = auth.validateUsername(req.body.username);
  if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error });
  const pwCheck = auth.validatePassword(String(req.body.password || ""));
  if (!pwCheck.ok) return res.status(400).json({ error: pwCheck.error });
  const confirm = String(req.body.confirm || "");
  if (pwCheck.password !== confirm) return res.status(400).json({ error: "Passwords do not match" });

  const passwordHash = await hashPassword(pwCheck.password);
  const recoveryCode = generateRecoveryCode();
  const recoveryHash = await hashPassword(recoveryCode);
  const now = new Date().toISOString();
  try {
    db.transaction(() => {
      if (getAccountUser()) { const err = new Error("exists"); err.code = "AUTH_EXISTS"; throw err; }
      if (hasLegacyLock()) { const err = new Error("legacy"); err.code = "AUTH_LEGACY"; throw err; }
      db.prepare("INSERT INTO users (username, password_hash, recovery_hash, created_at) VALUES (?, ?, ?, ?)")
        .run(nameCheck.username, passwordHash, recoveryHash, now);
    })();
  } catch (e) {
    if (e.code === "AUTH_EXISTS") return res.status(409).json({ error: "This app is already set up" });
    if (e.code === "AUTH_LEGACY") return res.status(409).json({ error: "This app has a legacy PIN lock. Migrate it to a username and password instead." });
    throw e;
  }
  await regenerateSession(req);
  const user = getAccountUser();
  req.session.userId = user.id;
  await saveSession(req);
  res.json({ ok: true, recoveryCode });
}));

app.post("/api/login", asyncHandler(async (req, res) => {
  if (credentialBlocked(req, res, "login")) return;
  const user = getAccountUser();
  const password = String(req.body.password || "");
  // Always run bcrypt (dummy hash when no account exists) and username
  // comparison so setup state and wrong-field timing do not leak.
  const passwordOk = (await comparePassword(password, user ? user.password_hash : DUMMY_HASH))
    && auth.passwordWithinBcryptLimit(password);
  const usernameOk = user && user.username
    ? auth.usernameMatches(req.body.username, user.username)
    : (auth.usernameMatches(req.body.username, "not-a-real-user"), false);
  if (!user || !passwordOk || !usernameOk) {
    return res.status(401).json({ error: "Incorrect username or password" });
  }
  await regenerateSession(req);
  req.session.userId = user.id;
  await saveSession(req);
  res.json({ ok: true });
}));

app.post("/api/logout", (req, res) => {
  req.session.destroy((err) => {
    if (err) return res.status(500).json({ error: "Failed to logout." });
    res.clearCookie("connect.sid");
    return res.json({ ok: true });
  });
});

app.post("/api/password", asyncHandler(async (req, res) => {
  if (credentialBlocked(req, res, "password")) return;
  const user = getAccountUser();
  const current = String(req.body.current_password !== undefined ? req.body.current_password : (req.body.currentPassword || ""));
  const nextRaw = String(req.body.new_password !== undefined ? req.body.new_password : (req.body.newPassword || ""));
  const nextCheck = auth.validatePassword(nextRaw);
  if (!nextCheck.ok) return res.status(400).json({ error: nextCheck.error });
  const confirm = String(req.body.confirm_password !== undefined ? req.body.confirm_password : (req.body.confirmPassword || ""));
  if (nextCheck.password !== confirm) return res.status(400).json({ error: "Passwords do not match" });
  const currentOk = auth.passwordWithinBcryptLimit(current)
    && await comparePassword(current, user ? user.password_hash : DUMMY_HASH);
  if (!user || !currentOk) return res.status(400).json({ error: "Current password is incorrect" });
  const hash = await hashPassword(nextCheck.password);
  db.transaction(() => {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, user.id);
    // A password change signs out every other browser; the current session stays.
    db.prepare("DELETE FROM sessions WHERE sid_hash <> ?").run(SqliteSessionStore.key(req.sessionID));
  })();
  res.json({ ok: true });
}));

app.post("/api/account/username", asyncHandler(async (req, res) => {
  if (credentialBlocked(req, res, "username")) return;
  const nameCheck = auth.validateUsername(req.body.username);
  if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error });
  const current = String(req.body.currentPassword !== undefined ? req.body.currentPassword : (req.body.current_password || ""));
  const user = getAccountUser();
  const currentOk = auth.passwordWithinBcryptLimit(current)
    && await comparePassword(current, user ? user.password_hash : DUMMY_HASH);
  if (!user || !currentOk) return res.status(400).json({ error: "Current password is incorrect" });
  db.prepare("UPDATE users SET username = ? WHERE id = ?").run(nameCheck.username, user.id);
  res.json({ ok: true, username: nameCheck.username });
}));

app.post("/api/account/recovery-code", asyncHandler(async (req, res) => {
  if (credentialBlocked(req, res, "recovery-code")) return;
  const current = String(req.body.currentPassword !== undefined ? req.body.currentPassword : (req.body.current_password || ""));
  const user = getAccountUser();
  const currentOk = auth.passwordWithinBcryptLimit(current)
    && await comparePassword(current, user ? user.password_hash : DUMMY_HASH);
  if (!user || !currentOk) return res.status(400).json({ error: "Current password is incorrect" });
  const recoveryCode = generateRecoveryCode();
  const recoveryHash = await hashPassword(recoveryCode);
  db.prepare("UPDATE users SET recovery_hash = ? WHERE id = ?").run(recoveryHash, user.id);
  res.json({ ok: true, recoveryCode });
}));

// One-time in-browser migration from the legacy PIN lock to an account.
// PIN/recovery verification uses the old app_lock hashes (bcrypt or legacy
// SHA-256). The user row and deletion of the lock row commit atomically.
app.post("/api/auth/migrate", asyncHandler(async (req, res) => {
  if (credentialBlocked(req, res, "migrate")) return;
  if (getAccountUser()) return res.status(409).json({ error: "This app is already migrated" });
  const lockRow = db.prepare("SELECT pin_hash, recovery_hash FROM app_lock WHERE id = 1").get();
  if (!lockRow) return res.status(409).json({ error: "No legacy PIN lock found to migrate." });
  const pin = typeof req.body.pin === "string" ? req.body.pin : "";
  const recoveryCode = auth.normalizeRecoveryCode(req.body.recoveryCode !== undefined ? req.body.recoveryCode : (req.body.code || ""));
  if (!pin && !recoveryCode) return res.status(400).json({ error: "Enter your current PIN or recovery code." });
  let credentialOk = false;
  if (pin) credentialOk = await verifyLegacyAppLockSecret(pin, lockRow.pin_hash);
  else credentialOk = await verifyLegacyAppLockSecret(recoveryCode, lockRow.recovery_hash);
  if (!credentialOk) return res.status(401).json({ error: "Incorrect PIN or recovery code." });

  const nameCheck = auth.validateUsername(req.body.username);
  if (!nameCheck.ok) return res.status(400).json({ error: nameCheck.error });
  const pwCheck = auth.validatePassword(String(req.body.password || ""));
  if (!pwCheck.ok) return res.status(400).json({ error: pwCheck.error });
  const confirm = String(req.body.confirm || "");
  if (pwCheck.password !== confirm) return res.status(400).json({ error: "Passwords do not match" });

  const passwordHash = await hashPassword(pwCheck.password);
  const newRecoveryCode = generateRecoveryCode();
  const recoveryHash = await hashPassword(newRecoveryCode);
  const now = new Date().toISOString();
  try {
    db.transaction(() => {
      if (getAccountUser()) { const err = new Error("exists"); err.code = "AUTH_EXISTS"; throw err; }
      const currentLock = db.prepare("SELECT pin_hash FROM app_lock WHERE id = 1").get();
      if (!currentLock) { const err = new Error("gone"); err.code = "AUTH_GONE"; throw err; }
      db.prepare("INSERT INTO users (username, password_hash, recovery_hash, created_at) VALUES (?, ?, ?, ?)")
        .run(nameCheck.username, passwordHash, recoveryHash, now);
      db.prepare("DELETE FROM app_lock WHERE id = 1").run();
    })();
  } catch (e) {
    if (e.code === "AUTH_EXISTS") return res.status(409).json({ error: "This app is already migrated" });
    if (e.code === "AUTH_GONE") return res.status(401).json({ error: "Incorrect PIN or recovery code." });
    throw e;
  }
  await regenerateSession(req);
  const user = getAccountUser();
  req.session.userId = user.id;
  await saveSession(req);
  res.json({ ok: true, recoveryCode: newRecoveryCode });
}));

// Forgot password: username + recovery code + new password. Rotates the
// recovery code, invalidates other sessions, and signs this browser in.
app.post("/api/auth/recovery", asyncHandler(async (req, res) => {
  if (credentialBlocked(req, res, "recovery")) return;
  const user = getAccountUser();
  const username = String(req.body.username || "");
  const recoveryCode = auth.normalizeRecoveryCode(req.body.recoveryCode !== undefined ? req.body.recoveryCode : (req.body.code || ""));
  const pwRaw = String(req.body.password !== undefined ? req.body.password : (req.body.new_password || ""));
  const pwCheck = auth.validatePassword(pwRaw);
  if (!pwCheck.ok) return res.status(400).json({ error: pwCheck.error });
  const confirm = String(req.body.confirm !== undefined ? req.body.confirm : (req.body.confirm_password || ""));
  if (pwCheck.password !== confirm) return res.status(400).json({ error: "Passwords do not match" });

  if (!user) {
    await comparePassword(recoveryCode || "x", DUMMY_HASH);
    auth.usernameMatches(username, "not-a-real-user");
    return res.status(401).json({ error: "Invalid username or recovery code." });
  }
  const codeOk = user.recovery_hash
    ? await comparePassword(recoveryCode, user.recovery_hash)
    : (await comparePassword(recoveryCode, DUMMY_HASH), false);
  const usernameOk = auth.usernameMatches(username, user.username || "");
  if (!codeOk || !usernameOk) return res.status(401).json({ error: "Invalid username or recovery code." });

  const passwordHash = await hashPassword(pwCheck.password);
  const newRecoveryCode = generateRecoveryCode();
  const newRecoveryHash = await hashPassword(newRecoveryCode);
  let updated = false;
  db.transaction(() => {
    const result = db.prepare("UPDATE users SET password_hash = ?, recovery_hash = ? WHERE id = ? AND recovery_hash = ?")
      .run(passwordHash, newRecoveryHash, user.id, user.recovery_hash);
    if (result.changes === 0) return;
    updated = true;
    // Invalidate every other browser; this browser gets a fresh session below.
    db.prepare("DELETE FROM sessions WHERE sid_hash <> ?").run(SqliteSessionStore.key(req.sessionID));
  })();
  if (!updated) return res.status(401).json({ error: "Invalid username or recovery code." });
  await regenerateSession(req);
  req.session.userId = user.id;
  await saveSession(req);
  res.json({ ok: true, recoveryCode: newRecoveryCode });
}));

// --- PERSONAL ACCESS TOKEN MANAGEMENT (session-only, never token-managed) ---
function requireTokenManager(req, res) {
  // Stricter than the rest of the app: an account must be configured, and
  // explicit session auth as that account is required.
  const user = getAccountUser();
  if (!user) {
    res.status(403).json({ error: "Set up your account before managing API tokens." });
    return false;
  }
  if (!sessionIsAuthenticated(req, user)) {
    res.status(401).json({ error: "Unauthorized. Please sign in first." });
    return false;
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    const csrf = req.headers["x-csrf-token"];
    if (!csrf || csrf !== req.session.csrfToken) {
      res.status(403).json({ error: "Invalid CSRF token. Please refresh and try again." });
      return false;
    }
  }
  return true;
}

app.get("/api/tokens", (req, res) => {
  if (!requireTokenManager(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  const tokens = db.prepare("SELECT id, name, profile, created_at, last_used_at, revoked_at FROM personal_access_tokens ORDER BY id").all();
  res.json({ tokens });
});

app.post("/api/tokens", (req, res) => {
  if (!requireTokenManager(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  const { name, profile } = req.body || {};
  const tokenName = name === undefined || name === null || String(name).trim() === "" ? "agent" : String(name).trim();
  if (tokenName.length > 80) return res.status(400).json({ error: "Token name must be 80 characters or fewer." });
  const tokenProfile = profile === undefined ? "read" : profile;
  if (tokenProfile !== "read" && tokenProfile !== "write" && tokenProfile !== "manage") {
    return res.status(400).json({ error: "Profile must be 'read', 'write', or 'manage'." });
  }
  const raw = crypto.randomBytes(48).toString("base64url");
  const createdAt = new Date().toISOString();
  const result = db.prepare("INSERT INTO personal_access_tokens (name, profile, token_hash, created_at) VALUES (?, ?, ?, ?)").run(tokenName, tokenProfile, hashToken(raw), createdAt);
  // The raw token is shown exactly once, in this response only.
  res.status(201).json({ id: Number(result.lastInsertRowid), name: tokenName, profile: tokenProfile, token: raw, created_at: createdAt });
});

app.post("/api/tokens/:id/revoke", (req, res) => {
  if (!requireTokenManager(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  if (!/^\d+$/.test(req.params.id || "")) return res.status(404).json({ error: "Token not found." });
  const revokedAt = new Date().toISOString();
  const result = db.prepare("UPDATE personal_access_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(revokedAt, Number(req.params.id));
  if (result.changes === 0) return res.status(404).json({ error: "Token not found." });
  res.json({ success: true, revoked_at: revokedAt });
});

app.delete("/api/tokens/:id", (req, res) => {
  if (!requireTokenManager(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  if (!/^\d+$/.test(req.params.id || "")) return res.status(404).json({ error: "Token not found." });
  const id = Number(req.params.id);
  const row = db.prepare("SELECT id, revoked_at FROM personal_access_tokens WHERE id = ?").get(id);
  if (!row) return res.status(404).json({ error: "Token not found." });
  if (!row.revoked_at) return res.status(409).json({ error: "Revoke the token first." });
  const deleted = db.transaction(() => {
    const result = db.prepare("DELETE FROM personal_access_tokens WHERE id = ? AND revoked_at IS NOT NULL").run(id);
    if (result.changes > 0) db.prepare("DELETE FROM idempotency_keys WHERE token_id = ?").run(id);
    return result.changes;
  })();
  if (!deleted) return res.status(404).json({ error: "Token not found." });
  res.json({ ok: true, id });
});

// --- EXPORT / IMPORT APIs (fix #5.4) ---
// Account credentials, recovery hashes, legacy PIN hashes, sessions and API
// tokens are deliberately excluded from exports (same as Workspace's backup).
app.get("/api/export", (req, res) => {
  const data = {
    holdings: db.prepare("SELECT * FROM holdings").all(),
    asset_classes: db.prepare("SELECT * FROM asset_classes ORDER BY sort_order").all(),
    asset_types: db.prepare("SELECT * FROM asset_types ORDER BY sort_order").all(),
    brokers: db.prepare("SELECT * FROM brokers ORDER BY sort_order").all(),
    ticker_map: db.prepare("SELECT * FROM ticker_map").all(),
    watchlist: db.prepare("SELECT * FROM watchlist").all(),
    settings: db.prepare("SELECT * FROM settings").all(),
    realized_lots: db.prepare("SELECT * FROM realized_lots").all(),
    closed_positions: db.prepare("SELECT * FROM closed_positions").all()
  };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Disposition", `attachment; filename="portfolio-backup-${new Date().toISOString().slice(0,10)}.json"`);
  res.json(data);
});

app.post("/api/import", (req, res) => {
  const data = req.body;
  if (!data || !data.holdings) return res.status(400).json({ error: "Invalid backup file." });

  try {
    db.transaction(() => {
      // Clear and reimport
      if (data.asset_classes) {
        db.prepare("DELETE FROM asset_classes").run();
        const stmt = db.prepare("INSERT INTO asset_classes (id, name, sort_order) VALUES (?, ?, ?)");
        for (const r of data.asset_classes) stmt.run(r.id, r.name, r.sort_order || 0);
      }
      if (data.asset_types) {
        db.prepare("DELETE FROM asset_types").run();
        const stmt = db.prepare("INSERT INTO asset_types (id, name, sort_order) VALUES (?, ?, ?)");
        for (const r of data.asset_types) stmt.run(r.id, r.name, r.sort_order || 0);
      }
      if (data.brokers) {
        db.prepare("DELETE FROM brokers").run();
        const stmt = db.prepare("INSERT INTO brokers (id, name, sort_order) VALUES (?, ?, ?)");
        for (const r of data.brokers) stmt.run(r.id, r.name, r.sort_order || 0);
      }
      if (data.ticker_map) {
        db.prepare("DELETE FROM ticker_map").run();
        const stmt = db.prepare("INSERT INTO ticker_map (asset_name, ticker) VALUES (?, ?)");
        for (const r of data.ticker_map) stmt.run(r.asset_name, r.ticker);
      }
      if (data.watchlist) {
        db.prepare("DELETE FROM watchlist").run();
        const stmt = db.prepare("INSERT INTO watchlist (id, ticker, name, currency, is_portfolio) VALUES (?, ?, ?, ?, ?)");
        for (const r of data.watchlist) stmt.run(r.id, r.ticker, r.name, r.currency || "", r.is_portfolio || 0);
      }
      if (data.settings) {
        db.prepare("DELETE FROM settings").run();
        const stmt = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
        for (const r of data.settings) stmt.run(r.key, r.value);
      }
      db.prepare("DELETE FROM holdings").run();
      const stmt = db.prepare("INSERT INTO holdings (id, date, name, asset_class, asset_type, broker, txn_type, buy_price, quantity, invested_amount, currency, current_price, notes, ticker, invested_base) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      for (const r of data.holdings) {
        stmt.run(r.id, r.date, r.name, r.asset_class, r.asset_type || "", r.broker || "", r.txn_type || "buy", r.buy_price || 0, r.quantity || 0, r.invested_amount || 0, r.currency || "INR", r.current_price, r.notes || "", r.ticker || "", r.invested_base);
      }
      if (data.realized_lots) {
        db.prepare("DELETE FROM realized_lots").run();
        const s2 = db.prepare("INSERT INTO realized_lots (id, asset_name, buy_id, sell_id, qty, buy_price, sell_price, cost, proceeds, gain, buy_date, sell_date, holding_days, gain_type) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
        for (const r of data.realized_lots) s2.run(r.id, r.asset_name, r.buy_id, r.sell_id, r.qty, r.buy_price, r.sell_price, r.cost, r.proceeds, r.gain, r.buy_date, r.sell_date, r.holding_days, r.gain_type);
      }
      if (data.closed_positions) {
        db.prepare("DELETE FROM closed_positions").run();
        const s3 = db.prepare("INSERT INTO closed_positions (id, name, asset_class, asset_type, broker, currency, ticker, total_qty, total_cost, total_proceeds, realized_gain, open_date, close_date, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
        for (const r of data.closed_positions) s3.run(r.id, r.name, r.asset_class, r.asset_type, r.broker, r.currency, r.ticker, r.total_qty, r.total_cost, r.total_proceeds, r.realized_gain, r.open_date, r.close_date, r.notes||"", r.created_at);
      }
      // A pre-account backup may carry a legacy app_lock row. Only restore it
      // when no account exists yet (never overwrite account credentials); this
      // lands the app in the PIN migration flow instead of crashing or opening.
      const legacyRow = Array.isArray(data.app_lock) ? data.app_lock[0] : data.app_lock;
      if (legacyRow && typeof legacyRow === "object" && !getAccountUser() && !hasLegacyLock()) {
        if (typeof legacyRow.pin_hash === "string" && legacyRow.pin_hash && typeof legacyRow.recovery_hash === "string" && legacyRow.recovery_hash) {
          db.prepare("INSERT OR REPLACE INTO app_lock (id, pin_hash, recovery_hash, locked) VALUES (1, ?, ?, 1)")
            .run(legacyRow.pin_hash, legacyRow.recovery_hash);
        }
      }
      // users, sessions, personal_access_tokens and idempotency_keys in a
      // backup are ignored on purpose so credentials are never overwritten or
      // resurrected.
      // Rebuild lots after import to ensure consistency
      try { rebuildAllLots(); } catch(e){}
    })();
    res.json({ success: true, holdings: data.holdings.length });
  } catch(e) {
    res.status(500).json({ error: "Import failed: " + e.message });
  }
});

// --- Global error handler (fix #1.1) ---
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Internal server error." });
});

process.on("SIGINT", () => { db.close(); process.exit(0); });
process.on("SIGTERM", () => { db.close(); process.exit(0); });

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Invest More running at http://localhost:${PORT}`);
  console.log(`Database: ${dbPath}`);
});
