const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
const shortcuts = require("../public/shortcuts.js");

test("Invest More shortcuts.js defines search, sheet, escape, new transaction and editor save", () => {
  const items = shortcuts.groups.flatMap((group) => group.items);
  const byId = Object.fromEntries(items.map((item) => [item.id, item]));
  assert.deepStrictEqual(Object.keys(byId).sort(), ["escape", "new-transaction", "save", "search", "shortcuts"]);
  assert.equal(byId.search.match.key, "k");
  assert.equal(byId.search.match.mod, true);
  assert.equal(byId.search.match.allowInField, true);
  assert.equal(byId.shortcuts.match.key, "?");
  assert.equal(byId["new-transaction"].match.key, "n");
  assert.equal(byId.escape.match.key, "Escape");
  assert.equal(byId.escape.match.allowInField, true);
  assert.equal(byId.save.match.context, "modal");
});

test("Invest More serves shortcuts.js, includes the hidden sheet, and drives handler and sheet from the definition", () => {
  const html = read("public/index.html");
  const app = read("public/app.js");
  const css = read("public/style.css");
  const server = read("server.js");

  assert.ok(html.includes('/shortcuts.js?v=531'));
  assert.ok(html.includes('/style.css?v=531'));
  assert.ok(html.includes('/app.js?v=531'));
  assert.ok(html.includes('id="shortcuts-modal"'));
  assert.ok(html.includes('id="shortcuts-list"'));
  assert.ok(server.includes('"/shortcuts.js"'));
  assert.ok(app.includes("window.InvestMoreShortcuts"));
  assert.ok(app.includes("function closeTopInvestLayer"));
  assert.ok(css.includes(".shortcuts-content"));
  assert.ok(css.includes("var(--border)"));
  assert.ok(css.includes("var(--elevated)"));
});
