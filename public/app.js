(function () {
  "use strict";

  // SVG Icons (14x14, stroke-based)
  const ICON = {
    edit: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
    delete: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
    copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    note: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>',
    noteEmpty: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
    save: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  };


  //--- Theme Management (auto-detect system preference, with user override) ---
  function updateThemeColor() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    const dark = document.documentElement.getAttribute("data-theme") === "dark";
    meta.setAttribute("content", dark ? "#000000" : "#f5efe6");
  }
  function applyTheme() {
    const saved = localStorage.getItem("theme-preference");
    if (saved === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else if (saved === "light") {
      document.documentElement.setAttribute("data-theme", "light");
    } else {
      const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      document.documentElement.setAttribute("data-theme", prefersDark ? "dark" : "light");
    }
    updateThemeColor();
  }
  applyTheme();
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (!localStorage.getItem("theme-preference") || localStorage.getItem("theme-preference") === "auto") applyTheme();
  });

  // Theme toggle buttons
  const themeBtns = document.querySelectorAll("[data-theme-choice]");
  const savedTheme = localStorage.getItem("theme-preference") || "auto";
  themeBtns.forEach(btn => {
    if (btn.dataset.themeChoice === savedTheme) btn.classList.add("active");
    else btn.classList.remove("active");
    btn.addEventListener("click", () => {
      themeBtns.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const choice = btn.dataset.themeChoice;
      if (choice === "auto") {
        localStorage.removeItem("theme-preference");
      } else {
        localStorage.setItem("theme-preference", choice);
      }
      applyTheme();
    });
  });

  //--- Tab Navigation ---
  const tabBtns = document.querySelectorAll(".bottom-nav-btn");
  const tabContents = document.querySelectorAll(".tab-content");
  let currentTab = "dashboard";

  function switchToTab(tabName) {
    if (currentTab === tabName) return;
    // Close any open mobile filter sheets when switching tabs (prevents ghost overlay)
    if (window.closeHoldingsFilter) {
      try { const o = document.getElementById("mobile-filter-overlay"); if (o && o.classList.contains("open")) window.closeHoldingsFilter(); } catch(e) {}
    }
    if (window.closeClosedFilter) {
      try { const o = document.getElementById("closed-mobile-filter-overlay"); if (o && o.classList.contains("open")) window.closeClosedFilter(); } catch(e) {}
    }
    // Fallback: ensure body not locked
    document.body.style.position = "";
    document.body.style.top = "";
    document.body.style.left = "";
    document.body.style.right = "";
    document.body.style.overflow = "";
    document.body.style.overscrollBehavior = "";
    document.documentElement.style.overscrollBehavior = "";
    currentTab = tabName;
    tabBtns.forEach(b => b.classList.toggle("active", b.dataset.tab === tabName));
    tabContents.forEach(c => c.classList.toggle("active", c.id === "tab-" + tabName));
    loadTabData(tabName);
  }

  function loadTabData(tabName) {
    if (tabName === "dashboard") loadDashboard();
    else if (tabName === "holdings") loadHoldings();
    else if (tabName === "watchlist") loadWatchlist();
    else if (tabName === "closed") loadClosed();
    else if (tabName === "settings") loadSettings();
  }

  // Tab click handlers
  tabBtns.forEach(btn => {
    btn.addEventListener("click", () => switchToTab(btn.dataset.tab));
  });

  //--- State Variables ---
  let assetClasses = [];
  let assetTypes = [];
  let brokers = [];
  let displayCurrency = "";
  let baseCurrency = "";
  let altCurrency = "";
  let altRate = 1;
  let currencyConfigured = false;
  let dateFormat = "MM/DD/YYYY";
  let selectedIds = new Set();
  let renameOldName = "";
  let notesCurrentId = null;
  let cachedRateData = null; // Cached exchange rate for holdings tab

  const DASHBOARD_CACHE_KEY = "portfolio_dashboard_cache";
  const DASHBOARD_CACHE_TTL = 6 * 60 * 60 * 1000; // 6 hours

  function invalidateDashboardCache() {
    localStorage.removeItem(DASHBOARD_CACHE_KEY);
  }

  let classPieChart = null, valueTrendChart = null, monthlyChart = null, vintageChart = null;

  const CATEGORY_COLORS = {};

const FALLBACK_COLORS = [
  "#5a6b7a",
  "#2d8a56",
  "#9a6700",
  "#6b46a3",
  "#8b4c4c",
  "#4a7c8c",
  "#8c4a6e",
  "#5c7a3a",
  "#8c5a2e",
  "#3a7c6e"
];

function getCategoryColor(category, index = 0) {
  return CATEGORY_COLORS[category] ||
         FALLBACK_COLORS[index % FALLBACK_COLORS.length];
}
function hexToRgba(hex, alpha) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return hex;
  const r = parseInt(m[1], 16), g = parseInt(m[2], 16), b = parseInt(m[3], 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function ensureChartTooltipEl() {
  let el = document.getElementById("chart-tooltip");
  if (el) return el;
  el = document.createElement("div");
  el.id = "chart-tooltip";
  el.style.position = "fixed";
  el.style.pointerEvents = "none";
  el.style.background = "var(--surface)";
  el.style.border = "1px solid var(--border)";
  el.style.borderRadius = "8px";
  el.style.padding = "8px 12px";
  el.style.fontSize = "0.75rem";
  el.style.fontFamily = "inherit";
  el.style.boxShadow = "0 4px 12px rgba(0,0,0,0.15)";
  el.style.zIndex = "1200";
  el.style.opacity = "0";
  el.style.transition = "opacity 0.15s";
  el.style.maxWidth = "240px";
  el.style.color = "var(--text)";
  document.body.appendChild(el);
  return el;
}
function positionChartTooltip(el, chart, tooltip) {
  const pos = chart.canvas.getBoundingClientRect();
  const elW = el.offsetWidth || 180;
  const elH = el.offsetHeight || 80;
  let left = pos.left + tooltip.caretX + 12;
  let top = pos.top + tooltip.caretY + 8;
  if (left + elW > window.innerWidth - 8) left = pos.left + tooltip.caretX - elW - 12;
  if (top + elH > window.innerHeight - 8) top = pos.top + tooltip.caretY - elH - 8;
  el.style.left = left + "px";
  el.style.top = top + "px";
}

  //--- Locale & Formatting Helpers ---
  function getLocaleForCurrency(cur) {
    const map = {
      INR: "en-IN", USD: "en-US", EUR: "de-DE", GBP: "en-GB", JPY: "ja-JP",
      CNY: "zh-CN", SGD: "en-SG", AED: "ar-AE", AUD: "en-AU", CAD: "en-CA",
      CHF: "de-CH", HKD: "en-HK", KRW: "ko-KR", MYR: "ms-MY", NZD: "en-NZ",
      SAR: "ar-SA", SEK: "sv-SE", THB: "th-TH", TWD: "zh-TW", ZAR: "en-ZA"
    };
    return map[cur] || "en-US";
  }

  function getActiveLocale() {
    if (currencyConfigured && displayCurrency) return getLocaleForCurrency(displayCurrency);
    if (baseCurrency) return getLocaleForCurrency(baseCurrency);
    return "en-IN";
  }

  function fmt(n, currency) {
    if (n == null || isNaN(n)) return "-";
    const locale = currency ? getLocaleForCurrency(currency) : getActiveLocale();
    const sym = getCurrencySymbol(currency || displayCurrency || baseCurrency || "INR");
    return sym + Number(n).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtCompact(n) {
    if (n == null || isNaN(n)) return "-";
    return Number(n).toLocaleString(getActiveLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtWhole(n) {
    if (n == null || isNaN(n)) return "-";
    return Math.round(Number(n)).toLocaleString(getActiveLocale());
  }

  function fmtQty(n) {
    if (n == null) return "";
    return Number(n).toFixed(8).replace(/\.?0+$/, "");
  }

  function fmtUnits(n) {
    if (n == null || isNaN(n)) return "-";
    if (n >= 1000) return Number(n).toLocaleString(getActiveLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return Number(n).toFixed(6).replace(/\.?0+$/, "");
  }

  function fmtPct(n) {
    if (n == null || isNaN(n)) return "-";
    return n.toFixed(2) + "%";
  }

  function getCurrencySymbol(cur) {
    const symbols = { INR: "₹", USD: "$", EUR: "€", GBP: "£", JPY: "¥", CNY: "¥", SGD: "S$", AED: "د.إ" };
    return symbols[cur] || cur + " ";
  }

  function formatDate(iso) {
    if (!iso) return "-";
    const [y, m, d] = iso.split("-");
    if (dateFormat === "DD/MM/YYYY") return `${d}/${m}/${y}`;
    if (dateFormat === "YYYY-MM-DD") return iso;
    return `${m}/${d}/${y}`;
  }

  function showMsg(el, msg, type) {
    el.textContent = msg;
    el.className = "form-msg " + type;
    setTimeout(() => { el.textContent = ""; }, 3000);
  }

  //--- Toast notifications ---
  function toast(msg, type) {
    const container = document.getElementById("toast-container");
    const div = document.createElement("div");
    div.className = "toast toast-" + (type || "info");
    div.textContent = msg;
    container.appendChild(div);
    setTimeout(() => { div.remove(); }, 3000);
  }

  function debounce(fn, ms) {
    let timer;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  function btnLoading(btn, loading) {
    if (loading) {
      btn.classList.add("btn-loading");
      btn.disabled = true;
    } else {
      btn.classList.remove("btn-loading");
      btn.disabled = false;
    }
  }

  //--- CSRF Token ---
  let csrfToken = null;

  async function getCsrfToken() {
    try {
      const res = await fetch("/api/csrf-token");
      if (res.ok) {
        const data = await res.json();
        csrfToken = data.token;
      }
    } catch {}
  }

  getCsrfToken();

  //--- Safe fetch wrapper (fix #5.1) ---
  async function apiFetch(url, options) {
    options = options || {};
    // Auto-include CSRF token on state-changing requests
    if (csrfToken && options.method && ["POST", "PUT", "PATCH", "DELETE"].includes(options.method.toUpperCase())) {
      options.headers = options.headers || {};
      options.headers["X-CSRF-Token"] = csrfToken;
    }
    try {
      const res = await fetch(url, options);
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: "Request failed" }));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      return res.json();
    } catch (e) {
      if (e.message && !e.message.startsWith("HTTP")) {
        // Network error vs API error
        throw e;
      }
      throw e;
    }
  }

  // Local calendar date (YYYY-MM-DD). toISOString() returns the UTC date, which is
  // yesterday for the first hours after midnight in India (UTC+5:30) or Vietnam (UTC+7).
  function localDateStr(d) {
    d = d || new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function updateCurrencyToggleBtn() {
    const btn = document.getElementById("currency-toggle");
    if (!currencyConfigured) {
      btn.style.display = "none";
      return;
    }
    btn.style.display = "";
    // Segmented control: one button per currency, the active one is highlighted.
    const options = [baseCurrency, altCurrency].filter((c, i, a) => c && a.indexOf(c) === i);
    if (!options.includes(displayCurrency)) options.push(displayCurrency);
    const sig = options.join("|");
    if (btn.dataset.sig !== sig) {
      btn.dataset.sig = sig;
      btn.innerHTML = options.map((c) => `<button type="button" class="cur-opt" data-cur="${c}">${c}</button>`).join("");
    }
    btn.querySelectorAll("[data-cur]").forEach((o) => {
      const on = o.dataset.cur === displayCurrency;
      o.classList.toggle("on", on);
      o.setAttribute("aria-pressed", on ? "true" : "false");
    });
    btn.title = `Viewing in ${displayCurrency}`;
  }

  // Desktop keeps the currency switch and refresh inside the tab pill; phones move
  // the same nodes to a small top-right row so the bottom nav keeps its five tabs.
  function placeDisplayControls() {
    const actions = document.getElementById("nav-actions");
    const nav = document.getElementById("tab-nav");
    const mobile = document.getElementById("mobile-actions");
    if (!actions || !nav || !mobile) return;
    const target = window.matchMedia("(max-width: 768px)").matches ? mobile : nav;
    if (actions.parentElement !== target) target.appendChild(actions);
  }

  function toDisplayCurrency(valueInBase) {
    if (!currencyConfigured) return valueInBase;
    if (displayCurrency === baseCurrency) return valueInBase;
    // Guard against zero/null rate (fix #1.10)
    if (!altRate || altRate <= 0) return valueInBase;
    return valueInBase / altRate;
  }

  async function loadDropdowns() {
    try {
      [assetClasses, assetTypes, brokers] = await Promise.all([
        apiFetch("/api/settings/asset-classes"),
        apiFetch("/api/settings/asset-types"),
        apiFetch("/api/settings/brokers")
      ]);
    } catch (e) {
      console.error("Failed to load dropdowns:", e);
      return;
    }
    // Populate CATEGORY_COLORS from DB-stored colors
    for (const cls of assetClasses) {
      if (cls.color) CATEGORY_COLORS[cls.name] = cls.color;
    }
    populateSelect("add-asset-class", assetClasses, true);
    populateSelect("add-asset-type", assetTypes, true);
    populateSelect("add-broker", brokers, true);
    populateSelect("edit-asset-class", assetClasses, true);
    populateSelect("edit-asset-type", assetTypes, true);
    populateSelect("edit-broker", brokers, true);
    populateSelect("filter-class", assetClasses, true, "All");
    populateSelect("filter-broker", brokers, true, "All");
  }

  function populateSelect(id, items, addEmpty, emptyLabel) {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = "";
    if (addEmpty) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = emptyLabel || "- None -";
      sel.appendChild(opt);
    }
    for (const item of items) {
      const opt = document.createElement("option");
      opt.value = item.name;
      opt.textContent = item.name;
      sel.appendChild(opt);
    }
  }

  function populateYearFilter() {
  const sel = document.getElementById("filter-year");
  if (!sel) return;

  const currentYear = new Date().getFullYear();

  sel.innerHTML = '<option value="">All</option>';

  for (let y = 2032; y >= 2020; y--) {
    const opt = document.createElement("option");
    opt.value = y;
    opt.textContent = y;
    sel.appendChild(opt);
  }
}

  //--- Autocomplete Setup ---
  function setupAutocomplete(inputId, listId) {
    const input = document.getElementById(inputId);
    const list = document.getElementById(listId);
    if (!input || !list) return;

    input.addEventListener("input", debounce(async () => {
      const q = input.value.trim();
      if (q.length < 1) { list.innerHTML = ""; list.style.display = "none"; return; }
      try {
        const suggestions = await apiFetch("/api/autocomplete/assets?q=" + encodeURIComponent(q));
        if (suggestions.length === 0) { list.innerHTML = ""; list.style.display = "none"; return; }
        list.innerHTML = suggestions.map(s => `<li class="autocomplete-item">${s}</li>`).join("");
        list.style.display = "block";
        // Position the dropdown: flip above if near bottom (fix #3.9)
        positionAutocomplete(input, list);
      } catch(e) {
        list.innerHTML = ""; list.style.display = "none";
      }
    }, 200));

    list.addEventListener("click", async (e) => {
      if (e.target.classList.contains("autocomplete-item")) {
        input.value = e.target.textContent;
        list.innerHTML = "";
        list.style.display = "none";
        try {
          const tickerData = await apiFetch("/api/ticker-for-asset?name=" + encodeURIComponent(input.value));
          if (tickerData.ticker) {
            const tickerInputId = inputId === "edit-name" ? "edit-ticker" : "add-ticker";
            const tickerEl = document.getElementById(tickerInputId);
            if (tickerEl) tickerEl.value = tickerData.ticker;
          }
        } catch(e) {}
      }
    });

    document.addEventListener("click", (e) => {
      if (!input.contains(e.target) && !list.contains(e.target)) {
        list.style.display = "none";
      }
    });
  }

  // Flip autocomplete above input if near viewport bottom (fix #3.9)
  function positionAutocomplete(input, list) {
    const rect = input.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    if (spaceBelow < 220 && spaceAbove > spaceBelow) {
      list.style.top = "auto";
      list.style.bottom = "100%";
      list.style.marginBottom = "4px";
      list.style.marginTop = "0";
    } else {
      list.style.top = "100%";
      list.style.bottom = "auto";
      list.style.marginTop = "4px";
      list.style.marginBottom = "0";
    }
  }

  function setupTxnTypeToggle() {
    const addTxnSelect = document.getElementById("add-txn-type");
    const editTxnSelect = document.getElementById("edit-txn-type");
    const tickerLabel = document.getElementById("ticker-label");
    const editTickerLabel = document.getElementById("edit-ticker-label");
    const tickerHint = document.getElementById("ticker-hint");
    const editTickerHint = document.getElementById("edit-ticker-hint");

    function updateAddLabels() {
      const isSell = addTxnSelect.value === "sell";
      const priceLabel = document.getElementById("add-buy-price-label");
      const qtyLabel = document.getElementById("add-quantity-label");
      const investedLabel = document.getElementById("add-invested-label");
      const investedHint = document.getElementById("add-invested-hint");
      const buyPriceInput = document.getElementById("add-buy-price");
      const qtyInput = document.getElementById("add-quantity");
      const investedInput = document.getElementById("add-invested");
      const tickerLabelText = document.getElementById("ticker-label-text");
      if (priceLabel) priceLabel.textContent = isSell ? "Sell Price (per unit)" : "Buy Price (per unit)";
      if (qtyLabel) qtyLabel.textContent = isSell ? "Quantity Sold" : "Quantity";
      if (investedLabel) investedLabel.textContent = isSell ? "Proceeds" : "Amount Invested";
      if (investedHint) investedHint.classList.toggle("hidden", !isSell);
      if (buyPriceInput) buyPriceInput.placeholder = isSell ? "e.g. 88.06" : "e.g. 48.60";
      if (qtyInput) qtyInput.placeholder = isSell ? "e.g. 1820.905" : "e.g. 100";
      if (investedInput) investedInput.placeholder = isSell ? "e.g. 160351" : "e.g. 50000";
      if (tickerLabelText) tickerLabelText.textContent = isSell ? "Ticker (Yahoo) — optional" : "Ticker (Yahoo)";
      if (tickerHint) tickerHint.classList.toggle("hidden", !isSell);
      const addTickerInput = document.getElementById("add-ticker");
      if (addTickerInput) addTickerInput.placeholder = isSell ? "Yahoo ticker (optional for sells)" : "e.g. RELIANCE.NS, TSLA, BTC-INR";
      // Keep ticker visible for sells now (optional) — blank asset name is enough for FIFO
      if (tickerLabel) tickerLabel.style.display = "";
      if (typeof window._updateInvestedBaseLabels === "function") window._updateInvestedBaseLabels();
    }
    function updateEditLabels() {
      if (!editTxnSelect) return;
      const isSell = editTxnSelect.value === "sell";
      const priceLabel = document.getElementById("edit-buy-price-label");
      const qtyLabel = document.getElementById("edit-quantity-label");
      const investedLabel = document.getElementById("edit-invested-label");
      const investedHint = document.getElementById("edit-invested-hint");
      if (priceLabel) priceLabel.textContent = isSell ? "Sell Price (per unit)" : "Buy Price (per unit)";
      if (qtyLabel) qtyLabel.textContent = isSell ? "Quantity Sold" : "Quantity";
      if (investedLabel) investedLabel.textContent = isSell ? "Proceeds" : "Amount Invested";
      if (investedHint) investedHint.classList.toggle("hidden", !isSell);
      // Ticker is optional for sells — hint explains, field stays visible
      if (editTickerHint) editTickerHint.classList.toggle("hidden", !isSell);
      // Also update placeholder for edit ticker
      const editTickerInput = document.getElementById("edit-ticker");
      if (editTickerInput) editTickerInput.placeholder = isSell ? "Yahoo ticker (optional for sells)" : "Yahoo ticker";
      if (typeof window._updateInvestedBaseLabels === "function") window._updateInvestedBaseLabels();
    }
    if (addTxnSelect) {
      addTxnSelect.addEventListener("change", updateAddLabels);
      updateAddLabels();
    }
    if (editTxnSelect) {
      editTxnSelect.addEventListener("change", updateEditLabels);
      updateEditLabels();
    }
    // Expose for modal open to resync
    window._updateEditTxnLabels = updateEditLabels;
    window._updateAddTxnLabels = updateAddLabels;
  }

  function setupCurrencyToggleForInvestedBase() {
    const addCurrencySelect = document.getElementById("add-currency");
    const addInvestedBaseLabel = document.getElementById("add-invested-base-label");
    const addInvestedBaseCurrency = document.getElementById("add-invested-base-currency");
    const addInvestedBaseLabelText = document.getElementById("add-invested-base-label-text");
    const addInvestedBaseHint = document.getElementById("add-invested-base-hint");
    const addInvestedBaseInput = document.getElementById("add-invested-base");

    function updateAddInvestedBase() {
      if (!currencyConfigured) { addInvestedBaseLabel.style.display = "none"; return; }
      const selectedCurrency = addCurrencySelect.value;
      const defaultCur = baseCurrency;
      const addTxnSelect = document.getElementById("add-txn-type");
      const isSell = addTxnSelect && addTxnSelect.value === "sell";
      if (selectedCurrency && selectedCurrency !== defaultCur) {
        addInvestedBaseCurrency.textContent = defaultCur;
        if (addInvestedBaseLabelText) {
          // Preserve inner currency span, update outer text
          addInvestedBaseLabelText.childNodes[0].textContent = isSell ? "Proceeds received in " : "Invested in ";
        }
        if (addInvestedBaseInput) addInvestedBaseInput.placeholder = isSell ? `Actual amount credited in ${defaultCur}` : `Actual amount in your base currency`;
        if (addInvestedBaseHint) addInvestedBaseHint.textContent = isSell
          ? `Actual proceeds credited to you in ${defaultCur} for this sale (e.g. ${selectedCurrency} proceeds converted to ${defaultCur}). Leave blank to auto-convert at current rate.`
          : `The actual amount you spent in ${defaultCur} to make this investment (e.g. ${defaultCur} converted to ${selectedCurrency}).`;
        addInvestedBaseLabel.style.display = "";
      } else {
        addInvestedBaseLabel.style.display = "none";
      }
    }
    addCurrencySelect.addEventListener("change", updateAddInvestedBase);
    const addTxnForBase = document.getElementById("add-txn-type");
    if (addTxnForBase) addTxnForBase.addEventListener("change", updateAddInvestedBase);
    setTimeout(updateAddInvestedBase, 500);
    window._updateInvestedBaseLabels = updateAddInvestedBase;

    const editCurrencySelect = document.getElementById("edit-currency");
    const editInvestedBaseLabel = document.getElementById("edit-invested-base-label");
    const editInvestedBaseCurrency = document.getElementById("edit-invested-base-currency");
    const editInvestedBaseLabelText = document.getElementById("edit-invested-base-label-text");
    const editInvestedBaseHint = document.getElementById("edit-invested-base-hint");
    const editInvestedBaseInput = document.getElementById("edit-invested-base");

    function updateEditInvestedBase() {
      if (!currencyConfigured) { editInvestedBaseLabel.style.display = "none"; return; }
      const selectedCurrency = editCurrencySelect.value;
      const defaultCur = baseCurrency;
      const editTxnSelect = document.getElementById("edit-txn-type");
      const isSell = editTxnSelect && editTxnSelect.value === "sell";
      if (selectedCurrency && selectedCurrency !== defaultCur) {
        editInvestedBaseCurrency.textContent = defaultCur;
        if (editInvestedBaseLabelText) editInvestedBaseLabelText.childNodes[0].textContent = isSell ? "Proceeds received in " : "Invested in ";
        if (editInvestedBaseInput) editInvestedBaseInput.placeholder = isSell ? `Actual proceeds in ${defaultCur}` : `Actual amount in your base currency`;
        if (editInvestedBaseHint) editInvestedBaseHint.textContent = isSell
          ? `Actual proceeds credited to you in ${defaultCur} for this sale.`
          : `The actual amount you spent in ${defaultCur} to make this investment.`;
        editInvestedBaseLabel.style.display = "";
      } else {
        editInvestedBaseLabel.style.display = "none";
      }
    }
    editCurrencySelect.addEventListener("change", updateEditInvestedBase);
    const editTxnForBase = document.getElementById("edit-txn-type");
    if (editTxnForBase) editTxnForBase.addEventListener("change", updateEditInvestedBase);
    window._updateEditInvestedBaseLabels = updateEditInvestedBase;
  }

  //--- Dashboard Data Loader ---

  function getDashboardCache() {
    try {
      const raw = localStorage.getItem(DASHBOARD_CACHE_KEY);
      if (!raw) return null;
      const cached = JSON.parse(raw);
      if (Date.now() - cached.timestamp < DASHBOARD_CACHE_TTL) return cached.data;
    } catch(e) {}
    return null;
  }

  function setDashboardCache(summary, breakdown) {
    try {
      localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify({ data: { summary, breakdown }, timestamp: Date.now() }));
    } catch(e) {}
  }

  function renderDashboard(summary, breakdown) {
    const grid = document.getElementById("summary-grid");
    grid.innerHTML = "";

    altCurrency = summary.display_rate_currency;
    altRate = summary.display_rate;
    if (summary.default_currency) {
      baseCurrency = summary.default_currency;
      currencyConfigured = true;
    } else {
      baseCurrency = "";
      currencyConfigured = false;
    }

    if (currencyConfigured) {
      if (displayCurrency !== baseCurrency && displayCurrency !== altCurrency) {
        displayCurrency = baseCurrency;
      }
    } else {
      displayCurrency = "";
    }
    updateCurrencyToggleBtn();

    const curSym = currencyConfigured ? getCurrencySymbol(displayCurrency) : "";
    const hasRealized = summary.total.realized_gain != null || summary.total.unrealized_gain != null;
    const totalItems = hasRealized ? [
      { label: "Invested (Open)", value: toDisplayCurrency(summary.total.invested) },
      { label: "Current (Open)", value: toDisplayCurrency(summary.total.current_value) },
      { label: "Unrealized P&L", value: toDisplayCurrency(summary.total.unrealized_gain), isChange: true, rawInvested: toDisplayCurrency(summary.total.invested) },
      { label: "Realized P&L", value: toDisplayCurrency(summary.total.realized_gain), isChange: true, rawInvested: toDisplayCurrency(summary.total.invested + (summary.total.realized_gain||0)) },
      { label: "Total P&L", value: toDisplayCurrency(summary.total.gain_loss), isChange: true, rawInvested: toDisplayCurrency(summary.total.invested + (summary.total.realized_gain||0)) }
    ] : [
      { label: "Total Invested", value: toDisplayCurrency(summary.total.invested) },
      { label: "Current Value", value: toDisplayCurrency(summary.total.current_value) },
      { label: "Total P&L", value: toDisplayCurrency(summary.total.gain_loss), isChange: true, rawInvested: toDisplayCurrency(summary.total.invested) }
    ];

    // Day change card (only show if data is available)
    if (summary.total.day_change != null && summary.total.day_change !== 0) {
      totalItems.push({ label: "Day Change", value: toDisplayCurrency(summary.total.day_change), isDayChange: true, dayPct: summary.total.day_change_pct });
    }

    // Top gainer / loser today cards
    if (summary.top_gainer) {
      totalItems.push({ label: "Top Gainer Today", isMover: true, assetName: summary.top_gainer.name, pct: summary.top_gainer.pct });
    }
    if (summary.top_loser) {
      totalItems.push({ label: "Top Loser Today", isMover: true, assetName: summary.top_loser.name, pct: summary.top_loser.pct });
    }

    if (currencyConfigured && altRate && altCurrency && altCurrency !== baseCurrency) {
      totalItems.push({ label: `${altCurrency}/${baseCurrency}`, value: altRate, isRate: true });
    }

    for (const item of totalItems) {
      const div = document.createElement("div");
      div.className = "summary-item";
      if (item.isChange) {
        const cls = item.value >= 0 ? "positive" : "negative";
        const arrow = item.value >= 0 ? "▲" : "▼";
        const pct = item.rawInvested ? ((item.value / item.rawInvested) * 100).toFixed(2) + "%" : "";
        div.innerHTML = `<div class="label">${item.label}</div>
                         <div class="value ${cls}">${curSym}${fmtWhole(Math.abs(item.value))}</div>
                         <div class="change ${cls}">${arrow} ${pct}</div>`;
      } else if (item.isDayChange) {
        const cls = item.value >= 0 ? "positive" : "negative";
        const arrow = item.value >= 0 ? "▲" : "▼";
        const pct = item.dayPct != null ? Math.abs(item.dayPct).toFixed(2) + "%" : "";
        div.innerHTML = `<div class="label">${item.label}</div>
                         <div class="value ${cls}">${curSym}${fmtWhole(Math.abs(item.value))}</div>
                         <div class="change ${cls}">${arrow} ${pct}</div>`;
      } else if (item.isMover) {
        const cls = item.pct >= 0 ? "positive" : "negative";
        const arrow = item.pct >= 0 ? "▲" : "▼";
        div.innerHTML = `<div class="label">${item.label}</div>
                         <div class="value summary-truncate">${item.assetName}</div>
                         <div class="change ${cls}">${arrow} ${Math.abs(item.pct).toFixed(2)}%</div>`;
      } else if (item.isRate) {
        div.innerHTML = `<div class="label">${item.label}</div>
                         <div class="value">${currencyConfigured ? getCurrencySymbol(baseCurrency) : ""}${Number(item.value).toFixed(2)}</div>`;
      } else {
        div.innerHTML = `<div class="label">${item.label}</div>
                         <div class="value">${curSym}${fmtWhole(item.value)}</div>`;
      }
      grid.appendChild(div);
    }

    // --- Render Category Doughnut ---
    const classLabels = Object.keys(summary.by_class);
    const classValues = classLabels.map(k => summary.by_class[k].current_value);
    const classColors = classLabels.map((label, index) =>
  getCategoryColor(label, index)
);
    const totalVal = classValues.reduce((s, v) => s + v, 0);

    if (classPieChart) classPieChart.destroy();
    const classPieCanvas = document.getElementById("class-pie");
    const classInvested = classLabels.map(k => toDisplayCurrency(summary.by_class[k].invested));
    classPieChart = new Chart(classPieCanvas, {
      type: "bar",
      data: {
        labels: classLabels,
        datasets: [
          { label: "Current Value", data: classValues.map(v => toDisplayCurrency(v)), backgroundColor: classColors.map(c => hexToRgba(c, 0.8)), borderRadius: 4, order: 2 },
          { label: "Invested", data: classInvested, type: "line", borderColor: "rgba(150,150,150,0.7)", backgroundColor: "rgba(150,150,150,0.3)", pointBackgroundColor: "rgba(150,150,150,0.9)", pointRadius: 4, borderWidth: 2, fill: false, indexAxis: "y", order: 1 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        indexAxis: "y",
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: false,
            external: function(context) {
              const { chart, tooltip } = context;
              const el = ensureChartTooltipEl();
              if (tooltip.opacity === 0 || !tooltip.dataPoints || !tooltip.dataPoints.length) { el.style.opacity = "0"; return; }
              const idx = tooltip.dataPoints[0].dataIndex;
              const label = escapeHtml(chart.data.labels[idx] || "");
              const curSym2 = currencyConfigured ? getCurrencySymbol(displayCurrency) : "";
              const val = classValues[idx] != null ? toDisplayCurrency(classValues[idx]) : 0;
              const inv = classInvested[idx] != null ? classInvested[idx] : 0;
              const pct = totalVal ? (classValues[idx] / totalVal * 100).toFixed(1) : 0;
              const col = classColors[idx] || "#888";
              const invCol = "rgba(150,150,150,0.9)";
              el.innerHTML = `<div style="font-weight:600;margin-bottom:5px;">${label}</div>`
                + `<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;"><span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${col};margin-right:6px;"></span><span style="color:var(--text-secondary);">Current (${pct}%)</span></span><span style="font-weight:600;">${escapeHtml(curSym2 + fmtCompact(val))}</span></div>`
                + `<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;"><span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${invCol};margin-right:6px;"></span><span style="color:var(--text-secondary);">Invested</span></span><span style="font-weight:600;">${escapeHtml(curSym2 + fmtCompact(inv))}</span></div>`;
              el.style.opacity = "1";
              positionChartTooltip(el, chart, tooltip);
            }
          }
        },
        scales: {
          x: { beginAtZero: true, ticks: { callback: (v) => { const s = currencyConfigured ? getCurrencySymbol(displayCurrency) : ""; return s + fmtCompact(v); }, font: { size: 9 } }, grid: { color: "rgba(0,0,0,0.05)" } },
          y: { grid: { display: false }, ticks: { font: { size: 10 } } }
        }
      }
    });

    // --- Load value trend + monthly chart + vintage ---
    loadValueTrend(currentTrendMonths);
    loadMonthlyChart(currentBarMonths);
    loadVintageChart(currentVintageMonths);
    renderPivotTable(breakdown);
  }

  async function loadDashboard() {
    const grid = document.getElementById("summary-grid");

    // Try instant render from cache
    const cached = getDashboardCache();
    if (cached) {
      renderDashboard(cached.summary, cached.breakdown);
      // Background refresh
      Promise.all([apiFetch("/api/summary"), apiFetch("/api/breakdown")])
        .then(([summary, breakdown]) => {
          setDashboardCache(summary, breakdown);
          renderDashboard(summary, breakdown);
        }).catch(() => {});
      return;
    }

    // No cache — show skeleton, fetch, render
    grid.innerHTML = `
      <div class="summary-item skeleton-item"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div>
      <div class="summary-item skeleton-item"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div>
      <div class="summary-item skeleton-item"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div>
      <div class="summary-item skeleton-item"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div>
    `;

    let summary, breakdown;
    try {
      [summary, breakdown] = await Promise.all([
        apiFetch("/api/summary"),
        apiFetch("/api/breakdown")
      ]);
    } catch (e) {
      grid.innerHTML = '<div class="summary-item"><div class="label">Error</div><div class="value">Failed to load dashboard</div></div>';
      return;
    }

    setDashboardCache(summary, breakdown);
    renderDashboard(summary, breakdown);
  }

  //--- Value Trend Chart ---
  async function loadValueTrend(months) {
    let data;
    try {
      data = await apiFetch("/api/monthly-investments?months=" + months);
    } catch(e) { return; }
    const curSym = currencyConfigured ? getCurrencySymbol(displayCurrency) : "";

    const labels = data.months.map(m => {
      const [y, mo] = m.month.split("-");
      return new Date(y, mo - 1).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
    });

    const cumulative = data.months.map(m => toDisplayCurrency(m.cumulative_invested));

    if (valueTrendChart) valueTrendChart.destroy();
    const trendCanvas = document.getElementById("value-trend-chart");
    valueTrendChart = new Chart(trendCanvas, {
      type: "line",
      data: {
        labels,
        datasets: [
          { label: "Invested", data: cumulative, borderColor: "#6366f1", backgroundColor: "rgba(99, 102, 241, 0.05)", borderWidth: 2, borderDash: [5, 3], pointRadius: 1, pointHoverRadius: 3, tension: 0.3, fill: true }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: false,
            external: function(context) {
              const { chart, tooltip } = context;
              const el = ensureChartTooltipEl();
              if (tooltip.opacity === 0 || !tooltip.dataPoints || !tooltip.dataPoints.length) { el.style.opacity = "0"; return; }
              const idx = tooltip.dataPoints[0].dataIndex;
              const title = escapeHtml(chart.data.labels[idx] || "");
              let rows = "";
              for (const dp of tooltip.dataPoints) {
                const ds = chart.data.datasets[dp.datasetIndex];
                const v = dp.raw;
                const col = ds.borderColor || ds.backgroundColor || "#888";
                rows += `<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;"><span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${col};margin-right:6px;"></span><span style="color:var(--text-secondary);">${escapeHtml(ds.label)}</span></span><span style="font-weight:600;">${escapeHtml(curSym + fmtCompact(v))}</span></div>`;
              }
              el.innerHTML = `<div style="font-weight:600;margin-bottom:5px;">${title}</div>${rows}`;
              el.style.opacity = "1";
              positionChartTooltip(el, chart, tooltip);
            }
          }
        },
        scales: {
          y: { beginAtZero: true, ticks: { callback: (v) => curSym + fmtCompact(v), font: { size: 9 } }, grid: { color: "rgba(0,0,0,0.05)" } },
          x: { grid: { display: false }, ticks: { font: { size: 8 }, maxRotation: 45, maxTicksLimit: 8 } }
        }
      }
    });
  }

  //--- Monthly Investments Bar Chart ---
  async function loadMonthlyChart(months) {
    let data;
    try {
      data = await apiFetch("/api/monthly-investments?months=" + months);
    } catch(e) { return; }
    const curSym = currencyConfigured ? getCurrencySymbol(displayCurrency) : "";

    const labels = data.months.map(m => {
      const [y, mo] = m.month.split("-");
      return new Date(y, mo - 1).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
    });

  
    const barDatasets = (data.classes || []).map((cls, i) => ({
      label: cls,
      data: data.months.map(m => toDisplayCurrency(m.by_class[cls] || 0)),
      backgroundColor: hexToRgba(getCategoryColor(cls, i), 0.8),
      borderRadius: i === (data.classes.length - 1) ? 4 : 0,
      stack: "invested"
    }));

    if (monthlyChart) monthlyChart.destroy();
    const monthlyCanvas = document.getElementById("monthly-chart");
    monthlyChart = new Chart(monthlyCanvas, {
      type: "bar",
      data: { labels, datasets: barDatasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: false,
            external: function(context) {
              const { chart, tooltip } = context;
              const el = ensureChartTooltipEl();
              if (tooltip.opacity === 0 || !tooltip.dataPoints || !tooltip.dataPoints.length) { el.style.opacity = "0"; return; }
              const idx = tooltip.dataPoints[0].dataIndex;
              const title = escapeHtml(chart.data.labels[idx] || "");
              let total = 0;
              let rows = "";
              for (const dp of tooltip.dataPoints) {
                const ds = chart.data.datasets[dp.datasetIndex];
                const v = Number(dp.raw) || 0;
                if (v <= 0) continue;
                total += v;
                const col = ds.backgroundColor || "#888";
                rows += `<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;"><span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${col};margin-right:6px;"></span><span style="color:var(--text-secondary);">${escapeHtml(ds.label)}</span></span><span style="font-weight:600;">${escapeHtml(curSym + fmtCompact(v))}</span></div>`;
              }
              el.innerHTML = `<div style="font-weight:600;margin-bottom:5px;">${title}</div>${rows}<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;border-top:1px solid var(--border-subtle);margin-top:6px;padding-top:5px;"><span style="color:var(--text-secondary);">Total</span><span style="font-weight:700;">${escapeHtml(curSym + fmtCompact(total))}</span></div>`;
              el.style.opacity = "1";
              positionChartTooltip(el, chart, tooltip);
            }
          }
        },
        scales: {
          y: { beginAtZero: true, stacked: true, ticks: { callback: (v) => curSym + fmtCompact(v), font: { size: 9 } }, grid: { color: "rgba(0,0,0,0.05)" } },
          x: { stacked: true, grid: { display: false }, ticks: { font: { size: 8 }, maxRotation: 45, maxTicksLimit: 8 } }
        }
      }
    });
  }

  //--- Vintage / Cohort Return Chart ---
  let vintageData = null;
  let currentVintageCategory = ""; // empty = All

  async function loadVintageChart(months) {
    try {
      vintageData = await apiFetch("/api/vintage-returns");
    } catch(e) { return; }

    if (!vintageData.months || vintageData.months.length === 0) return;

    // Render category filter buttons
    renderVintageFilters(vintageData.categories);
    renderVintageChartData(months);
  }

  function renderVintageFilters(categories) {
    const row = document.getElementById("vintage-filter-row");
    row.innerHTML = "";

    const allBtn = document.createElement("button");
    allBtn.className = "vintage-filter-btn" + (currentVintageCategory === "" ? " active" : "");
    allBtn.textContent = "All";
    allBtn.addEventListener("click", () => {
      currentVintageCategory = "";
      row.querySelectorAll(".vintage-filter-btn").forEach(b => b.classList.remove("active"));
      allBtn.classList.add("active");
      renderVintageChartData(currentVintageMonths);
    });
    row.appendChild(allBtn);

    for (const cls of categories) {
      const btn = document.createElement("button");
      btn.className = "vintage-filter-btn" + (currentVintageCategory === cls ? " active" : "");
      btn.textContent = cls;
      btn.addEventListener("click", () => {
        currentVintageCategory = cls;
        row.querySelectorAll(".vintage-filter-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        renderVintageChartData(currentVintageMonths);
      });
      row.appendChild(btn);
    }
  }

  function renderVintageChartData(months) {
    if (!vintageData || !vintageData.months) return;

    const allMonths = vintageData.months;
    let filtered;

    if (currentVintageCategory) {
      // Only include months that have data for this category
      filtered = allMonths
        .filter(m => m.by_class[currentVintageCategory] && m.by_class[currentVintageCategory].invested > 0)
        .map(m => ({
          month: m.month,
          invested: m.by_class[currentVintageCategory].invested,
          current_value: m.by_class[currentVintageCategory].current_value,
          pnl_pct: Math.round(m.by_class[currentVintageCategory].pnl_pct * 100) / 100
        }));
    } else {
      filtered = allMonths;
    }

    // Slice to requested range
    const sliced = (months && months > 0) ? filtered.slice(-months) : filtered;

    if (sliced.length === 0) {
      if (vintageChart) vintageChart.destroy();
      vintageChart = null;
      return;
    }

    const labels = sliced.map(m => {
      const [y, mo] = m.month.split("-");
      return new Date(y, mo - 1).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
    });
    const pnlValues = sliced.map(m => m.pnl_pct);

    const pointColors = pnlValues.map(v => v >= 0 ? "rgba(16, 185, 129, 0.8)" : "rgba(239, 68, 68, 0.8)");

    // Pick line color based on category
    const categoryIdx = currentVintageCategory ? vintageData.categories.indexOf(currentVintageCategory) : -1;
    const lineColor = currentVintageCategory ? getCategoryColor(currentVintageCategory, categoryIdx) : "#8b5cf6";

    if (vintageChart) vintageChart.destroy();
    const canvas = document.getElementById("vintage-chart");
    vintageChart = new Chart(canvas, {
      type: "line",
      data: {
        labels,
        datasets: [{
          label: currentVintageCategory || "All",
          data: pnlValues,
          borderColor: lineColor,
          backgroundColor: function(context) {
            const chart = context.chart;
            const { ctx, chartArea } = chart;
            if (!chartArea) return "rgba(139, 92, 246, 0.1)";
            const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
            gradient.addColorStop(0, lineColor + "4D"); // 30% opacity
            gradient.addColorStop(1, lineColor + "05"); // ~2% opacity
            return gradient;
          },
          borderWidth: 2.5,
          pointRadius: 2,
          pointHoverRadius: 5,
          pointBackgroundColor: pointColors,
          fill: true,
          tension: 0.3
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: false,
            external: function(context) {
              const { chart, tooltip } = context;
              const el = ensureChartTooltipEl();
              if (tooltip.opacity === 0 || !tooltip.dataPoints || !tooltip.dataPoints.length) { el.style.opacity = "0"; return; }
              const idx = tooltip.dataPoints[0].dataIndex;
              const m = sliced[idx];
              if (!m) return;
              const title = escapeHtml(chart.data.labels[idx] || "");
              const curSym2 = currencyConfigured ? getCurrencySymbol(displayCurrency) : "";
              const raw = tooltip.dataPoints[0].raw;
              const pnlStr = (raw >= 0 ? "+" : "") + Number(raw).toFixed(2) + "%";
              const invStr = curSym2 + fmtCompact(toDisplayCurrency(m.invested));
              const valStr = curSym2 + fmtCompact(toDisplayCurrency(m.current_value));
              const lineCol = lineColor || "#8b5cf6";
              el.innerHTML = `<div style="font-weight:600;margin-bottom:5px;">${title}</div>`
                + `<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;"><span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${lineCol};margin-right:6px;"></span><span style="color:var(--text-secondary);">P&L</span></span><span style="font-weight:600;">${escapeHtml(pnlStr)}</span></div>`
                + `<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;"><span style="color:var(--text-secondary);">Invested</span><span style="font-weight:600;">${escapeHtml(invStr)}</span></div>`
                + `<div style="display:flex;justify-content:space-between;align-items:center;gap:16px;"><span style="color:var(--text-secondary);">Value</span><span style="font-weight:600;">${escapeHtml(valStr)}</span></div>`;
              el.style.opacity = "1";
              positionChartTooltip(el, chart, tooltip);
            }
          }
        },
        scales: {
          y: {
            ticks: { callback: (v) => v.toFixed(0) + "%", font: { size: 9 } },
            grid: { color: "rgba(0,0,0,0.05)" }
          },
          x: {
            grid: { display: false },
            ticks: { font: { size: 8 }, maxRotation: 45, maxTicksLimit: 10 }
          }
        }
      }
    });
  }

  //--- Range Buttons Setup ---
  let currentBarMonths = 12;
  let currentTrendMonths = 12;
  let currentVintageMonths = 0; // default All

  document.querySelectorAll(".range-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".range-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentBarMonths = Number(btn.dataset.months);
      loadMonthlyChart(currentBarMonths);
    });
  });

  document.querySelectorAll(".range-btn-trend").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".range-btn-trend").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentTrendMonths = Number(btn.dataset.months);
      loadValueTrend(currentTrendMonths);
    });
  });

  document.querySelectorAll(".range-btn-vintage").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".range-btn-vintage").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentVintageMonths = Number(btn.dataset.months);
      loadVintageChart(currentVintageMonths);
    });
  });


  //--- XIRR Calculation (annualized return accounting for cash flow timing) ---
  /**
   * Calculate XIRR (Extended Internal Rate of Return) using Newton-Raphson method
   * with bisection fallback for robustness.
   *
   * Concept: XIRR finds the rate r where the net present value (NPV) of all cash flows
   * equals zero. Each cash flow is discounted to today using (1+r)^(days/365).
   *
   * @param {Array<{date: Date, amount: number}>} cashFlows - Array of cash flows.
   *   Negative amounts = money invested (outflow). Positive = money received (inflow).
   *   The final cash flow should be today's portfolio value (positive).
   * @param {Object} [options]
   * @param {number} [options.guess=0.1] - Initial guess for the rate (10%).
   * @param {number} [options.maxIterations=100] - Max Newton-Raphson iterations.
   * @param {number} [options.tolerance=1e-7] - Convergence tolerance.
   * @returns {number|null} Annualized rate as a decimal (e.g. 0.12 = 12%), or null if cannot compute.
   */
  function calculateXIRR(cashFlows, options = {}) {
    const { guess = 0.1, maxIterations = 100, tolerance = 1e-7 } = options;

    // --- Edge case: invalid or insufficient data ---
    if (!cashFlows || cashFlows.length === 0) return null;

    const today = new Date();
    const TODAY_MS = today.getTime();

    // Filter out zero-amount cash flows (they contribute nothing)
    const flows = cashFlows.filter(cf => cf && cf.amount !== 0);
    if (flows.length === 0) return null;

    // Check there's at least one positive and one negative cash flow
    const hasPositive = flows.some(cf => cf.amount > 0);
    const hasNegative = flows.some(cf => cf.amount < 0);
    if (!hasPositive || !hasNegative) return null;

    // Sort by date ascending (oldest first) to ensure proper time weighting
    flows.sort((a, b) => a.date.getTime() - b.date.getTime());

    // Convert dates to fractional years from first cash flow
    // Use actual days / 365.25 for accurate fractional year calculation
    const firstDateMs = flows[0].date.getTime();

    /** Convert a Date to fractional years since the first cash flow */
    function yearsFromStart(date) {
      return (date.getTime() - firstDateMs) / (365.25 * 24 * 60 * 60 * 1000);
    }

    // Precompute year offsets for each cash flow
    const yearOffsets = flows.map(cf => yearsFromStart(cf.date));
    const amounts = flows.map(cf => cf.amount);

    // --- Newton-Raphson solver ---
    function npv(rate) {
      // NPV = sum(amount_i / (1 + rate)^yearOffset_i)
      let result = 0;
      for (let i = 0; i < amounts.length; i++) {
        result += amounts[i] / Math.pow(1 + rate, yearOffsets[i]);
      }
      return result;
    }

    function npvDerivative(rate) {
      // dNPV/drate = sum(-yearOffset_i * amount_i / (1+rate)^(yearOffset_i+1))
      let result = 0;
      for (let i = 0; i < amounts.length; i++) {
        result -= yearOffsets[i] * amounts[i] / Math.pow(1 + rate, yearOffsets[i] + 1);
      }
      return result;
    }

    // --- Single transaction: fallback to simple CAGR ---
    // If there's only one buy and we have its current value, compute CAGR directly
    // This happens when an asset has only one buy transaction
    const buyFlows = flows.filter(cf => cf.amount < 0);
    const positiveFlows = flows.filter(cf => cf.amount > 0);
    if (buyFlows.length === 1 && positiveFlows.length === 1) {
      const buyAmount = -buyFlows[0].amount; // positive invested amount
      const currentValue = positiveFlows[0].amount;
      if (buyAmount <= 0 || currentValue <= 0) return null;
      const yearsHeld = yearsFromStart(positiveFlows[0].date);
      if (yearsHeld <= 0) return null; // too recent, can't annualize
      // CAGR = (currentValue / invested)^(1/years) - 1
      return Math.pow(currentValue / buyAmount, 1 / yearsHeld) - 1;
    }

    // --- Newton-Raphson iteration ---
    let rate = guess;
    for (let iter = 0; iter < maxIterations; iter++) {
      const f = npv(rate);
      // Check convergence
      if (Math.abs(f) < tolerance) {
        return rate;
      }

      const fPrime = npvDerivative(rate);

      // If derivative is near zero, Newton-Raphson may diverge; fall back to bisection
      if (Math.abs(fPrime) < 1e-12) {
        break;
      }

      // Newton step
      const newRate = rate - f / fPrime;

      // If rate goes out of realistic bounds (-99% to 1000%), switch to bisection
      if (newRate < -0.99 || newRate > 10) {
        break;
      }

      rate = newRate;
    }

    // --- Bisection method fallback (more robust for difficult cases) ---
    // XIRR should be between -99% and 1000% for realistic investments
    let low = -0.99;
    let high = 10.0;
    let fLow = npv(low);
    let fHigh = npv(high);

    // Ensure we bracket the root (fLow and fHigh have opposite signs)
    if (fLow * fHigh > 0) {
      // If both same sign, try expanding the search
      // Try a narrower range first (more common for reasonable returns)
      low = -0.5;
      high = 2.0;
      fLow = npv(low);
      fHigh = npv(high);
      if (fLow * fHigh > 0) {
        // Still can't bracket — return null
        return null;
      }
    }

    // Bisection
    for (let iter = 0; iter < 200; iter++) {
      const mid = (low + high) / 2;
      const fMid = npv(mid);

      if (Math.abs(fMid) < tolerance || (high - low) / 2 < tolerance) {
        return mid;
      }

      if (fMid * fLow < 0) {
        high = mid;
        fHigh = fMid;
      } else {
        low = mid;
        fLow = fMid;
      }
    }

    // Return best estimate after iterations
    return (low + high) / 2;
  }

  /** Build cash flows for an asset and compute its XIRR.
   *  @param {Array<{date: string, amount: number}>} transactions - Buy transactions (amount is negative = outflow)
   *  @param {number} currentValue - Current total value of this asset (positive = inflow)
   *  @returns {number|null} XIRR as decimal, or null if not computable
   */
  function computeAssetXIRR(transactions, currentValue) {
    if (!transactions || transactions.length === 0) return null;

    const today = new Date();

    // Build cash flow array from all transactions (buys = negative, sells = positive)
    const cashFlows = transactions.map(tx => ({
      date: new Date(tx.date + 'T00:00:00'),   // parse YYYY-MM-DD as local date
      amount: tx.amount                          // buys negative, sells positive from server
    }));

    // If position is still held (currentValue > 0), add today's value as the terminal cash flow
    // If fully exited (currentValue <= 0), XIRR is computed purely from buy/sell cash flows
    if (currentValue > 0) {
      cashFlows.push({
        date: today,
        amount: currentValue
      });
    }

    return calculateXIRR(cashFlows);
  }

  //--- Pivot Table Breakdown ---
  function renderPivotTable(breakdown) {
    const pivotBody = document.getElementById("pivot-rows");
    const pivotFooter = document.getElementById("pivot-footer");
    const pivotMobileCards = document.getElementById("pivot-mobile-cards");
    pivotBody.innerHTML = ""; pivotFooter.innerHTML = "";

    let grandInvested = 0, grandValue = 0;
    let pivotMobileHTML = "";
    const curSym = currencyConfigured ? getCurrencySymbol(displayCurrency) : "";
    const defaultCur = baseCurrency || "";

    let hasForeignCurrency = false;
    for (const cls of breakdown.classes) {
      for (const asset of cls.assets) {
        if (asset.currency && asset.currency !== defaultCur) { hasForeignCurrency = true; break; }
      }
    }

    const tooltipWrap = document.getElementById("pivot-fx-tooltip-wrap");
    if (tooltipWrap) {
      if (hasForeignCurrency && defaultCur) {
        document.getElementById("pivot-fx-tooltip-text").innerHTML = `Foreign currency investments are shown converted to ${defaultCur}. The invested amount reflects what you actually spent in ${defaultCur}. <br>To view original currency amounts, see the Holdings tab.`;
        tooltipWrap.style.display = "inline-block";
      } else {
        tooltipWrap.style.display = "none";
      }
    }

    // Pre-compute XIRR for each asset and collect category-level transactions
    const categoryTransactions = {}; // { categoryName: [transactions] }
    const assetXirrCache = {};       // { assetName: xirrValue }

    for (const cls of breakdown.classes) {
      categoryTransactions[cls.asset_class] = [];
      for (const asset of cls.assets) {
        // Compute asset-level XIRR
        const xirr = computeAssetXIRR(asset.transactions, asset.current_value);
        assetXirrCache[asset.name] = xirr;
        // Collect transactions for category-level XIRR
        if (asset.transactions && asset.transactions.length > 0) {
          categoryTransactions[cls.asset_class].push(...asset.transactions);
        }
      }
    }

    for (const cls of breakdown.classes) {
      grandInvested += cls.invested;
      grandValue += cls.current_value;

      const dInvested = toDisplayCurrency(cls.invested);
      const dValue = toDisplayCurrency(cls.current_value);
      const dGain = toDisplayCurrency(cls.gain_loss);
      const plPct = cls.invested > 0 ? ((cls.gain_loss / cls.invested) * 100).toFixed(2) : "0.00";
      const plClass = cls.gain_loss >= 0 ? "positive" : "negative";

      // Compute category-level XIRR
      const catXirr = computeAssetXIRR(categoryTransactions[cls.asset_class], cls.current_value);
      const catXirrStr = catXirr != null ? fmtPct(catXirr * 100) : "-";
      const catXirrClass = catXirr != null ? (catXirr >= 0 ? "positive" : "negative") : "";

      const parentTr = document.createElement("tr");
      parentTr.className = "pivot-parent";
      parentTr.dataset.class = cls.asset_class;
      parentTr.innerHTML = `
        <td class="pivot-parent-cell">
          ${cls.asset_class}
        </td>
        <td class="col-amount">-</td>
        <td class="col-amount">${curSym}${fmtCompact(dInvested)}</td>
        <td class="col-amount">-</td>
        <td class="col-amount">${curSym}${fmtCompact(dValue)}</td>
        <td class="col-amount">-</td>
        <td class="col-amount ${plClass}">${curSym}${fmtCompact(dGain)}</td>
        <td class="col-amount ${plClass}">${plPct}%</td>
        <td class="col-amount ${catXirrClass}">${catXirrStr}</td>
      `;
      pivotBody.appendChild(parentTr);

      const assetCount = cls.assets.length;
      let assetCardsHTML = "";

      for (const asset of cls.assets) {
        const adInvested = toDisplayCurrency(asset.invested);
        const adValue = toDisplayCurrency(asset.current_value);
        const adGain = toDisplayCurrency(asset.gain_loss);
        const adPrice = asset.current_price ? toDisplayCurrency(asset.current_price) : null;
        const aPlPct = asset.invested > 0 ? ((asset.gain_loss / asset.invested) * 100).toFixed(2) : "0.00";
        const aPlClass = asset.gain_loss >= 0 ? "positive" : "negative";
        const curPriceStr = adPrice ? curSym + fmtCompact(adPrice) : "-";

        // Day change %
        let dayChgStr = "-";
        if (asset.day_change_pct != null) {
          const dayPct = Number(asset.day_change_pct).toFixed(2);
          const dayClass = asset.day_change_pct >= 0 ? "positive" : "negative";
          const dayArrow = asset.day_change_pct >= 0 ? "▲" : "▼";
          dayChgStr = `<span class="${dayClass}">${dayArrow} ${Math.abs(dayPct)}%</span>`;
        }

        // Asset-level XIRR
        const assetXirr = assetXirrCache[asset.name];
        const assetXirrStr = assetXirr != null ? fmtPct(assetXirr * 100) : "-";
        const assetXirrClass = assetXirr != null ? (assetXirr >= 0 ? "positive" : "negative") : "";

        const childTr = document.createElement("tr");
        childTr.className = "pivot-child";
        childTr.dataset.parentClass = cls.asset_class;
        childTr.innerHTML = `
          <td class="pivot-child-cell">${asset.name} <span class="pivot-asset-type">${asset.asset_type || ""}</span></td>
          <td class="col-amount">${fmtUnits(asset.units)}</td>
          <td class="col-amount">${curSym}${fmtCompact(adInvested)}</td>
          <td class="col-amount">${curPriceStr}</td>
          <td class="col-amount">${curSym}${fmtCompact(adValue)}</td>
          <td class="col-amount">${dayChgStr}</td>
          <td class="col-amount ${aPlClass}">${curSym}${fmtCompact(adGain)}</td>
          <td class="col-amount ${aPlClass}">${aPlPct}%</td>
          <td class="col-amount ${assetXirrClass}">${assetXirrStr}</td>
        `;
        pivotBody.appendChild(childTr);

        const dayMeta = asset.day_change_pct != null ? `<div class="mdc-meta mdc-meta-day">Day: ${dayChgStr}</div>` : "";
        const avgBuyStr = asset.units ? curSym + fmtCompact(adInvested / Math.abs(asset.units)) : "-";
        assetCardsHTML += `
          <div class="mobile-data-card pivot-asset-card">
            <div class="mdc-main">
              <span class="mdc-title pivot-asset-title">
                <span class="mdc-name">${asset.name}</span>
                ${asset.asset_type ? `<span class="pivot-asset-type">${asset.asset_type}</span>` : ""}
              </span>
              <span class="mdc-stat-main">
                <span class="mdc-stat-value ${aPlClass}">${curSym}${fmtCompact(adGain)}</span>
                <span class="mdc-stat-sub ${aPlClass}">${aPlPct}%</span>
              </span>
            </div>
            ${dayMeta}
            <div class="mdc-divider"></div>
            <div class="mdc-grid">
              <div class="mdc-stat"><span class="mdc-label">Invested</span><span class="mdc-value">${curSym}${fmtCompact(adInvested)}</span></div>
              <div class="mdc-stat"><span class="mdc-label">Current Value</span><span class="mdc-value">${curSym}${fmtCompact(adValue)}</span></div>
              <div class="mdc-stat"><span class="mdc-label">Total Return</span><span class="mdc-value ${aPlClass}">${aPlPct}%</span></div>
              <div class="mdc-stat"><span class="mdc-label">XIRR</span><span class="mdc-value ${assetXirrClass}">${assetXirrStr}</span></div>
            </div>
            <div class="mdc-foot">${fmtUnits(asset.units)} units @ avg ${avgBuyStr} · Now ${curPriceStr}</div>
          </div>
        `;
      }

      pivotMobileHTML += `
        <div class="mobile-data-card pivot-cat-card">
          <button type="button" class="pivot-cat-toggle" aria-expanded="false">
            <span class="pivot-cat-main">
              <span class="mdc-name">${cls.asset_class}</span>
              <span class="mdc-stat-main">
                <span class="mdc-stat-value ${plClass}">${curSym}${fmtCompact(dGain)}</span>
                <span class="mdc-stat-sub ${plClass}">${plPct}%</span>
              </span>
              <span class="pivot-cat-chevron" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
              </span>
            </span>
            <span class="pivot-cat-meta">${assetCount} asset${assetCount === 1 ? "" : "s"}${hasForeignCurrency && defaultCur ? ` · in ${defaultCur}` : ""}</span>
          </button>
          <div class="mdc-divider"></div>
          <div class="mdc-grid">
            <div class="mdc-stat"><span class="mdc-label">Invested</span><span class="mdc-value">${curSym}${fmtCompact(dInvested)}</span></div>
            <div class="mdc-stat"><span class="mdc-label">Current Value</span><span class="mdc-value">${curSym}${fmtCompact(dValue)}</span></div>
            <div class="mdc-stat"><span class="mdc-label">Return</span><span class="mdc-value ${plClass}">${plPct}%</span></div>
            <div class="mdc-stat"><span class="mdc-label">XIRR</span><span class="mdc-value ${catXirrClass}">${catXirrStr}</span></div>
          </div>
          <div class="pivot-asset-list">
            <div class="pivot-asset-list-inner">
              ${assetCardsHTML}
            </div>
          </div>
        </div>
      `;

    }

    const grandPl = grandValue - grandInvested;
    const grandPct = grandInvested > 0 ? ((grandPl / grandInvested) * 100).toFixed(2) : "0.00";
    const grandPlClass = grandPl >= 0 ? "positive" : "negative";

    // Compute portfolio-level XIRR: collect all transactions across all categories
    const allTransactions = [];
    for (const cls of breakdown.classes) {
      for (const asset of cls.assets) {
        if (asset.transactions && asset.transactions.length > 0) {
          allTransactions.push(...asset.transactions);
        }
      }
    }
    const totalXirr = computeAssetXIRR(allTransactions, grandValue);
    const totalXirrStr = totalXirr != null ? fmtPct(totalXirr * 100) : "-";
    const totalXirrClass = totalXirr != null ? (totalXirr >= 0 ? "positive" : "negative") : "";

    pivotMobileHTML += `
      <div class="mobile-data-card pivot-cat-card pivot-total-card">
        <div class="mdc-main">
          <span class="mdc-name">TOTAL</span>
          <span class="mdc-stat-main">
            <span class="mdc-stat-value ${grandPlClass}">${curSym}${fmtCompact(toDisplayCurrency(grandPl))}</span>
            <span class="mdc-stat-sub ${grandPlClass}">${grandPct}%</span>
          </span>
        </div>
        <div class="mdc-divider"></div>
        <div class="mdc-grid">
          <div class="mdc-stat"><span class="mdc-label">Invested</span><span class="mdc-value">${curSym}${fmtCompact(toDisplayCurrency(grandInvested))}</span></div>
          <div class="mdc-stat"><span class="mdc-label">Current Value</span><span class="mdc-value">${curSym}${fmtCompact(toDisplayCurrency(grandValue))}</span></div>
          <div class="mdc-stat"><span class="mdc-label">Return</span><span class="mdc-value ${grandPlClass}">${grandPct}%</span></div>
          <div class="mdc-stat"><span class="mdc-label">XIRR</span><span class="mdc-value ${totalXirrClass}">${totalXirrStr}</span></div>
        </div>
      </div>
    `;

    pivotFooter.innerHTML = `
      <tr>
        <td><strong>TOTAL</strong></td>
        <td class="col-amount">-</td>
        <td class="col-amount"><strong>${curSym}${fmtCompact(toDisplayCurrency(grandInvested))}</strong></td>
        <td class="col-amount">-</td>
        <td class="col-amount"><strong>${curSym}${fmtCompact(toDisplayCurrency(grandValue))}</strong></td>
        <td class="col-amount">-</td>
        <td class="col-amount ${grandPlClass}"><strong>${curSym}${fmtCompact(toDisplayCurrency(grandPl))}</strong></td>
        <td class="col-amount ${grandPlClass}"><strong>${grandPct}%</strong></td>
        <td class="col-amount ${totalXirrClass}"><strong>${totalXirrStr}</strong></td>
      </tr>
    `;
    if (pivotMobileCards) pivotMobileCards.innerHTML = pivotMobileHTML;
  }

  //--- Holdings Data Management ---
  function updateBatchBar() {
    const bar = document.getElementById("batch-bar");
    const count = document.getElementById("batch-count");
    if (selectedIds.size > 0) {
      bar.classList.remove("batch-bar-hidden");
      count.textContent = selectedIds.size + " selected";
    } else {
      bar.classList.add("batch-bar-hidden");
    }
    const saBtn = document.getElementById("select-all-mobile-btn");
    if (saBtn) {
      const cards = document.querySelectorAll("#holdings-mobile-cards .holding-card");
      const visibleIds = [...cards].map(c => Number(c.dataset.id)).filter(Boolean);
      const allSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));
      saBtn.textContent = allSelected ? "Deselect All" : "Select All";
    }
  }

  function updateSelectAll() {
    const all = document.querySelectorAll(".row-check");
    const checked = document.querySelectorAll(".row-check:checked");
    const selectAll = document.getElementById("select-all");
    if(selectAll) {
      selectAll.checked = all.length > 0 && checked.length === all.length;
      selectAll.indeterminate = checked.length > 0 && checked.length < all.length;
    }
  }

  async function loadHoldings() {
    const search = document.getElementById("filter-search").value.trim();
    const year = document.getElementById("filter-year").value;
    const month = document.getElementById("filter-month").value;
    const assetClass = document.getElementById("filter-class").value;
    const broker = document.getElementById("filter-broker").value;
    const currency = document.getElementById("filter-currency").value;
    const txnType = document.getElementById("filter-txn-type") ? document.getElementById("filter-txn-type").value : "";

    const params = new URLSearchParams();

    if (search) params.set("name", search);
    if (year) params.set("year", year);
    if (month) params.set("month", month);
    if (assetClass) params.set("asset_class", assetClass);
    if (broker) params.set("broker", broker);
    if (currency) params.set("currency", currency);
    if (txnType) params.set("txn_type", txnType);

    let rows, rateData;
    try {
      // Fetch holdings and exchange rate in parallel, cache rate (fix #1.9)
      [rows, rateData] = await Promise.all([
        apiFetch("/api/holdings?" + params),
        cachedRateData || apiFetch("/api/exchange-rate")
      ]);
      cachedRateData = rateData;
    } catch(e) {
      toast("Failed to load holdings", "error");
      return;
    }

    const tbody = document.getElementById("holdings-rows");
    const mobileCards = document.getElementById("holdings-mobile-cards");
    tbody.innerHTML = "";

    let mobileCardsHTML = "";

    for (const r of rows) {

      const plClass = (r.gain_loss != null && r.gain_loss >= 0) ? "positive" : "negative";
      const checked = selectedIds.has(r.id) ? "checked" : "";
      const txnBadge = r.txn_type === "sell" ? '<span class="badge badge-sell">SELL</span>' : '<span class="badge badge-buy">BUY</span>';
      const hasNote = Boolean(r.notes && String(r.notes).trim());

      const tr = document.createElement("tr");
      tr.className = r.txn_type === "sell" ? "row-sell" : "";
      tr.innerHTML = `
        <td class="col-check"><input type="checkbox" class="row-check" data-id="${r.id}" ${checked} /></td>
        <td>${formatDate(r.date)}</td>
        <td>${txnBadge}</td>
        <td>${r.name}</td>
        <td><span class="badge badge-${r.asset_class.toLowerCase().replace(/\s+/g, '-')}">${r.asset_class}</span></td>
        <td>${r.broker || "-"}</td>
        <td>${r.currency}</td>
        <td class="col-amount">${fmt(r.buy_price, r.currency)}</td>
        <td class="col-amount">${fmtQty(Math.abs(r.quantity))}</td>
        <td class="col-amount">${fmt(r.invested_amount, r.currency)}</td>
        <td class="col-amount">${r.current_price ? fmt(r.current_price, r.currency) : "-"}</td>
        <td class="col-amount">${r.current_value != null ? fmt(r.current_value, r.currency) : "-"}</td>
        <td class="col-amount ${plClass}">${r.gain_loss != null ? fmt(r.gain_loss, r.currency) : "-"}</td>
        <td class="col-amount ${plClass}">${fmtPct(r.gain_loss_pct)}</td>
        <td class="col-actions">
          ${hasNote ? `<button class="action-btn notes-btn" data-id="${r.id}" title="View note" aria-label="View note" aria-expanded="false">${ICON.note}</button>` : `<button class="action-btn notes-empty notes-btn" data-id="${r.id}" title="No note" aria-label="No note" disabled>${ICON.noteEmpty}</button>`}
          <button class="action-btn copy-btn" data-id="${r.id}" title="Copy transaction">${ICON.copy}</button>
          <button class="action-btn edit-btn" data-id="${r.id}" title="Edit">${ICON.edit}</button>
          <button class="action-btn delete delete-btn" data-id="${r.id}" title="Delete">${ICON.delete}</button>
        </td>
      `;
      tbody.appendChild(tr);

      if (hasNote) {
        const noteRow = document.createElement("tr");
        noteRow.className = "note-expand-row";
        noteRow.dataset.noteFor = r.id;
        noteRow.hidden = true;
        noteRow.innerHTML = `
          <td colspan="15" class="note-expand-cell">
            <div class="note-expand-inner">
              <div class="note-expand-text">${escapeHtml(String(r.notes))}</div>
              <button type="button" class="note-edit-btn" data-id="${r.id}">Edit note</button>
            </div>
          </td>
        `;
        tbody.appendChild(noteRow);
      }

      const plStr = r.gain_loss != null ? fmt(r.gain_loss, r.currency) : "-";
      const plPctStr = r.gain_loss_pct != null ? fmtPct(r.gain_loss_pct) : "-";
      const buyPriceStr = fmt(r.buy_price, r.currency);
      const qtyPriceStr = `${fmtQty(Math.abs(r.quantity))} @ ${buyPriceStr}`;
      const curPriceStrH = r.current_price != null ? fmt(r.current_price, r.currency) : "-";
      mobileCardsHTML += `
        <div class="mobile-data-card holding-card" data-id="${r.id}">
          <div class="mdc-main">
            <span class="mdc-name">${r.name}</span>
            <span class="mdc-stat-main">
              <span class="mdc-stat-value ${plClass}">${plStr}</span>
              <span class="mdc-stat-sub ${plClass}">${plPctStr}</span>
            </span>
          </div>
          <div class="mdc-meta mdc-meta-top"><span class="mdc-meta-badges">${txnBadge} <span class="mdc-asset-class-badge">${r.asset_class}</span> · ${r.currency}</span></div>
          <div class="mdc-meta mdc-meta-sub">${formatDate(r.date)} · ${r.broker || "—"}</div>
          <div class="mdc-divider"></div>
          <div class="mdc-grid">
            <div class="mdc-stat"><span class="mdc-label">Invested</span><span class="mdc-value">${fmt(r.invested_amount, r.currency)}</span></div>
            <div class="mdc-stat"><span class="mdc-label">Current Value</span><span class="mdc-value">${r.current_value != null ? fmt(r.current_value, r.currency) : "-"}</span></div>
            <div class="mdc-stat"><span class="mdc-label">Qty @ Price</span><span class="mdc-value">${qtyPriceStr}</span></div>
            <div class="mdc-stat"><span class="mdc-label">Current Price</span><span class="mdc-value">${curPriceStrH}</span></div>
          </div>
          <div class="mdc-actions">
            ${hasNote ? `<button class="action-btn notes-btn" data-id="${r.id}" title="View note" aria-label="View note" aria-expanded="false">${ICON.note}</button>` : `<button class="action-btn notes-empty notes-btn" data-id="${r.id}" title="No note" aria-label="No note" disabled>${ICON.noteEmpty}</button>`}
            <button class="action-btn copy-btn" data-id="${r.id}" title="Copy transaction">${ICON.copy}</button>
            <button class="action-btn edit-btn" data-id="${r.id}" title="Edit">${ICON.edit}</button>
            <button class="action-btn delete delete-btn" data-id="${r.id}" title="Delete">${ICON.delete}</button>
          </div>
          ${hasNote ? `<div class="mdc-note" data-note-for="${r.id}" hidden><div class="mdc-note-text">${escapeHtml(String(r.notes))}</div><button type="button" class="note-edit-btn" data-id="${r.id}">Edit note</button></div>` : ""}
        </div>
      `;
    }

    if (mobileCards) mobileCards.innerHTML = mobileCardsHTML;
    syncHoldingCardSelection();

    // Delegated event listeners (fix #1.7 — no more inline onclick)
    document.querySelectorAll("#holdings-rows .row-check").forEach(cb => {
      cb.addEventListener("change", () => {
        const id = Number(cb.dataset.id);
        if (cb.checked) selectedIds.add(id); else selectedIds.delete(id);
        updateBatchBar();
        updateSelectAll();
      });
    });

    updateSelectAll();
    // Totals: FIFO open-only when txnType filter is All, signed net when Buy/Sell is filtered (hybrid)
    let totalInvested = 0, totalValue = 0;
    let closedRealizedHint = null;
    const txnFilterVal = document.getElementById("filter-txn-type") ? document.getElementById("filter-txn-type").value : "";
    if (txnFilterVal) {
      // Buy/Sell filtered: show signed net of filtered rows (old behaviour) — more intuitive for that view
      for (const r of rows) {
        const fx = r.currency === rateData.default_currency ? 1 : (rateData.rates[r.currency] || 1);
        totalInvested += (r.invested_base != null) ? r.invested_base : (r.invested_amount || 0) * fx;
        totalValue += (r.current_value || 0) * fx;
      }
    } else {
      // FIFO open-only totals (match /api/summary) — group by asset, consume sells, skip closed (netQty ~0)
      const EPSILON_QTY = 1e-6;
      const fxFor = (cur) => cur === rateData.default_currency ? 1 : (rateData.rates[cur] || 1);
      const groups = {};
      for (const r of rows) {
        if (!groups[r.name]) groups[r.name] = [];
        groups[r.name].push(r);
      }
      // Detect all-closed filtered set for hint
      let allClosed = rows.length > 0;
      for (const g of Object.values(groups)) {
        const netQty = g.reduce((s, r) => s + (r.quantity || 0), 0);
        if (Math.abs(netQty) >= EPSILON_QTY) { allClosed = false; break; }
      }
      for (const assetRows of Object.values(groups)) {
        const netQty = assetRows.reduce((s, r) => s + (r.quantity || 0), 0);
        if (Math.abs(netQty) < EPSILON_QTY) continue;
        assetRows.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
        const buyQueue = [];
        for (const r of assetRows) {
          if ((r.txn_type || 'buy') === 'buy' && (r.quantity || 0) > 0) {
            const fx = fxFor(r.currency);
            const totCost = r.invested_base != null ? r.invested_base : (r.invested_amount || 0) * fx;
            const qty = r.quantity;
            const cpu = qty !== 0 ? totCost / qty : 0;
            buyQueue.push({ remaining: qty, costPerUnit: cpu });
          }
        }
        const sells = assetRows.filter(r => (r.txn_type || 'buy') === 'sell');
        for (const s of sells) {
          let rem = Math.abs(s.quantity || 0);
          while (rem > EPSILON_QTY && buyQueue.length > 0) {
            const b = buyQueue[0];
            const take = Math.min(b.remaining, rem);
            b.remaining -= take;
            rem -= take;
            if (b.remaining <= EPSILON_QTY) buyQueue.shift();
          }
        }
        const remainingCost = buyQueue.reduce((sum, b) => sum + b.remaining * b.costPerUnit, 0);
        totalInvested += remainingCost;
        // Current value: netQty * price (prefer current_price, fallback buy_price) * fx
        let price = null; let cur = assetRows[0].currency || 'INR';
        for (const r of assetRows) {
          if (r.currency) cur = r.currency;
          if (r.current_price) price = r.current_price;
        }
        if (price == null) {
          for (const r of assetRows) if (r.buy_price) { price = r.buy_price; break; }
        }
        const fx = fxFor(cur);
        const curVal = price ? netQty * price * fx : assetRows.reduce((s, r) => s + ((r.current_value || 0) * fx), 0);
        totalValue += curVal;
      }
      if (allClosed && rows.length > 0) {
        // Sum realized gain for these closed assets
        try {
          const names = Object.keys(groups);
          const data = await apiFetch("/api/closed-positions");
          let sum = 0;
          for (const c of (data.closed || [])) {
            if (names.includes(c.name)) sum += c.realized_gain || 0;
          }
          // Fallback to lots if closed empty
          if (sum === 0 && data.lots) {
            for (const l of data.lots) if (names.includes(l.asset_name)) sum += l.gain || 0;
          }
          closedRealizedHint = sum;
        } catch(e) {}
      }
    }
    const pl = totalValue - totalInvested;
    const footerSym = currencyConfigured ? getCurrencySymbol(displayCurrency) : getCurrencySymbol(rateData.default_currency || baseCurrency || "INR");
    let footerText = `${rows.length} entr${rows.length===1?'y':'ies'} — Invested: ${footerSym}${fmtCompact(toDisplayCurrency(totalInvested))} | Current Value: ${footerSym}${fmtCompact(toDisplayCurrency(totalValue))} | P&L: ${footerSym}${fmtCompact(toDisplayCurrency(pl))}`;
    if (closedRealizedHint != null) {
      footerText += ` · Closed — see Closed tab (Realized ${footerSym}${fmtCompact(toDisplayCurrency(closedRealizedHint))})`;
    }
    // If filtered rows are single foreign currency, also show foreign totals for clarity
    if (rows.length > 0) {
      const firstCur = rows[0].currency;
      const allSame = firstCur && rows.every(r => r.currency === firstCur);
      const baseCur = rateData.default_currency || baseCurrency || "INR";
      if (allSame && firstCur !== baseCur) {
        let foreignInvested = 0, foreignValue = 0;
        for (const r of rows) {
          foreignInvested += r.invested_amount || 0;
          foreignValue += r.current_value || 0;
        }
        const foreignPL = foreignValue - foreignInvested;
        const foreignSym = getCurrencySymbol(firstCur);
        footerText += `  ·  (${firstCur}: Invested ${foreignSym}${fmtCompact(foreignInvested)} | Value ${foreignSym}${fmtCompact(foreignValue)} | P&L ${foreignSym}${fmtCompact(foreignPL)})`;
      }
    }
    document.getElementById("holdings-footer").textContent = footerText;
  }

  //--- Delegated click handlers for holdings table (fix #1.7) ---
  document.getElementById("holdings-rows").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.classList.contains("edit-btn")) editHolding(id);
    else if (btn.classList.contains("delete-btn")) deleteHolding(id);
    else if (btn.classList.contains("copy-btn")) copyHolding(id);
    else if (btn.classList.contains("notes-btn")) toggleNoteExpand(id);
    else if (btn.classList.contains("note-edit-btn")) viewNotes(id);
  });

  //--- Delegated click handlers for holdings mobile cards ---
  const holdingsMobileCardsEl = document.getElementById("holdings-mobile-cards");
  if (holdingsMobileCardsEl) {
    holdingsMobileCardsEl.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const id = Number(btn.dataset.id);
      if (btn.classList.contains("edit-btn")) editHolding(id);
      else if (btn.classList.contains("delete-btn")) deleteHolding(id);
      else if (btn.classList.contains("copy-btn")) copyHolding(id);
      else if (btn.classList.contains("notes-btn")) toggleNoteExpand(id);
      else if (btn.classList.contains("note-edit-btn")) viewNotes(id);
    });
  }

  //--- Pivot category card accordion (mobile) ---
  const pivotMobileCardsEl = document.getElementById("pivot-mobile-cards");
  if (pivotMobileCardsEl) {
    pivotMobileCardsEl.addEventListener("click", (e) => {
      const btn = e.target.closest(".pivot-cat-toggle");
      if (!btn) return;
      const card = btn.closest(".pivot-cat-card");
      if (!card) return;
      const isOpen = card.classList.contains("open");
      pivotMobileCardsEl.querySelectorAll(".pivot-cat-card.open").forEach(c => {
        c.classList.remove("open");
        const t = c.querySelector(".pivot-cat-toggle");
        if (t) t.setAttribute("aria-expanded", "false");
      });
      if (!isOpen) {
        card.classList.add("open");
        btn.setAttribute("aria-expanded", "true");
      }
    });
  }

  //--- Mobile holdings card selection (long-press toggles; taps toggle while batch bar is open) ---
  function syncHoldingCardSelection() {
    const container = document.getElementById("holdings-mobile-cards");
    if (!container) return;
    container.querySelectorAll(".holding-card").forEach(card => {
      card.classList.toggle("selected", selectedIds.has(Number(card.dataset.id)));
    });
  }

  const holdingsCardsEl = document.getElementById("holdings-mobile-cards");
  if (holdingsCardsEl) {
    const LONG_PRESS_DURATION = 500;
    const MOVE_THRESHOLD = 10;
    let longPressTimer = null;
    let longPressStartX = 0, longPressStartY = 0;
    let longPressFired = false;

    function toggleCardSelection(id, card) {
      if (selectedIds.has(id)) {
        selectedIds.delete(id);
        card.classList.remove("selected");
      } else {
        selectedIds.add(id);
        card.classList.add("selected");
      }
      updateBatchBar();
      updateSelectAll();
    }

    function cancelLongPress() {
      if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
    }

    holdingsCardsEl.addEventListener("touchstart", (e) => {
      const card = e.target.closest(".holding-card");
      if (!card) return;
      if (e.target.closest("button, a, input, select")) return;
      const t = e.touches[0];
      longPressStartX = t.clientX;
      longPressStartY = t.clientY;
      longPressFired = false;
      cancelLongPress();
      longPressTimer = setTimeout(() => {
        const id = Number(card.dataset.id);
        if (!id) return;
        longPressFired = true;
        toggleCardSelection(id, card);
        if (navigator.vibrate) navigator.vibrate(30);
      }, LONG_PRESS_DURATION);
    }, { passive: true });

    holdingsCardsEl.addEventListener("touchmove", (e) => {
      if (longPressTimer == null) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - longPressStartX) > MOVE_THRESHOLD ||
          Math.abs(t.clientY - longPressStartY) > MOVE_THRESHOLD) {
        cancelLongPress();
      }
    }, { passive: true });
    holdingsCardsEl.addEventListener("touchend", cancelLongPress, { passive: true });
    holdingsCardsEl.addEventListener("touchcancel", cancelLongPress, { passive: true });

    holdingsCardsEl.addEventListener("contextmenu", (e) => {
      if (e.target.closest(".holding-card")) e.preventDefault();
    });

    holdingsCardsEl.addEventListener("click", (e) => {
      if (longPressFired) { longPressFired = false; return; }
      const batchBar = document.getElementById("batch-bar");
      if (!batchBar || batchBar.classList.contains("batch-bar-hidden")) return;
      if (e.target.closest("button, a, input, select")) return;
      const card = e.target.closest(".holding-card");
      if (!card) return;
      const id = Number(card.dataset.id);
      if (id) toggleCardSelection(id, card);
    });
  }

  //--- Action Elements Setup ---
  document.getElementById("select-all").addEventListener("change", function() {
    const checked = this.checked;
    document.querySelectorAll(".row-check").forEach(cb => {
      cb.checked = checked;
      const id = Number(cb.dataset.id);
      if (checked) selectedIds.add(id); else selectedIds.delete(id);
    });
    updateBatchBar();
  });

  document.getElementById("batch-action").addEventListener("change", function() {
    const action = this.value;
    const valueSelect = document.getElementById("batch-value");
    if (action === "asset_class") {
      valueSelect.innerHTML = '<option value="">- Select Class -</option>';
      assetClasses.forEach(c => { valueSelect.innerHTML += `<option value="${c.name}">${c.name}</option>`; });
      valueSelect.classList.remove("batch-value-hidden");
    } else if (action === "asset_type") {
      valueSelect.innerHTML = '<option value="">- Select Type -</option>';
      assetTypes.forEach(t => { valueSelect.innerHTML += `<option value="${t.name}">${t.name}</option>`; });
      valueSelect.classList.remove("batch-value-hidden");
    } else if (action === "broker") {
      valueSelect.innerHTML = '<option value="">- Select Broker -</option>';
      brokers.forEach(b => { valueSelect.innerHTML += `<option value="${b.name}">${b.name}</option>`; });
      valueSelect.classList.remove("batch-value-hidden");
    } else {
      valueSelect.classList.add("batch-value-hidden");
    }
  });

  document.getElementById("batch-apply-btn").addEventListener("click", async function() {
    const btn = this;
    const action = document.getElementById("batch-action").value;
    const value = document.getElementById("batch-value").value;
    const ids = Array.from(selectedIds);

    if (ids.length === 0) { toast("No items selected", "error"); return; }
    if (!action) { toast("Select an action", "error"); return; }
    btnLoading(btn, true);

    if (action === "delete") {
      if (!await showConfirm(`Delete ${ids.length} selected holdings?`, "This cannot be undone.")) { btnLoading(btn, false); return; }
      try {
        const data = await apiFetch("/api/holdings/batch-delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
        toast(`Deleted ${data.deleted} holdings`, "success"); selectedIds.clear(); updateBatchBar(); loadHoldings();
      } catch(e) { toast(e.message || "Error", "error"); }
    } else if (action === "rename_asset") {
      try {
        const allRows = await apiFetch("/api/holdings");
        const selectedRows = allRows.filter(r => ids.includes(r.id));
        const uniqueNames = [...new Set(selectedRows.map(r => r.name))];
        if (uniqueNames.length > 1) { toast("Select entries of a single asset to rename.", "error"); btnLoading(btn, false); return; }
        btnLoading(btn, false);
        openRenameModal(uniqueNames[0]);
      } catch(e) { toast("Error loading data", "error"); }
      btnLoading(btn, false);
      return;
    } else {
      if (!value) { toast("Select a value", "error"); btnLoading(btn, false); return; }
      const updates = { [action]: value };
      try {
        const data = await apiFetch("/api/holdings/batch-update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, updates }) });
        toast(`Updated ${data.updated} holdings`, "success"); selectedIds.clear(); updateBatchBar(); loadHoldings();
      } catch(e) { toast(e.message || "Error", "error"); }
    }
    btnLoading(btn, false);
    document.getElementById("batch-action").value = "";
    document.getElementById("batch-value").classList.add("batch-value-hidden");
  });

  document.getElementById("batch-clear-btn").addEventListener("click", () => {
    selectedIds.clear();
    document.querySelectorAll(".row-check").forEach(cb => cb.checked = false);
    document.getElementById("select-all").checked = false;
    document.getElementById("select-all").indeterminate = false;
    updateBatchBar();
    syncHoldingCardSelection();
  });

  // Select All (mobile batch bar) — toggles all visible cards; label flips between Select All / Deselect All
  const selectAllMobileBtn = document.getElementById("select-all-mobile-btn");
  if (selectAllMobileBtn) {
    selectAllMobileBtn.addEventListener("click", () => {
      const cards = document.querySelectorAll("#holdings-mobile-cards .holding-card");
      const visibleIds = [...cards].map(c => Number(c.dataset.id)).filter(Boolean);
      const allSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));
      if (allSelected) {
        visibleIds.forEach(id => selectedIds.delete(id));
      } else {
        visibleIds.forEach(id => selectedIds.add(id));
      }
      syncHoldingCardSelection();
      updateBatchBar();
    });
  }

  //--- Custom Confirm Modal (fix #5.5 — replaces native confirm/prompt) ---
  function showConfirm(title, message) {
    return new Promise((resolve) => {
      const overlay = document.getElementById("confirm-modal");
      document.getElementById("confirm-modal-title").textContent = title;
      document.getElementById("confirm-modal-message").textContent = message || "";
      overlay.classList.add("open");
      const yesBtn = document.getElementById("confirm-modal-yes");
      const noBtn = document.getElementById("confirm-modal-no");
      function cleanup() { overlay.classList.remove("open"); yesBtn.removeEventListener("click", onYes); noBtn.removeEventListener("click", onNo); }
      function onYes() { cleanup(); resolve(true); }
      function onNo() { cleanup(); resolve(false); }
      yesBtn.addEventListener("click", onYes);
      noBtn.addEventListener("click", onNo);
    });
  }

  //--- Transaction Submission Form ---
  document.getElementById("add-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const txnType = document.getElementById("add-txn-type").value;
    const ticker = document.getElementById("add-ticker").value.trim();
    const name = document.getElementById("add-name").value.trim();
    const selectedCurrency = currencyConfigured ? document.getElementById("add-currency").value : "";

    const body = {
      date: document.getElementById("add-date").value,
      txn_type: txnType, name: name,
      asset_class: document.getElementById("add-asset-class").value,
      asset_type: document.getElementById("add-asset-type").value,
      broker: document.getElementById("add-broker").value,
      buy_price: document.getElementById("add-buy-price").value,
      quantity: document.getElementById("add-quantity").value,
      invested_amount: document.getElementById("add-invested").value,
      currency: selectedCurrency || baseCurrency, ticker: ticker,
      notes: document.getElementById("add-notes").value
    };

    if (currencyConfigured && selectedCurrency && selectedCurrency !== baseCurrency) {
      const investedBaseVal = document.getElementById("add-invested-base").value;
      if (investedBaseVal) body.invested_base = investedBaseVal;
    }

    try {
      await apiFetch("/api/holdings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      showMsg(document.getElementById("add-msg"), "Transaction added", "success");
      if (txnType === "buy" && !ticker) { toast("Tip: Add a ticker in Settings → Ticker Mapping for live price updates", "info"); }
      document.getElementById("add-form").reset();
      document.getElementById("add-date").value = localDateStr();
      if (currencyConfigured) document.getElementById("add-currency").value = baseCurrency;
      document.getElementById("add-invested-base-label").style.display = "none";
      cachedRateData = null; // Invalidate cached rate
      invalidateDashboardCache();
      loadHoldings();
    } catch(e) {
      showMsg(document.getElementById("add-msg"), e.message || "Error", "error");
    }
  });

  document.getElementById("add-form-clear").addEventListener("click", () => {
    document.getElementById("add-form").reset();
    document.getElementById("add-date").value = localDateStr();
    if (currencyConfigured) document.getElementById("add-currency").value = baseCurrency;
    document.getElementById("add-invested-base-label").style.display = "none";
    document.getElementById("add-msg").textContent = "";
  });

  //--- Filters Event Handling ---
  document.getElementById("filter-search").addEventListener("input", debounce(loadHoldings, 300));
  document.getElementById("filter-year").addEventListener("change", loadHoldings);
  document.getElementById("filter-month").addEventListener("change", loadHoldings);
  document.getElementById("filter-class").addEventListener("change", loadHoldings);
  document.getElementById("filter-broker").addEventListener("change", loadHoldings);
  document.getElementById("filter-currency").addEventListener("change", loadHoldings);
  const txnFilterEl = document.getElementById("filter-txn-type");
  if (txnFilterEl) txnFilterEl.addEventListener("change", loadHoldings);
  document.getElementById("filter-reset-btn").addEventListener("click", () => {
    document.getElementById("filter-search").value = "";
    const mobileSearchEl = document.getElementById("mobile-filter-search");
    if (mobileSearchEl) mobileSearchEl.value = "";
    document.getElementById("filter-year").value = "";
    document.getElementById("filter-month").value = "";
    document.getElementById("filter-class").value = "";
    document.getElementById("filter-broker").value = "";
    document.getElementById("filter-currency").value = "";
    const txnEl = document.getElementById("filter-txn-type");
    if (txnEl) txnEl.value = "";
    loadHoldings();
  });

  // Download CSV
  document.getElementById("download-csv-btn").addEventListener("click", async () => {
    let rows;
    try { rows = await apiFetch("/api/holdings"); } catch(e) { toast("Failed to fetch data", "error"); return; }
    if (!rows.length) { toast("No holdings to download.", "info"); return; }

    const headers = ["Date","Buy/Sell","Name","Category","Type","Broker","Currency","Price","Quantity","Invested","Invested (Base)","Current Price","Current Value","P&L","P&L %","Ticker","Notes"];
    const csvRows = [headers.join(",")];

    for (const r of rows) {
      const values = [
        r.date, r.txn_type || "buy",
        `"${(r.name || "").replace(/"/g, '""')}"`,
        `"${(r.asset_class || "").replace(/"/g, '""')}"`,
        `"${(r.asset_type || "").replace(/"/g, '""')}"`,
        `"${(r.broker || "").replace(/"/g, '""')}"`,
        r.currency || "", r.buy_price ?? "", r.quantity ?? "",
        r.invested_amount ?? "", r.invested_base ?? "",
        r.current_price ?? "", r.current_value ?? "",
        r.gain_loss != null ? r.gain_loss.toFixed(2) : "",
        r.gain_loss_pct != null ? r.gain_loss_pct.toFixed(2) : "",
        `"${(r.ticker || "").replace(/"/g, '""')}"`,
        `"${(r.notes || "").replace(/"/g, '""')}"`
      ];
      csvRows.push(values.join(","));
    }

    const blob = new Blob([csvRows.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `portfolio-holdings-${localDateStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  document.getElementById("new-txn-toggle").addEventListener("click", function() {
    const content = document.getElementById("new-txn-content");
    const isopen = content.style.display !== "none";
    content.style.display = isopen ? "none" : "block";
    this.classList.toggle("open", !isopen);
    this.textContent = isopen ? "+ New Transaction" : "✕ Close";
  });

  //--- Edit Modal Actions ---
  const editModal = document.getElementById("edit-modal");
  document.getElementById("edit-cancel").addEventListener("click", () => editModal.classList.remove("open"));

  async function editHolding(id) {
    let row;
    try {
      row = await apiFetch(`/api/holdings/${id}`);
    } catch(e) { toast("Failed to load holding", "error"); return; }

    document.getElementById("edit-id").value = id;
    document.getElementById("edit-date").value = row.date;
    document.getElementById("edit-txn-type").value = row.txn_type || "buy";
    document.getElementById("edit-name").value = row.name;
    document.getElementById("edit-asset-class").value = row.asset_class;
    document.getElementById("edit-asset-type").value = row.asset_type || "";
    document.getElementById("edit-broker").value = row.broker || "";
    document.getElementById("edit-buy-price").value = row.buy_price;
    document.getElementById("edit-quantity").value = Math.abs(row.quantity);
    document.getElementById("edit-invested").value = Math.abs(row.invested_amount);
    document.getElementById("edit-currency").value = row.currency;
    document.getElementById("edit-ticker").value = row.ticker || "";
    document.getElementById("edit-notes").value = row.notes || "";

    const editInvestedBaseLabel = document.getElementById("edit-invested-base-label");
    const editInvestedBaseCurrency = document.getElementById("edit-invested-base-currency");
    if (currencyConfigured && row.currency && row.currency !== baseCurrency) {
      editInvestedBaseCurrency.textContent = baseCurrency;
      editInvestedBaseLabel.style.display = "";
      document.getElementById("edit-invested-base").value = row.invested_base != null ? Math.abs(row.invested_base) : "";
    } else {
      editInvestedBaseLabel.style.display = "none";
      document.getElementById("edit-invested-base").value = "";
    }

    const editCurrencyLabel = document.getElementById("edit-currency").closest("label");
    if (editCurrencyLabel) editCurrencyLabel.style.display = currencyConfigured ? "" : "none";
    if (window._updateEditTxnLabels) window._updateEditTxnLabels();
    if (window._updateEditInvestedBaseLabels) window._updateEditInvestedBaseLabels();
    // Also ensure add-form invested base label synced if edit changed currency
    if (window._updateInvestedBaseLabels) window._updateInvestedBaseLabels();
    editModal.classList.add("open");
  }

  document.getElementById("edit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("edit-id").value;
    const selectedCurrency = currencyConfigured ? document.getElementById("edit-currency").value : "";

    const body = {
      date: document.getElementById("edit-date").value,
      txn_type: document.getElementById("edit-txn-type").value,
      name: document.getElementById("edit-name").value,
      asset_class: document.getElementById("edit-asset-class").value,
      asset_type: document.getElementById("edit-asset-type").value,
      broker: document.getElementById("edit-broker").value,
      buy_price: document.getElementById("edit-buy-price").value,
      quantity: document.getElementById("edit-quantity").value,
      invested_amount: document.getElementById("edit-invested").value,
      currency: selectedCurrency || baseCurrency,
      ticker: document.getElementById("edit-ticker").value,
      notes: document.getElementById("edit-notes").value
    };

    if (currencyConfigured && selectedCurrency && selectedCurrency !== baseCurrency) {
      const investedBaseVal = document.getElementById("edit-invested-base").value;
      if (investedBaseVal) body.invested_base = investedBaseVal;
    }

    try {
      await apiFetch(`/api/holdings/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      editModal.classList.remove("open");
      cachedRateData = null;
      invalidateDashboardCache();
      loadHoldings();
    } catch(e) { toast(e.message || "Error saving", "error"); }
  });

  async function deleteHolding(id) {
    if (!await showConfirm("Delete this holding?", "This action cannot be undone.")) return;
    try {
      await apiFetch(`/api/holdings/${id}`, { method: "DELETE" });
      loadHoldings();
    } catch(e) { toast("Error deleting", "error"); }
  }

  async function copyHolding(id) {
    if (!await showConfirm("Copy Transaction?", "This will create a duplicate of this transaction with today's date. All other details (name, price, quantity, etc.) will remain the same.")) return;
    try {
      await apiFetch(`/api/holdings/${id}/copy`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: localDateStr() }) });
      toast("Transaction copied", "success");
      invalidateDashboardCache();
      loadHoldings();
    } catch(e) { toast(e.message || "Error copying transaction", "error"); }
  }

  //--- Currency Header Toggle Actions ---
  document.getElementById("currency-toggle").addEventListener("click", (ev) => {
    const opt = ev.target.closest("[data-cur]");
    if (!opt) return;
    const next = opt.dataset.cur;
    if (next === displayCurrency) return; // tapping the active option does nothing
    displayCurrency = next;
    updateCurrencyToggleBtn();
    const active = document.querySelector("#currency-toggle [data-cur].on");
    if (active) active.focus();
    loadDashboard();
    cachedRateData = null;
    invalidateDashboardCache();
    loadHoldings();
  });

  let refreshing = false;

  async function refreshPrices() {
    if (refreshing) return false;
    const btn = document.getElementById("refresh-prices-btn");
    refreshing = true;
    if (btn) {
      btn.disabled = true;
      btn.classList.add("spinning");
    }
    try {
      const data = await apiFetch("/api/refresh-prices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: true }) });
      toast(`Updated ${data.updated} prices`, "success");
      cachedRateData = null;
      invalidateDashboardCache();
      localStorage.removeItem(WATCHLIST_CACHE_KEY);
      loadHoldings(); loadDashboard();
      if (currentTab === "watchlist") loadWatchlist();
      return true;
    } catch (e) {
      toast(e.message || "Refresh failed", "error");
      return false;
    } finally {
      refreshing = false;
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("spinning");
      }
    }
  }

  document.getElementById("refresh-prices-btn").addEventListener("click", refreshPrices);

  // ── Pull to Refresh (touch phones) ──
  // Desktop/web keeps the header refresh icon. Touch devices in the mobile
  // layout pull down at the top of the page; the same refreshPrices() runs.
  // The pill is fixed and the page itself is never transformed.
  const PULL_MEDIA = window.matchMedia("(max-width: 899px) and (pointer: coarse)");
  const PULL_THRESHOLD = 56;
  const PULL_MAX = 90;
  const PULL_RESISTANCE = 0.7;
  const PULL_MIN_SPIN = 500;
  const PULL_START_OFFSET = -36;

  let pullGesture = null;
  let pullBusy = false;

  function pullElements() {
    return {
      pill: document.getElementById("pull-refresh"),
      label: document.getElementById("pull-refresh-label"),
    };
  }

  function hidePullIndicator() {
    const { pill, label } = pullElements();
    if (!pill) return;
    pill.classList.remove("pulling", "armed", "refreshing");
    pill.style.opacity = "0";
    pill.style.transform = `translate(-50%, ${PULL_START_OFFSET}px)`;
    if (label) label.textContent = "Pull to refresh";
  }

  function paintPullIndicator(distance, gesture) {
    const { pill, label } = pullElements();
    if (!pill) return;
    const armed = distance >= PULL_THRESHOLD;
    pill.classList.add("pulling");
    pill.classList.remove("refreshing");
    pill.classList.toggle("armed", armed);
    pill.style.opacity = String(Math.min(1, distance / 48));
    pill.style.transform = `translate(-50%, ${PULL_START_OFFSET + distance}px)`;
    if (label && label.textContent !== (armed ? "Release to refresh" : "Pull to refresh")) {
      label.textContent = armed ? "Release to refresh" : "Pull to refresh";
    }
    if (gesture) gesture.armed = armed;
  }

  function pullPageTop() {
    return (window.scrollY || document.documentElement.scrollTop || 0) <= 0;
  }

  function pullOverlayOpen() {
    return !!document.querySelector(".modal-overlay.open, .mobile-form-overlay.open")
      || document.body.style.overflow === "hidden";
  }

  function pullAllowed() {
    if (!PULL_MEDIA.matches) return false;
    if (refreshing || pullBusy) return false;
    if (!pullPageTop()) return false;
    if (pullOverlayOpen()) return false;
    return true;
  }

  function onPullStart(event) {
    if (event.touches.length !== 1) return;
    if (!pullAllowed()) return;
    const touch = event.touches[0];
    pullGesture = {
      id: touch.identifier,
      startX: touch.clientX,
      startY: touch.clientY,
      distance: 0,
      armed: false,
      mode: null,
    };
  }

  function onPullMove(event) {
    const gesture = pullGesture;
    if (!gesture) return;
    if (event.touches.length > 1) {
      pullGesture = null;
      hidePullIndicator();
      return;
    }
    const touch = Array.from(event.touches).find((item) => item.identifier === gesture.id);
    if (!touch) return;

    const dx = touch.clientX - gesture.startX;
    const dy = touch.clientY - gesture.startY;

    if (!gesture.mode) {
      // Let horizontal swipes and upward scrolls behave normally.
      if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
        pullGesture = null;
        return;
      }
      if (dy < -6) {
        pullGesture = null;
        return;
      }
      if (dy <= 6) return;
      gesture.mode = "pull";
    }

    if (!pullPageTop()) {
      pullGesture = null;
      hidePullIndicator();
      return;
    }

    if (event.cancelable) event.preventDefault();
    gesture.distance = Math.max(0, Math.min(PULL_MAX, dy * PULL_RESISTANCE));
    paintPullIndicator(gesture.distance, gesture);
  }

  function onPullEnd() {
    const gesture = pullGesture;
    if (!gesture) return;
    pullGesture = null;
    if (gesture.mode !== "pull") return;
    if (gesture.distance >= PULL_THRESHOLD) {
      runPullRefresh();
    } else {
      hidePullIndicator();
    }
  }

  function onPullCancel() {
    if (!pullGesture) return;
    pullGesture = null;
    hidePullIndicator();
  }

  async function runPullRefresh() {
    const { pill, label } = pullElements();
    if (!pill) return;
    pullBusy = true;
    pill.classList.remove("pulling");
    pill.classList.add("armed", "refreshing");
    pill.style.opacity = "1";
    pill.style.transform = `translate(-50%, ${PULL_START_OFFSET + PULL_THRESHOLD}px)`;
    if (label) label.textContent = "Refreshing\u2026";

    const startedAt = Date.now();
    await refreshPrices();
    const remaining = PULL_MIN_SPIN - (Date.now() - startedAt);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));

    hidePullIndicator();
    pullBusy = false;
  }

  document.addEventListener("touchstart", onPullStart, { passive: true });
  document.addEventListener("touchmove", onPullMove, { passive: false });
  document.addEventListener("touchend", onPullEnd, { passive: true });
  document.addEventListener("touchcancel", onPullCancel, { passive: true });
  PULL_MEDIA.addEventListener("change", () => {
    if (PULL_MEDIA.matches) return;
    pullGesture = null;
    hidePullIndicator();
  });


  //--- Settings Loader & Renders ---
  async function loadSettings() {
    // API tokens render independently: start their fetch first and never let
    // the other settings cards delay or block the Settings tab.
    loadTokens();
    try {
      const [classes, types, brokersData, tickers] = await Promise.all([
        apiFetch("/api/settings/asset-classes"),
        apiFetch("/api/settings/asset-types"),
        apiFetch("/api/settings/brokers"),
        apiFetch("/api/settings/tickers")
      ]);
      // Update CATEGORY_COLORS from saved colors
      for (const cls of classes) {
        if (cls.color) CATEGORY_COLORS[cls.name] = cls.color;
      }
      renderSettingsList("settings-classes-list", classes, "asset-classes");
      renderSettingsList("settings-types-list", types, "asset-types");
      renderSettingsList("settings-brokers-list", brokersData, "brokers");
      renderTickersList(tickers);
      loadAccountSettings();
    } catch(e) { toast("Failed to load settings", "error"); }
  }

  //--- API Tokens (personal access tokens, session-only management) ---
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function formatTokenDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  const TOKEN_ACCESS_LABELS = { read: "Read only", write: "Read + write", manage: "Read + write + delete" };
  const TOKEN_PROFILE_WARNINGS = {
    write: "Read + write tokens can add and edit individual transactions in your ledger, but cannot delete, batch-update, batch-delete, copy, rename, or change settings. Only create one for an agent you trust, and only dictate entries you have verified yourself.",
    manage: "Read + write + delete tokens can add, edit, delete (including batch), copy, rename, and change holdings, but cannot change settings or manage tokens. Only create one for an agent you trust, and only ask it to make entries you have verified yourself."
  };
  function tokenAccessLabel(profile) {
    return TOKEN_ACCESS_LABELS[profile] || profile || "Read only";
  }

  // Local token list state: mutations update this list in place instead of
  // refetching the whole list, and each load is tagged with a sequence number
  // so a stale response can never overwrite newer rows.
  const tokenState = {
    tokens: [],
    loaded: false,
    loading: false,
    error: "",
    seq: 0,
    pending: new Map(), // token id -> "revoke" | "delete"
    localOnly: new Set(), // locally created ids not yet confirmed by a list fetch
    armed: null,        // { id, action } while an inline two-step confirm is armed
    armTimer: null
  };

  function setTokenMessage(text, kind) {
    const msg = document.getElementById("settings-token-message");
    if (!msg) return;
    msg.textContent = text || "";
    msg.className = kind ? "form-msg " + kind : "form-msg";
  }

  function clearTokenArm() {
    if (tokenState.armTimer) {
      window.clearTimeout(tokenState.armTimer);
      tokenState.armTimer = null;
    }
    tokenState.armed = null;
  }

  function tokenRowHtml(t) {
    const id = Number(t.id);
    const revoked = !!t.revoked_at;
    const pendingAction = tokenState.pending.get(id) || "";
    const armed = tokenState.armed && tokenState.armed.id === id && tokenState.armed.action === (revoked ? "delete" : "revoke");
    const accessClass = t.profile === "read" ? "" : " is-elevated";
    const lastUsed = t.last_used_at ? formatTokenDate(t.last_used_at) : "Never";
    let action;
    if (revoked) {
      const label = pendingAction === "delete" ? "Deleting…" : (pendingAction === "revoke" ? "Revoking…" : (armed ? "Confirm delete" : "Delete permanently"));
      const cls = armed && !pendingAction ? " token-action-confirm" : "";
      action = `<button type="button" class="cancel-btn token-action-btn token-action-danger${cls}" data-token-action="delete" data-token-id="${id}"${pendingAction ? " disabled" : ""}>${label}</button>`;
    } else {
      const label = armed ? "Confirm revoke" : "Revoke";
      const cls = armed ? " token-action-confirm" : "";
      action = `<button type="button" class="cancel-btn token-action-btn${cls}" data-token-action="revoke" data-token-id="${id}"${pendingAction ? " disabled" : ""}>${label}</button>`;
    }
    return `<div class="token-row${revoked ? " is-revoked" : ""}" data-token-row="${id}">
      <div class="token-row-main">
        <span class="token-row-name">${escapeHtml(t.name)}</span>
        <span class="token-row-access${accessClass}">${escapeHtml(tokenAccessLabel(t.profile))}</span>
      </div>
      <div class="token-row-meta">
        ${revoked ? `<span class="token-row-status" title="${escapeHtml(t.revoked_at || "")}">Revoked ${escapeHtml(formatTokenDate(t.revoked_at))}</span>` : ""}
        <span title="${escapeHtml(t.last_used_at || "")}">Last used: ${escapeHtml(lastUsed)}</span>
      </div>
      <div class="token-row-actions">${action}</div>
    </div>`;
  }

  function renderTokens() {
    const block = document.getElementById("settings-tokens-block");
    if (!block) return;
    let html = "";
    if (tokenState.error) {
      html += `<div class="token-error">
        <span class="form-msg error">${escapeHtml(tokenState.error)}</span>
        <button type="button" class="cancel-btn" data-token-retry>Retry</button>
      </div>`;
    }
    if (!tokenState.loaded && tokenState.loading) {
      if (!html) html = `<p class="token-empty">Loading API tokens…</p>`;
    } else if (tokenState.loaded) {
      if (tokenState.tokens.length === 0) {
        if (!html) html = `<p class="token-empty">No API tokens yet.</p>`;
      } else {
        const active = tokenState.tokens.filter((t) => !t.revoked_at);
        const revoked = tokenState.tokens.filter((t) => !!t.revoked_at);
        if (active.length) html += `<div class="token-group">${active.map(tokenRowHtml).join("")}</div>`;
        if (revoked.length) html += `<div class="token-group token-group-revoked">${revoked.map(tokenRowHtml).join("")}</div>`;
      }
    }
    block.innerHTML = html;
  }

  async function loadTokens() {
    const block = document.getElementById("settings-tokens-block");
    if (!block) return;
    const seq = ++tokenState.seq;
    tokenState.loading = true;
    tokenState.error = "";
    renderTokens();
    try {
      const res = await fetch("/api/tokens", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      const data = await res.json().catch(() => ({}));
      if (seq !== tokenState.seq) return; // stale response: a newer load or local create won
      if (!res.ok) {
        const err = new Error(res.status === 403
          ? (data.error || "Token management needs an account set up first.")
          : (data.error || "Could not load API tokens."));
        err.fromResponse = true;
        throw err;
      }
      const fetched = (data.tokens || []).map((t) => ({ ...t }));
      const fetchedIds = new Set(fetched.map((t) => Number(t.id)));
      const localExtras = tokenState.tokens.filter((t) => tokenState.localOnly.has(Number(t.id)) && !fetchedIds.has(Number(t.id)));
      for (const id of Array.from(tokenState.localOnly)) {
        if (fetchedIds.has(id)) tokenState.localOnly.delete(id);
      }
      tokenState.tokens = fetched.concat(localExtras);
      tokenState.loaded = true;
      tokenState.loading = false;
      tokenState.error = "";
      renderTokens();
    } catch (e) {
      if (seq !== tokenState.seq) return;
      tokenState.loading = false;
      tokenState.error = e && e.fromResponse
        ? (e.message || "Could not load API tokens.")
        : "Could not load API tokens. Check your connection and try again.";
      renderTokens();
    }
  }

  async function confirmTokenRevoke(id) {
    if (tokenState.pending.has(id)) return;
    const index = tokenState.tokens.findIndex((t) => Number(t.id) === id);
    if (index === -1) return;
    const token = tokenState.tokens[index];
    if (!token || token.revoked_at) return;
    const snapshot = { ...token };
    // Optimistic: mark the row revoked/disabled immediately, reconcile after.
    tokenState.seq += 1; // any in-flight list load is now stale
    tokenState.loading = false;
    tokenState.pending.set(id, "revoke");
    token.revoked_at = new Date().toISOString();
    renderTokens();
    setTokenMessage("Revoking token…", "");
    try {
      const data = await apiFetch("/api/tokens/" + id + "/revoke", { method: "POST" });
      tokenState.pending.delete(id);
      const current = tokenState.tokens.find((t) => Number(t.id) === id);
      if (current && data && data.revoked_at) current.revoked_at = data.revoked_at;
      renderTokens();
      setTokenMessage("Token revoked. It can no longer access your portfolio.", "success");
    } catch (e) {
      tokenState.pending.delete(id);
      const at = tokenState.tokens.findIndex((t) => Number(t.id) === id);
      if (at !== -1) tokenState.tokens[at] = snapshot;
      renderTokens();
      setTokenMessage((e && e.message) || "Failed to revoke token.", "error");
    }
  }

  async function confirmTokenDelete(id) {
    if (tokenState.pending.has(id)) return;
    const index = tokenState.tokens.findIndex((t) => Number(t.id) === id);
    if (index === -1) return;
    const token = tokenState.tokens[index];
    if (!token || !token.revoked_at) return;
    const snapshot = { ...token };
    // Optimistic: remove the row now; restore it at its original position on failure.
    tokenState.seq += 1; // any in-flight list load is now stale
    tokenState.loading = false;
    tokenState.pending.set(id, "delete");
    tokenState.tokens.splice(index, 1);
    renderTokens();
    try {
      await apiFetch("/api/tokens/" + id, { method: "DELETE" });
      tokenState.pending.delete(id);
      tokenState.localOnly.delete(id);
      setTokenMessage("Token deleted permanently.", "success");
    } catch (e) {
      tokenState.pending.delete(id);
      if (!tokenState.tokens.some((t) => Number(t.id) === id)) {
        const at = Math.max(0, Math.min(index, tokenState.tokens.length));
        tokenState.tokens.splice(at, 0, snapshot);
      }
      renderTokens();
      setTokenMessage((e && e.message) || "Failed to delete token.", "error");
    }
  }

  function renderSettingsList(listId, items, endpoint) {
    const ul = document.getElementById(listId);
    ul.innerHTML = "";
    const isCategories = endpoint === "asset-classes";
    for (const item of items) {
      const li = document.createElement("li");
      li.className = "settings-item";
      const colorVal = item.color || FALLBACK_COLORS[(items.indexOf(item)) % FALLBACK_COLORS.length];
      li.innerHTML = `
        ${isCategories ? `<span class="category-color-dot" style="background:${colorVal}; width:12px; height:12px; border-radius:50%; flex-shrink:0; cursor:pointer;" title="Click to change color"></span><input type="color" class="category-color-input" value="${colorVal}" style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;" />` : ''}
        <input type="text" class="settings-item-input" value="${item.name}" data-id="${item.id}" data-original="${item.name}" />
        <button class="action-btn settings-rename-btn" title="Save">${ICON.save}</button>
        <button class="action-btn delete settings-delete-btn" title="Delete">${ICON.delete}</button>
      `;
      ul.appendChild(li);

      if (isCategories) {
        const dot = li.querySelector(".category-color-dot");
        const colorInput = li.querySelector(".category-color-input");
        dot.addEventListener("click", () => colorInput.click());
        colorInput.addEventListener("input", () => { dot.style.background = colorInput.value; });
        colorInput.addEventListener("change", async () => {
          const nameInput = li.querySelector(".settings-item-input");
          try {
            await apiFetch(`/api/settings/${endpoint}/${item.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: nameInput.value.trim() || item.name, color: colorInput.value }) });
            toast("Color updated", "success"); loadDropdowns();
          } catch(e) { toast(e.message || "Error", "error"); }
        });
      }

      li.querySelector(".settings-rename-btn").addEventListener("click", async function() {
        const btn = this; const input = li.querySelector(".settings-item-input");
        const newName = input.value.trim();
        if (!newName || newName === input.dataset.original) return;
        btnLoading(btn, true);
        const colorInput = li.querySelector(".category-color-input");
        const color = colorInput ? colorInput.value : undefined;
        try {
          await apiFetch(`/api/settings/${endpoint}/${item.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newName, color }) });
          input.dataset.original = newName; toast("Renamed successfully", "success"); loadDropdowns();
        } catch(e) { toast(e.message || "Error", "error"); }
        btnLoading(btn, false);
      });

      li.querySelector(".settings-delete-btn").addEventListener("click", async function() {
        if (!await showConfirm(`Delete "${item.name}"?`, "This cannot be undone.")) return;
        const btn = this; btnLoading(btn, true);
        try {
          await apiFetch(`/api/settings/${endpoint}/${item.id}`, { method: "DELETE" });
          toast("Deleted: " + item.name, "success"); loadSettings(); loadDropdowns();
        } catch(e) { toast(e.message || "Cannot delete", "error"); }
        btnLoading(btn, false);
      });
    }
  }

  function renderTickersList(tickers) {
    const tbody = document.getElementById("settings-tickers-list");
    tbody.innerHTML = "";
    for (const t of tickers) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${t.asset_name}</td>
        <td><input type="text" class="ticker-edit-input" value="${t.ticker}" data-asset="${t.asset_name}" data-original="${t.ticker}" /></td>
        <td class="col-actions">
          <button class="action-btn ticker-save-btn" title="Save">${ICON.save}</button>
          <button class="action-btn delete ticker-delete-btn" title="Delete">${ICON.delete}</button>
        </td>
      `;
      tbody.appendChild(tr);

      tr.querySelector(".ticker-save-btn").addEventListener("click", async function() {
        const btn = this; const input = tr.querySelector(".ticker-edit-input");
        const newTicker = input.value.trim();
        if (!newTicker || newTicker === input.dataset.original) return;
        btnLoading(btn, true);
        try {
          await apiFetch("/api/settings/tickers", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ asset_name: input.dataset.asset, ticker: newTicker }) });
          input.dataset.original = newTicker; toast("Ticker updated: " + input.dataset.asset, "success");
        } catch(e) { toast(e.message || "Error saving ticker", "error"); }
        btnLoading(btn, false);
      });

      tr.querySelector(".ticker-delete-btn").addEventListener("click", async function() {
        if (!await showConfirm(`Remove ticker mapping for "${t.asset_name}"?`)) return;
        const btn = this; btnLoading(btn, true);
        try {
          await apiFetch(`/api/settings/tickers/${encodeURIComponent(t.asset_name)}`, { method: "DELETE" });
          toast("Ticker removed: " + t.asset_name, "success"); loadSettings();
        } catch(e) { toast(e.message || "Cannot delete ticker", "error"); }
        btnLoading(btn, false);
      });
    }
  }

  // Settings mapping add click hooks
  document.getElementById("settings-class-add-btn").addEventListener("click", async function() {
    const btn = this; const input = document.getElementById("settings-class-input");
    const name = input.value.trim(); if (!name) return; btnLoading(btn, true);
    try {
      await apiFetch("/api/settings/asset-classes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      input.value = ""; toast("Added: " + name, "success"); loadSettings(); loadDropdowns();
    } catch(e) { toast(e.message || "Error", "error"); }
    btnLoading(btn, false);
  });

  document.getElementById("settings-type-add-btn").addEventListener("click", async function() {
    const btn = this; const input = document.getElementById("settings-type-input");
    const name = input.value.trim(); if (!name) return; btnLoading(btn, true);
    try {
      await apiFetch("/api/settings/asset-types", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      input.value = ""; toast("Added: " + name, "success"); loadSettings(); loadDropdowns();
    } catch(e) { toast(e.message || "Error", "error"); }
    btnLoading(btn, false);
  });

  document.getElementById("settings-broker-add-btn").addEventListener("click", async function() {
    const btn = this; const input = document.getElementById("settings-broker-input");
    const name = input.value.trim(); if (!name) return; btnLoading(btn, true);
    try {
      await apiFetch("/api/settings/brokers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      input.value = ""; toast("Added: " + name, "success"); loadSettings(); loadDropdowns();
    } catch(e) { toast(e.message || "Error", "error"); }
    btnLoading(btn, false);
  });

  document.getElementById("settings-ticker-add-btn").addEventListener("click", async function() {
    const btn = this; const assetInput = document.getElementById("settings-ticker-asset");
    const symbolInput = document.getElementById("settings-ticker-symbol");
    const asset_name = assetInput.value.trim(); const ticker = symbolInput.value.trim();
    if (!asset_name || !ticker) return; btnLoading(btn, true);
    try {
      await apiFetch("/api/settings/tickers", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ asset_name, ticker }) });
      assetInput.value = ""; symbolInput.value = ""; toast("Mapped: " + asset_name + " → " + ticker, "success"); loadSettings();
    } catch(e) { toast(e.message || "Error", "error"); }
    btnLoading(btn, false);
  });

  document.getElementById("settings-currency-save-btn").addEventListener("click", async function() {
    const btn = this;
    const currency = document.getElementById("settings-default-currency").value;
    const rateDisplay = document.getElementById("settings-rate-display").value;

    if (currency && currencyConfigured && currency !== baseCurrency) {
      try {
        const checkRes = await apiFetch("/api/settings/currency");
        if (checkRes.invested_base_count > 0) {
          const confirmed = await showConfirm("Change base currency?", `You have ${checkRes.invested_base_count} foreign holding(s) with a custom amount stored in ${baseCurrency} (entered via "Proceeds/Invested in ${baseCurrency}" for holdings where transaction currency ≠ base). Changing base to ${currency} will misinterpret those ${checkRes.invested_base_count} value(s) — they remain in ${baseCurrency}. Re-enter them after changing if needed.`);
          if (!confirmed) { document.getElementById("settings-default-currency").value = baseCurrency; return; }
        }
      } catch(e) {}
    }

    if (!currency && currencyConfigured) {
      try {
        const checkRes = await apiFetch("/api/settings/currency");
        if (checkRes.holding_currencies && checkRes.holding_currencies.length > 1) {
          const currencies = checkRes.holding_currencies.join(", ");
          const confirmed = await showConfirm("Disable currency?", `You have holdings in multiple currencies (${currencies}). Disabling will stop conversions and break visuals.`);
          if (!confirmed) { document.getElementById("settings-default-currency").value = baseCurrency; return; }
        }
      } catch(e) {}
    }

    btnLoading(btn, true);
    const selectedDateFormat = document.getElementById("settings-date-format").value;
    const body = { currency, rate_display: rateDisplay, date_format: selectedDateFormat };
    if (!currency && currencyConfigured) body.save_previous = true;

    try {
      await apiFetch("/api/settings/currency", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      toast("Currency settings saved", "success"); await loadDefaultCurrency(); cachedRateData = null; invalidateDashboardCache(); loadDashboard(); loadHoldings();
    } catch(e) { toast("Error saving currency", "error"); }
    btnLoading(btn, false);
  });

  document.getElementById("currency-restore-btn").addEventListener("click", async function() {
    const btn = this; btnLoading(btn, true);
    try {
      await apiFetch("/api/settings/currency/restore", { method: "POST" });
      toast("Currency configuration restored", "success"); await loadDefaultCurrency(); cachedRateData = null; invalidateDashboardCache(); loadDashboard(); loadHoldings();
    } catch(e) { toast(e.message || "Error restoring", "error"); }
    btnLoading(btn, false);
  });

  document.getElementById("settings-default-currency").addEventListener("change", function() {
    const selected = this.value;
    const rateDisplayLabel = document.getElementById("rate-display-label");
    const configInfo = document.getElementById("currency-config-info");
    if (selected) {
      if (rateDisplayLabel) rateDisplayLabel.style.display = "";
      if (configInfo) configInfo.style.display = "block";
    } else {
      if (rateDisplayLabel) rateDisplayLabel.style.display = "none";
      if (configInfo) configInfo.style.display = "none";
    }
  });

  async function loadDefaultCurrency() {
    try {
      const data = await apiFetch("/api/settings/currency");
      const cur = data.default_currency || "";
      currencyConfigured = !!cur; baseCurrency = cur; displayCurrency = cur;
      document.getElementById("settings-default-currency").value = cur;

      const addCurrencyLabel = document.getElementById("add-currency").closest("label");
      const editCurrencyLabel = document.getElementById("edit-currency").closest("label");
      const rateDisplayLabel = document.getElementById("rate-display-label");
      const configInfo = document.getElementById("currency-config-info");
      const restoreSection = document.getElementById("currency-restore-section");

      if (currencyConfigured) {
        if (addCurrencyLabel) addCurrencyLabel.style.display = "";
        if (editCurrencyLabel) editCurrencyLabel.style.display = "";
        if (rateDisplayLabel) rateDisplayLabel.style.display = "";
        if (configInfo) configInfo.style.display = "block";
        if (restoreSection) restoreSection.style.display = "none";
        document.getElementById("add-currency").value = cur;
      } else {
        if (addCurrencyLabel) addCurrencyLabel.style.display = "none";
        if (editCurrencyLabel) editCurrencyLabel.style.display = "none";
        if (rateDisplayLabel) rateDisplayLabel.style.display = "none";
        if (configInfo) configInfo.style.display = "none";
        if (restoreSection) {
          const hasMultiCurrency = data.holding_currencies && data.holding_currencies.length > 1;
          if (data.previous_default_currency && hasMultiCurrency) {
            restoreSection.style.display = "block";
            document.getElementById("currency-restore-label").textContent = `Restore previous configuration (${data.previous_default_currency})`;
          } else { restoreSection.style.display = "none"; }
        }
      }
      if (data.rate_display) { document.getElementById("settings-rate-display").value = data.rate_display; altCurrency = data.rate_display; }
      if (data.date_format) { dateFormat = data.date_format; document.getElementById("settings-date-format").value = data.date_format; }
      updateCurrencyToggleBtn();
    } catch(e) {}
  }

  //--- Notes Logic (fix #1.3 — uses GET by ID, preserves invested_base & txn_type) ---
  function toggleNoteExpand(id) {
    const panels = document.querySelectorAll(`[data-note-for="${id}"]`);
    if (!panels.length) return;
    const expand = panels[0].hidden;
    panels.forEach(panel => { panel.hidden = !expand; });
    document.querySelectorAll(`.notes-btn[data-id="${id}"]`).forEach(btn => {
      if (!btn.disabled) btn.setAttribute("aria-expanded", String(expand));
    });
  }

  const notesModal = document.getElementById("notes-modal");
  async function viewNotes(id) {
    let row;
    try { row = await apiFetch(`/api/holdings/${id}`); } catch(e) { toast("Error loading", "error"); return; }
    notesCurrentId = id;
    document.getElementById("notes-modal-asset").textContent = row.name;
    document.getElementById("notes-modal-text").value = row.notes || "";
    notesModal.classList.add("open");
  }

  document.getElementById("notes-cancel-btn").addEventListener("click", () => { notesModal.classList.remove("open"); notesCurrentId = null; });
  document.getElementById("notes-save-btn").addEventListener("click", async function() {
    if (!notesCurrentId) return;
    const btn = this; const notes = document.getElementById("notes-modal-text").value;
    btnLoading(btn, true);
    try {
      const row = await apiFetch(`/api/holdings/${notesCurrentId}`);
      const body = {
        date: row.date, name: row.name, asset_class: row.asset_class,
        asset_type: row.asset_type, broker: row.broker,
        txn_type: row.txn_type, // fix #1.3: preserve txn_type
        buy_price: row.buy_price, quantity: Math.abs(row.quantity),
        invested_amount: Math.abs(row.invested_amount),
        currency: row.currency, ticker: row.ticker, notes: notes,
        invested_base: row.invested_base != null ? Math.abs(row.invested_base) : null // fix #1.3: preserve invested_base
      };
      await apiFetch(`/api/holdings/${notesCurrentId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      toast("Note saved", "success"); notesModal.classList.remove("open"); notesCurrentId = null; loadHoldings();
    } catch(e) { toast("Error saving note", "error"); }
    btnLoading(btn, false);
  });

  //--- Watchlist Management ---
  const WATCHLIST_CACHE_KEY = "portfolio_watchlist_cache";
  const WATCHLIST_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

  function getWatchlistCache() {
    try {
      const raw = localStorage.getItem(WATCHLIST_CACHE_KEY);
      if (!raw) return null;
      const cached = JSON.parse(raw);
      if (Date.now() - cached.timestamp < WATCHLIST_CACHE_TTL) {
        return cached.items;
      }
    } catch(e) {}
    return null;
  }

  function setWatchlistCache(items) {
    try {
      localStorage.setItem(WATCHLIST_CACHE_KEY, JSON.stringify({ items, timestamp: Date.now() }));
    } catch(e) {}
  }

  function renderWatchlistRows(items) {
    const tbody = document.getElementById("watchlist-rows");
    const mobileCards = document.getElementById("watchlist-mobile-cards");
    const emptyMsg = document.getElementById("watchlist-empty");
    tbody.innerHTML = "";
    if (mobileCards) mobileCards.innerHTML = "";
    if (items.length === 0) { emptyMsg.style.display = "block"; return; }
    emptyMsg.style.display = "none";

    let mobileCardsHTML = "";

    for (const item of items) {
      const tr = document.createElement("tr");
      const priceStr = item.current_price != null ? getCurrencySymbol(item.currency) + Number(item.current_price).toLocaleString(getLocaleForCurrency(item.currency), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "-";

      const sourceBadge = item.is_portfolio ? '<span class="watchlist-badge watchlist-badge-portfolio">Portfolio</span>' : '<span class="watchlist-badge watchlist-badge-manual">Manual</span>';
      const editBtn = item.is_portfolio ? `<button class="action-btn watchlist-action-disabled" title="Part of your portfolio" disabled>${ICON.edit}</button>` : `<button class="action-btn watchlist-edit-btn" data-id="${item.id}" data-name="${item.name.replace(/"/g, '&quot;')}" data-ticker="${item.ticker}" title="Edit">${ICON.edit}</button>`;
      const deleteBtn = item.is_portfolio ? `<button class="action-btn watchlist-action-disabled" title="Part of your portfolio" disabled>${ICON.delete}</button>` : `<button class="action-btn delete watchlist-remove-btn" data-id="${item.id}" title="Remove">${ICON.delete}</button>`;

      tr.innerHTML = `<td>${item.name}</td><td class="watchlist-ticker-cell">${item.ticker}</td><td class="col-amount watchlist-price">${priceStr}</td><td>${sourceBadge}</td><td class="col-actions">${editBtn} ${deleteBtn}</td>`;
      tbody.appendChild(tr);

      mobileCardsHTML += `
        <div class="mobile-data-card watchlist-card-item" data-id="${item.id}">
          <div class="mdc-main">
            <span class="mdc-name">${item.name}</span>
            <span class="mdc-stat-value watchlist-price">${priceStr}</span>
          </div>
          <div class="mdc-meta">
            <span class="watchlist-ticker-cell">${item.ticker}</span> · ${sourceBadge}
          </div>
          <div class="mdc-actions">
            ${editBtn} ${deleteBtn}
          </div>
        </div>
      `;
    }
    if (mobileCards) mobileCards.innerHTML = mobileCardsHTML;

    document.querySelectorAll("#watchlist-rows .watchlist-remove-btn, #watchlist-mobile-cards .watchlist-remove-btn").forEach(btn => {
      btn.addEventListener("click", async function() {
        const id = this.dataset.id;
        if (!await showConfirm("Remove from watchlist?", "This ticker will be removed.")) return;
        btnLoading(this, true);
        try {
          await apiFetch(`/api/watchlist/${id}`, { method: "DELETE" });
          localStorage.removeItem(WATCHLIST_CACHE_KEY);
          toast("Removed from watchlist", "success"); loadWatchlist();
        } catch(e) { toast(e.message || "Error", "error"); btnLoading(this, false); }
      });
    });

    // Watchlist edit using custom modal instead of prompt() (fix #5.5)
    document.querySelectorAll("#watchlist-rows .watchlist-edit-btn, #watchlist-mobile-cards .watchlist-edit-btn").forEach(btn => {
      btn.addEventListener("click", function() {
        const id = this.dataset.id; const name = this.dataset.name; const ticker = this.dataset.ticker;
        openWatchlistEditModal(id, name, ticker);
      });
    });
  }

  async function loadWatchlist() {
    const tbody = document.getElementById("watchlist-rows");
    const emptyMsg = document.getElementById("watchlist-empty");
    const loadingMsg = document.getElementById("watchlist-loading");
    tbody.innerHTML = ""; emptyMsg.style.display = "none";

    // Instant render from cache if available
    const cached = getWatchlistCache();
    if (cached) {
      loadingMsg.style.display = "none";
      renderWatchlistRows(cached);
      // Fetch fresh data in background, update silently
      apiFetch("/api/watchlist").then(items => {
        setWatchlistCache(items);
        renderWatchlistRows(items);
      }).catch(() => {});
    } else {
      loadingMsg.style.display = "block";
      try {
        const items = await apiFetch("/api/watchlist");
        loadingMsg.style.display = "none";
        setWatchlistCache(items);
        renderWatchlistRows(items);
      } catch(e) { loadingMsg.style.display = "none"; emptyMsg.style.display = "block"; console.error("Failed to load watchlist:", e); }
    }
  }

  // Watchlist edit modal (fix #5.5)
  function openWatchlistEditModal(id, name, ticker) {
    document.getElementById("watchlist-edit-id").value = id;
    document.getElementById("watchlist-edit-name").value = name;
    document.getElementById("watchlist-edit-ticker").value = ticker;
    document.getElementById("watchlist-edit-modal").classList.add("open");
  }

  document.getElementById("watchlist-edit-cancel").addEventListener("click", () => {
    document.getElementById("watchlist-edit-modal").classList.remove("open");
  });

  document.getElementById("watchlist-edit-save").addEventListener("click", async function() {
    const btn = this;
    const id = document.getElementById("watchlist-edit-id").value;
    const name = document.getElementById("watchlist-edit-name").value.trim();
    const ticker = document.getElementById("watchlist-edit-ticker").value.trim();
    if (!ticker) { toast("Ticker cannot be empty", "error"); return; }
    btnLoading(btn, true);
    try {
      await apiFetch(`/api/watchlist/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name || ticker, ticker }) });
      toast("Watchlist item updated", "success");
      document.getElementById("watchlist-edit-modal").classList.remove("open");
      localStorage.removeItem(WATCHLIST_CACHE_KEY);
      loadWatchlist();
    } catch(e) { toast(e.message || "Error updating", "error"); }
    btnLoading(btn, false);
  });

  document.getElementById("watchlist-add-btn").addEventListener("click", async function() {
    const btn = this;
    const tickerInput = document.getElementById("watchlist-ticker-input");
    const nameInput = document.getElementById("watchlist-name-input");
    const ticker = tickerInput.value.trim(); const name = nameInput.value.trim();
    if (!ticker) { toast("Enter a ticker symbol", "error"); return; }
    btnLoading(btn, true);
    try {
      const data = await apiFetch("/api/watchlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticker, name }) });
      tickerInput.value = ""; nameInput.value = ""; localStorage.removeItem(WATCHLIST_CACHE_KEY); toast(`Added ${data.name || data.ticker} to watchlist`, "success"); loadWatchlist();
    } catch(e) { toast(e.message || "Error adding ticker", "error"); }
    btnLoading(btn, false);
  });

  document.getElementById("watchlist-ticker-input").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); document.getElementById("watchlist-add-btn").click(); } });

  //--- Closed Positions — Year/Month period filter (universal, not FY) ---
  function populateClosedYearFilter() {
    const sel = document.getElementById("closed-filter-year");
    if (!sel || sel.options.length > 1) return;
    const cur = new Date().getFullYear();
    for (let y = 2032; y >= 2020; y--) {
      const opt = document.createElement("option");
      opt.value = String(y);
      opt.textContent = String(y);
      sel.appendChild(opt);
    }
    // Keep hidden FY input in sync for backward compat
    const fyInput = document.getElementById("cg-fy-input");
    if (fyInput) fyInput.value = "";
  }
  populateClosedYearFilter();

  // Sync Closed search inputs (desktop ↔ mobile) — keep values mirrored
  (function syncClosedSearch() {
    const mobile = document.getElementById("closed-mobile-filter-search");
    const desktop = document.getElementById("closed-filter-search");
    if (mobile && desktop) {
      mobile.addEventListener("input", () => { desktop.value = mobile.value; });
      desktop.addEventListener("input", () => { mobile.value = desktop.value; });
    }
  })();

  async function loadClosed() {
    // Currency-aware tax hint: India 112A (12.5% above 1.25L) only for INR; generic otherwise
    const cgDesc = document.getElementById("cg-lots-desc");
    if (cgDesc) {
      if (baseCurrency === "INR") {
        cgDesc.textContent = "Per-lot breakdown for tax — e.g. SBI ELSS 9 lots \u2192 12.5% LTCG (Sec 112A) above \u20B91,25,000 for equity >12mo. Check current period rules. Filter by sell period.";
      } else {
        cgDesc.textContent = "Per-lot breakdown (FIFO) — holding period and gain type are indicative. Tax rules vary by country/currency. Filter by sell period.";
      }
    }
    const closedBody = document.getElementById("closed-rows");
    const closedCards = document.getElementById("closed-mobile-cards");
    const lotsBody = document.getElementById("cg-lots-rows");
    const lotsCardsInit = document.getElementById("cg-lots-mobile-cards");
    const summaryEl = document.getElementById("cg-summary");
    closedBody.innerHTML = '<tr><td colspan="7">Loading...</td></tr>';
    if (closedCards) closedCards.innerHTML = '<div class="mobile-data-card skeleton-mobile-card"><div class="skeleton skeleton-text" style="width:120px"></div><div class="skeleton skeleton-text" style="width:90px;margin-top:8px"></div></div>';
    if (lotsCardsInit) lotsCardsInit.innerHTML = '<div class="mobile-data-card skeleton-mobile-card"><div class="skeleton skeleton-text" style="width:120px"></div><div class="skeleton skeleton-text" style="width:90px;margin-top:8px"></div></div>';
    // Build period-aware query: ?year=2026&month=08&search=...
    const yearVal = (document.getElementById("closed-filter-year")?.value || "").trim();
    const monthVal = (document.getElementById("closed-filter-month")?.value || "").trim();
    const searchVal = (document.getElementById("closed-filter-search")?.value || document.getElementById("closed-mobile-filter-search")?.value || "").trim();
    const fyVal = (document.getElementById("cg-fy-input")?.value || "").trim();
    const params = new URLSearchParams();
    if (searchVal) params.set("search", searchVal);
    if (yearVal) params.set("year", yearVal);
    if (monthVal) params.set("month", monthVal);
    if (fyVal) params.set("fy", fyVal);
    const qs = params.toString() ? "?" + params.toString() : "";
    try {
      const [closedData, cgData] = await Promise.all([
        apiFetch("/api/closed-positions"),
        apiFetch("/api/capital-gains" + qs)
      ]);
      // Closed positions table
      if (!closedData.closed || closedData.closed.length === 0) {
        closedBody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--text-faint);">No closed positions yet. Fully sold assets appear here.</td></tr>';
        closedCards.innerHTML = '<div style="text-align:center; color:var(--text-faint); font-size:0.76rem;">No closed positions</div>';
      } else {
        closedBody.innerHTML = closedData.closed.map(c => {
          const cls = c.realized_gain >=0 ? "positive" : "negative";
          return `<tr><td>${c.name}</td><td>${c.asset_class||""}</td><td class="col-amount">${fmtUnits(c.total_qty)}</td><td class="col-amount">${fmt(c.total_cost)}</td><td class="col-amount">${fmt(c.total_proceeds)}</td><td class="col-amount ${cls}">${fmt(c.realized_gain)}</td><td>${formatDate(c.close_date||"")}</td></tr>`;
        }).join("");
        closedCards.innerHTML = closedData.closed.map(c => {
          const cls = c.realized_gain >=0 ? "positive" : "negative";
          return `<div class="mobile-data-card"><div class="mdc-main"><span class="mdc-name">${c.name}</span><span class="mdc-stat-value ${cls}">${fmt(c.realized_gain)}</span></div><div class="mdc-meta">${c.asset_class||""} · ${fmtUnits(c.total_qty)} units · ${formatDate(c.close_date||"")}</div><div class="mdc-divider"></div><div class="mdc-grid"><div class="mdc-stat"><span class="mdc-label">Cost</span><span class="mdc-value">${fmt(c.total_cost)}</span></div><div class="mdc-stat"><span class="mdc-label">Proceeds</span><span class="mdc-value">${fmt(c.total_proceeds)}</span></div></div></div>`;
        }).join("");
      }
      // Lots — badge/label generic for non-INR (>1y / ≤1y, 365d proxy), INR keeps LTCG/STCG
      const isINR = baseCurrency === "INR";
      const lotsCards = document.getElementById("cg-lots-mobile-cards");
      if (!cgData.lots || cgData.lots.length === 0) {
        lotsBody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:var(--text-faint);">No realized lots</td></tr>';
        if (lotsCards) lotsCards.innerHTML = '<div style="text-align:center; color:var(--text-faint); font-size:0.76rem;">No realized lots</div>';
        summaryEl.textContent = "";
      } else {
        lotsBody.innerHTML = cgData.lots.map(l => {
          const cls = l.gain >=0 ? "positive" : "negative";
          const displayType = isINR ? (l.gain_type||"") : (l.holding_days > 365 ? ">1y" : "≤1y");
          const badgeClass = (displayType === "LTCG" || displayType === ">1y") ? "buy" : "sell";
          return `<tr><td>${l.asset_name}</td><td>${formatDate(l.buy_date||"")}</td><td>${formatDate(l.sell_date||"")}</td><td class="col-amount">${fmtUnits(l.qty)}</td><td class="col-amount">${fmt(l.cost)}</td><td class="col-amount">${fmt(l.proceeds)}</td><td class="col-amount ${cls}">${fmt(l.gain)}</td><td><span class="badge badge-${badgeClass}" title="${isINR ? l.gain_type+' (>365d)' : 'Generic 365d proxy; your country may differ'}">${displayType}</span></td><td class="col-amount">${l.holding_days||0}</td></tr>`;
        }).join("");
        if (lotsCards) {
          lotsCards.innerHTML = cgData.lots.map(l => {
            const cls = l.gain >=0 ? "positive" : "negative";
            const displayType = isINR ? (l.gain_type||"") : (l.holding_days > 365 ? ">1y" : "≤1y");
            const badgeClass = (displayType === "LTCG" || displayType === ">1y") ? "buy" : "sell";
            const gainBadge = displayType ? `<span class="badge badge-${badgeClass}" title="${isINR ? l.gain_type : 'Generic 365d'}">${displayType}</span>` : "";
            return `<div class="mobile-data-card"><div class="mdc-main"><span class="mdc-name">${l.asset_name}</span><span class="mdc-stat-value ${cls}">${fmt(l.gain)}</span></div><div class="mdc-meta">${gainBadge} ${formatDate(l.buy_date||"")} → ${formatDate(l.sell_date||"")} · ${fmtUnits(l.qty)} units · ${l.holding_days||0} days</div><div class="mdc-divider"></div><div class="mdc-grid"><div class="mdc-stat"><span class="mdc-label">Cost</span><span class="mdc-value">${fmt(l.cost)}</span></div><div class="mdc-stat"><span class="mdc-label">Proceeds</span><span class="mdc-value">${fmt(l.proceeds)}</span></div><div class="mdc-stat"><span class="mdc-label">Gain</span><span class="mdc-value ${cls}">${fmt(l.gain)}</span></div><div class="mdc-stat"><span class="mdc-label">Type</span><span class="mdc-value" title="${isINR ? 'India LTCG/STCG' : 'Generic >1y/≤1y'}">${displayType||"-"}</span></div></div></div>`;
          }).join("");
        }
        const s = cgData.summary;
        summaryEl.textContent = isINR
          ? `Total: ${fmt(s.total_gain)} · LTCG: ${fmt(s.ltcg)} · STCG: ${fmt(s.stcg)} · ${s.count} lots`
          : `Total: ${fmt(s.total_gain)} · Long (>1y): ${fmt(s.ltcg)} · Short (≤1y): ${fmt(s.stcg)} · ${s.count} lots`;
      }
    } catch(e) {
      closedBody.innerHTML = `<tr><td colspan="7" style="color:var(--red);">Failed to load: ${e.message}</td></tr>`;
      const lotsCardsErr = document.getElementById("cg-lots-mobile-cards");
      if (lotsCardsErr) lotsCardsErr.innerHTML = `<div style="color:var(--red); font-size:0.72rem;">Failed to load: ${e.message}</div>`;
    }
  }
  const closedResetBtn = document.getElementById("closed-filter-reset-btn");
  if (closedResetBtn) closedResetBtn.addEventListener("click", () => {
    const y = document.getElementById("closed-filter-year");
    const m = document.getElementById("closed-filter-month");
    const s = document.getElementById("closed-filter-search");
    const sm = document.getElementById("closed-mobile-filter-search");
    if (y) y.value = "";
    if (m) m.value = "";
    if (s) s.value = "";
    if (sm) sm.value = "";
    const fy = document.getElementById("cg-fy-input");
    if (fy) fy.value = "";
    loadClosed();
  });
  // CSV download for Lots — filtered view (matches current Year/Month/Search)
  const closedCsvBtn = document.getElementById("closed-download-csv-btn");
  if (closedCsvBtn) closedCsvBtn.addEventListener("click", async () => {
    const yearVal = (document.getElementById("closed-filter-year")?.value || "").trim();
    const monthVal = (document.getElementById("closed-filter-month")?.value || "").trim();
    const searchVal = (document.getElementById("closed-filter-search")?.value || document.getElementById("closed-mobile-filter-search")?.value || "").trim();
    const fyVal = (document.getElementById("cg-fy-input")?.value || "").trim();
    const params = new URLSearchParams();
    if (searchVal) params.set("search", searchVal);
    if (yearVal) params.set("year", yearVal);
    if (monthVal) params.set("month", monthVal);
    if (fyVal) params.set("fy", fyVal);
    const qs = params.toString() ? "?" + params.toString() : "";
    let cgData;
    try { cgData = await apiFetch("/api/capital-gains" + qs); } catch(e) { toast("Failed to fetch lots", "error"); return; }
    const lots = cgData.lots || [];
    if (!lots.length) { toast("No lots to download.", "info"); return; }
    const headers = ["Asset","Buy Date","Sell Date","Qty","Cost","Proceeds","Gain","Type","Days"];
    const csvRows = [headers.join(",")];
    for (const l of lots) {
      const displayType = l.gain_type || (l.holding_days > 365 ? "LTCG" : "STCG");
      const vals = [
        `"${String(l.asset_name || "").replace(/"/g, '""')}"`,
        l.buy_date || "", l.sell_date || "", l.qty ?? "", l.cost ?? "", l.proceeds ?? "", l.gain ?? "",
        `"${String(displayType).replace(/"/g, '""')}"`, l.holding_days ?? ""
      ];
      csvRows.push(vals.join(","));
    }
    const blob = new Blob([csvRows.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `portfolio-lots-${localDateStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
  // Auto-filter Lots as you type / on select change (like Holdings tab)
  (function bindClosedAutoFilter() {
    const debounced = debounce(loadClosed, 300);
    const d = document.getElementById("closed-filter-search");
    const m = document.getElementById("closed-mobile-filter-search");
    if (d) d.addEventListener("input", debounced);
    if (m) m.addEventListener("input", debounced);
    const y = document.getElementById("closed-filter-year");
    const mo = document.getElementById("closed-filter-month");
    if (y) y.addEventListener("change", loadClosed);
    if (mo) mo.addEventListener("change", loadClosed);
  })();

  //--- Asset Rename Modal ---
  const renameModal = document.getElementById("rename-modal");
  function openRenameModal(oldName) {
    renameOldName = oldName;
    document.getElementById("rename-modal-info").textContent = `Renaming "${oldName}" across all holdings.`;
    document.getElementById("rename-modal-input").value = oldName;
    document.getElementById("rename-modal-msg").textContent = "";
    renameModal.classList.add("open");
    setTimeout(() => { const input = document.getElementById("rename-modal-input"); input.focus(); input.select(); }, 100);
  }

  document.getElementById("rename-modal-cancel").addEventListener("click", () => renameModal.classList.remove("open"));
  document.getElementById("rename-modal-save").addEventListener("click", async function() {
    const btn = this; const newName = document.getElementById("rename-modal-input").value.trim();
    const msg = document.getElementById("rename-modal-msg");
    if (!newName) { msg.textContent = "Name cannot be empty."; msg.className = "form-msg error"; return; }
    if (newName === renameOldName) { msg.textContent = "Name is unchanged."; msg.className = "form-msg error"; return; }
    btnLoading(btn, true);

    try {
      const data = await apiFetch("/api/holdings/rename-asset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ old_name: renameOldName, new_name: newName }) });
      toast(`Renamed "${renameOldName}" to "${newName}" across ${data.renamed} entries`, "success"); renameModal.classList.remove("open"); selectedIds.clear(); updateBatchBar(); loadHoldings(); loadDashboard();
    } catch(e) { msg.textContent = e.message || "Error renaming."; msg.className = "form-msg error"; }
    btnLoading(btn, false);
  });
  document.getElementById("rename-modal-input").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); document.getElementById("rename-modal-save").click(); } });

  // ===== ACCOUNT SETTINGS =====
  async function accountRequest(url, options) {
    options = options || {};
    const headers = Object.assign({}, options.headers || {});
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (csrfToken && options.method && ["POST", "PUT", "PATCH", "DELETE"].includes(options.method.toUpperCase())) {
      headers["X-CSRF-Token"] = csrfToken;
    }
    const res = await fetch(url, Object.assign({}, options, { headers }));
    let data = {};
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error(data.error || "Request failed.");
    return data;
  }
  function accountMsg(id, text, type) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text || "";
    el.className = "form-msg" + (type ? " " + type : "");
  }
  async function loadAccountSettings() {
    ["account-username-message", "account-password-message", "account-recovery-message", "account-signout-message"].forEach((id) => accountMsg(id, "", ""));
    ["account-username-password", "account-current-password", "account-new-password", "account-confirm-password", "account-recovery-password"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });
    const resultEl = document.getElementById("account-recovery-result");
    if (resultEl) resultEl.style.display = "none";
    const codeEl = document.getElementById("account-recovery-code");
    if (codeEl) codeEl.textContent = "";
    try {
      const res = await fetch("/api/session");
      if (!res.ok) return;
      const data = await res.json();
      const usernameEl = document.getElementById("account-username");
      if (usernameEl) usernameEl.textContent = data.username || "—";
      const needsMigration = !!data.needsMigration && !data.username;
      const note = document.getElementById("account-migration-note");
      if (note) note.style.display = needsMigration ? "block" : "none";
      ["account-username-form", "account-password-form", "account-recovery-form"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.style.display = needsMigration ? "none" : "";
      });
      const newUser = document.getElementById("account-new-username");
      if (newUser) newUser.value = needsMigration ? "" : (data.username || "");
    } catch (e) {}
  }
  (function bindAccountSettings() {
    const usernameForm = document.getElementById("account-username-form");
    if (usernameForm) usernameForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      accountMsg("account-username-message", "", "");
      try {
        const data = await accountRequest("/api/account/username", {
          method: "POST",
          body: JSON.stringify({
            username: document.getElementById("account-new-username").value,
            currentPassword: document.getElementById("account-username-password").value
          })
        });
        const usernameEl = document.getElementById("account-username");
        if (usernameEl) usernameEl.textContent = data.username || "—";
        document.getElementById("account-username-password").value = "";
        const newUser = document.getElementById("account-new-username");
        if (newUser) newUser.value = data.username || newUser.value;
        accountMsg("account-username-message", "Username updated.", "success");
      } catch (err) {
        accountMsg("account-username-message", err.message || "Failed to update username.", "error");
      }
    });

    const passwordForm = document.getElementById("account-password-form");
    if (passwordForm) passwordForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      accountMsg("account-password-message", "", "");
      const currentEl = document.getElementById("account-current-password");
      const newEl = document.getElementById("account-new-password");
      const confirmEl = document.getElementById("account-confirm-password");
      try {
        await accountRequest("/api/password", {
          method: "POST",
          body: JSON.stringify({
            current_password: currentEl.value,
            new_password: newEl.value,
            confirm_password: confirmEl.value
          })
        });
        currentEl.value = "";
        newEl.value = "";
        confirmEl.value = "";
        accountMsg("account-password-message", "Password changed. Other devices were signed out.", "success");
      } catch (err) {
        accountMsg("account-password-message", err.message || "Failed to change password.", "error");
      }
    });

    const recoveryForm = document.getElementById("account-recovery-form");
    if (recoveryForm) recoveryForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      accountMsg("account-recovery-message", "", "");
      const resultEl = document.getElementById("account-recovery-result");
      if (resultEl) resultEl.style.display = "none";
      const pwEl = document.getElementById("account-recovery-password");
      try {
        const data = await accountRequest("/api/account/recovery-code", {
          method: "POST",
          body: JSON.stringify({ currentPassword: pwEl.value })
        });
        const codeEl = document.getElementById("account-recovery-code");
        if (codeEl) codeEl.textContent = data.recoveryCode || "";
        if (resultEl) resultEl.style.display = "block";
        pwEl.value = "";
        accountMsg("account-recovery-message", "New recovery code generated. Save it now — it won't be shown again.", "success");
      } catch (err) {
        accountMsg("account-recovery-message", err.message || "Failed to generate recovery code.", "error");
      }
    });

    const copyBtn = document.getElementById("account-recovery-copy");
    if (copyBtn) copyBtn.addEventListener("click", async () => {
      const codeEl = document.getElementById("account-recovery-code");
      if (!codeEl) return;
      const code = codeEl.textContent || "";
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(code);
        } else {
          const range = document.createRange();
          range.selectNodeContents(codeEl);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.execCommand("copy");
        }
        copyBtn.textContent = "Copied";
        setTimeout(() => { copyBtn.textContent = "Copy code"; }, 1500);
      } catch (e) {
        copyBtn.textContent = "Select and copy";
      }
    });

    const signoutBtn = document.getElementById("account-signout-btn");
    if (signoutBtn) signoutBtn.addEventListener("click", async () => {
      accountMsg("account-signout-message", "", "");
      try {
        await accountRequest("/api/logout", { method: "POST" });
        window.location.reload();
      } catch (err) {
        accountMsg("account-signout-message", err.message || "Failed to sign out.", "error");
      }
    });
  })();

  //--- API Tokens UI wiring ---
  const selectTokenText = () => {
    const textEl = document.getElementById("settings-token-once-text");
    if (textEl && textEl.offsetParent !== null) {
      const range = document.createRange();
      range.selectNodeContents(textEl);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    const input = document.getElementById("settings-token-once-value");
    if (input) input.select();
  };
  const tokenProfileSelect = document.getElementById("settings-token-profile");
  if (tokenProfileSelect) {
    const syncTokenWarning = () => {
      const warning = document.getElementById("settings-token-profile-warning");
      if (!warning) return;
      const text = TOKEN_PROFILE_WARNINGS[tokenProfileSelect.value] || "";
      warning.textContent = text;
      warning.style.display = text ? "block" : "none";
    };
    tokenProfileSelect.addEventListener("change", syncTokenWarning);
    syncTokenWarning();
  }

  const tokensBlock = document.getElementById("settings-tokens-block");
  if (tokensBlock) {
    tokensBlock.addEventListener("click", (event) => {
      const retryBtn = event.target.closest("[data-token-retry]");
      if (retryBtn) {
        loadTokens();
        return;
      }
      const btn = event.target.closest("[data-token-action]");
      if (!btn || btn.disabled) return;
      const id = Number(btn.getAttribute("data-token-id"));
      const action = btn.getAttribute("data-token-action");
      if (!Number.isFinite(id) || tokenState.pending.has(id)) return;
      const armed = tokenState.armed;
      if (!armed || armed.id !== id || armed.action !== action) {
        clearTokenArm();
        tokenState.armed = { id, action };
        renderTokens();
        tokenState.armTimer = window.setTimeout(() => {
          tokenState.armTimer = null;
          if (tokenState.armed && tokenState.armed.id === id && tokenState.armed.action === action) {
            tokenState.armed = null;
            renderTokens();
          }
        }, 4000);
        return;
      }
      clearTokenArm();
      renderTokens();
      if (action === "revoke") confirmTokenRevoke(id);
      else if (action === "delete") confirmTokenDelete(id);
    });
  }

  const tokenAddBtn = document.getElementById("settings-token-add-btn");
  if (tokenAddBtn) {
    tokenAddBtn.addEventListener("click", async () => {
      if (tokenAddBtn.disabled) return;
      const name = document.getElementById("settings-token-name").value;
      const profile = document.getElementById("settings-token-profile").value;
      btnLoading(tokenAddBtn, true);
      try {
        const data = await apiFetch("/api/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, profile }) });
        document.getElementById("settings-token-once").style.display = "block";
        document.getElementById("settings-token-once-value").value = data.token;
        document.getElementById("settings-token-once-text").textContent = data.token;
        document.getElementById("settings-token-name").value = "";
        // Add the returned row locally; if a list load was already in flight,
        // keep this row through the merge instead of ordering a second fetch.
        clearTokenArm();
        if (tokenState.loaded) {
          tokenState.seq += 1;
          tokenState.loading = false;
        }
        tokenState.loaded = true;
        tokenState.error = "";
        tokenState.localOnly.add(Number(data.id));
        tokenState.tokens.push({
          id: data.id,
          name: data.name,
          profile: data.profile,
          created_at: data.created_at,
          last_used_at: null,
          revoked_at: null
        });
        renderTokens();
        setTokenMessage("Token created. Copy it now — it will never be shown again.", "success");
      } catch (e) {
        setTokenMessage((e && e.message) || "Failed to create token.", "error");
      } finally {
        btnLoading(tokenAddBtn, false);
      }
    });
  }
  const tokenCopyBtn = document.getElementById("settings-token-copy-btn");
  if (tokenCopyBtn) {
    tokenCopyBtn.addEventListener("click", async () => {
      const input = document.getElementById("settings-token-once-value");
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(input.value);
        else { selectTokenText(); document.execCommand("copy"); }
        toast("Token copied", "success");
      } catch (e) { selectTokenText(); toast("Copy it manually — shown only once", "info"); }
    });
  }
  //--- App Initialization Routines ---
  async function initApp() {
    placeDisplayControls();
    window.addEventListener("resize", placeDisplayControls);
    // Load dropdowns and currency config (DB reads - fast) in parallel
    const [, ] = await Promise.all([
      loadDropdowns(),
      loadDefaultCurrency()
    ]);
    populateYearFilter();

    // Render dashboard immediately (uses cached prices from DB)
    loadDashboard();

    // Background price refresh — don't block UI rendering
    apiFetch("/api/refresh-prices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) })
      .then(() => {
        // Silently re-render dashboard with updated prices
        cachedRateData = null;
        invalidateDashboardCache();
        loadDashboard();
        if (currentTab === "holdings") loadHoldings();
      })
      .catch(() => {});

    setupAutocomplete("add-name", "add-name-suggestions");
    setupAutocomplete("edit-name", "edit-name-suggestions");
    setupTxnTypeToggle();
    setupCurrencyToggleForInvestedBase();

    const fxIcon = document.querySelector(".pivot-fx-icon");
    if (fxIcon) {
      fxIcon.addEventListener("click", function(e) { e.stopPropagation(); const tooltip = this.nextElementSibling; if (tooltip) tooltip.classList.toggle("pivot-fx-tooltip-visible"); });
    }
    document.addEventListener("click", () => { const tooltip = document.querySelector(".pivot-fx-tooltip-visible"); if (tooltip) tooltip.classList.remove("pivot-fx-tooltip-visible"); });
    document.getElementById("add-date").value = localDateStr(); // fix #2.5: use .value not .valueAsDate
  }

  initApp();
  loadAccountSettings();


  
  // --- Chart tooltip dismiss on tap outside (mobile fix) ---
  let lastTapChartKey = null;
  document.addEventListener("click", (e) => {
    const canvas = e.target.closest("canvas");
    const tipEl = document.getElementById("chart-tooltip");
    if (!canvas) {
      [classPieChart, valueTrendChart, monthlyChart, vintageChart].forEach(chart => {
        if (chart && chart.tooltip) {
          chart.setActiveElements([]);
          chart.tooltip.setActiveElements([], {x: 0, y: 0 });
          chart.update("none");
        }
      });
      if (tipEl) tipEl.style.opacity = "0";
      lastTapChartKey = null;
      return;
    }
    const chartInstance = [classPieChart, valueTrendChart, monthlyChart, vintageChart].find(c => c && c.canvas === canvas);
    if (!chartInstance || !chartInstance.tooltip) return;
    const activeEls = chartInstance.getActiveElements();
    if (activeEls.length === 0) {
      chartInstance.tooltip.setActiveElements([], {x: 0, y: 0 });
      chartInstance.update("none");
      if (tipEl) tipEl.style.opacity = "0";
      lastTapChartKey = null;
    } else {
      const currentKey = canvas.id + "-" + activeEls[0].datasetIndex + "-" + activeEls[0].index;
      if (lastTapChartKey === currentKey) {
        chartInstance.setActiveElements([]);
        chartInstance.tooltip.setActiveElements([], {x: 0, y: 0 });
        chartInstance.update("none");
        if (tipEl) tipEl.style.opacity = "0";
        lastTapChartKey = null;
      } else {
        lastTapChartKey = currentKey;
      }
    }
  });

  // --- Register Service Worker ---
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
})();

// ===== MOBILE FORM (Bottom Sheet for Holdings) =====
(function() {
  const fab = document.getElementById("mobile-add-fab");
  const overlay = document.getElementById("mobile-form-overlay");
  const sheet = document.getElementById("mobile-form-sheet");
  const body = document.getElementById("mobile-form-body");
  const closeBtn = document.getElementById("mobile-form-close");
  const formCard = document.getElementById("holdings-form-card");

  if (!fab || !overlay || !sheet || !body || !formCard) return;

  let scrollY = 0;

  function isMobile() {
    return window.matchMedia("(max-width: 768px)").matches;
  }

  function openMobileForm() {
    // Lock background scroll
    scrollY = window.scrollY;
    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollY}px`;
    document.body.style.left = "0";
    document.body.style.right = "0";
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    document.documentElement.style.overscrollBehavior = "none";

    // Move form card content into the bottom sheet
    body.appendChild(formCard);
    formCard.style.display = "block";

    // Force form visible (override inline style="display:none")
    const toggle = formCard.querySelector(".new-txn-toggle-btn");
    const content = formCard.querySelector(".new-txn-content");
    if (toggle) toggle.style.display = "none";
    if (content) content.style.display = "block";

    overlay.classList.add("open");
    fab.style.display = "none";
  }

  function closeMobileForm() {
    overlay.classList.remove("open");

    // Restore background scroll
    document.body.style.position = "";
    document.body.style.top = "";
    document.body.style.left = "";
    document.body.style.right = "";
    document.body.style.overflow = "";
    document.body.style.overscrollBehavior = "";
    document.documentElement.style.overscrollBehavior = "";
    window.scrollTo(0, scrollY);

    // Restore toggle/content state
    const toggle = formCard.querySelector(".new-txn-toggle-btn");
    const content = formCard.querySelector(".new-txn-content");
    if (toggle) toggle.style.display = "";
    if (content) content.style.display = "";

    // Move form card back to its original location
    const holdingsTab = document.getElementById("tab-holdings");
    holdingsTab.insertBefore(formCard, holdingsTab.firstChild);

    // On mobile, hide it again (CSS hides .holdings-form-card)
    if (isMobile()) {
      formCard.style.display = "";
      fab.style.display = "flex";
    }
  }

  fab.addEventListener("click", openMobileForm);
  closeBtn.addEventListener("click", closeMobileForm);
  overlay.addEventListener("click", function(e) {
    if (e.target === overlay) closeMobileForm();
  });

  // Close bottom sheet after successful form submit
  const form = document.getElementById("add-form");
  if (form) {
    form.addEventListener("submit", function() {
      setTimeout(() => {
        if (isMobile() && overlay.classList.contains("open")) {
          closeMobileForm();
        }
      }, 400);
    });
  }

  // Handle resize: if goes desktop while sheet is open, close it
  window.addEventListener("resize", function() {
    if (!isMobile() && overlay.classList.contains("open")) {
      closeMobileForm();
    }
    // Toggle FAB visibility based on screen and active tab
    const holdingsActive = document.getElementById("tab-holdings").classList.contains("active");
    if (isMobile() && holdingsActive && !overlay.classList.contains("open")) {
      fab.style.display = "flex";
    } else if (!isMobile()) {
      fab.style.display = "none";
    }
  });

  // Only show FAB when on Holdings tab
  const tabBtnsAll = document.querySelectorAll(".bottom-nav-btn");
  tabBtnsAll.forEach(btn => {
    btn.addEventListener("click", () => {
      if (isMobile()) {
        fab.style.display = btn.dataset.tab === "holdings" ? "flex" : "none";
      }
    });
  });

  // Initial state: show FAB if already on holdings tab
  const holdingsActive = document.getElementById("tab-holdings").classList.contains("active");
  if (isMobile() && holdingsActive) {
    fab.style.display = "flex";
  }
})();

// ===== MOBILE FILTER (Inline Search + Filter Chip → Bottom Sheet) =====
(function() {
  const filterOverlay = document.getElementById("mobile-filter-overlay");
  const filterSheet = document.getElementById("mobile-filter-sheet");
  const filterBody = document.getElementById("mobile-filter-body");
  const filterCloseBtn = document.getElementById("mobile-filter-close");
  const filtersDiv = document.getElementById("holdings-filters");
  const filterChip = document.getElementById("mobile-filter-chip");
  const mobileSearch = document.getElementById("mobile-filter-search");
  const desktopSearch = document.getElementById("filter-search");

  if (!filterOverlay || !filterSheet || !filterBody || !filtersDiv || !filterChip) return;

  let scrollY = 0;
  const filtersParent = filtersDiv.parentElement;
  const filtersNextSibling = filtersDiv.nextSibling;

  function isMobile() {
    return window.matchMedia("(max-width: 768px)").matches;
  }

  // Sync mobile search input with the desktop search input
  if (mobileSearch && desktopSearch) {
    mobileSearch.addEventListener("input", function() {
      desktopSearch.value = mobileSearch.value;
      desktopSearch.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function openFilterSheet() {
    scrollY = window.scrollY;
    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollY}px`;
    document.body.style.left = "0";
    document.body.style.right = "0";
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    document.documentElement.style.overscrollBehavior = "none";

    // Move filters into the sheet
    filterBody.appendChild(filtersDiv);
    filtersDiv.style.display = "flex";
    filtersDiv.style.flexDirection = "column";

    filterOverlay.classList.add("open");
  }

  function closeFilterSheet() {
    filterOverlay.classList.remove("open");

    document.body.style.position = "";
    document.body.style.top = "";
    document.body.style.left = "";
    document.body.style.right = "";
    document.body.style.overflow = "";
    document.body.style.overscrollBehavior = "";
    document.documentElement.style.overscrollBehavior = "";
    window.scrollTo(0, scrollY);

    // Move filters back to original position
    if (filtersNextSibling) {
      filtersParent.insertBefore(filtersDiv, filtersNextSibling);
    } else {
      filtersParent.appendChild(filtersDiv);
    }
    filtersDiv.style.display = "";
    filtersDiv.style.flexDirection = "";
  }

  filterChip.addEventListener("click", openFilterSheet);
  filterCloseBtn.addEventListener("click", closeFilterSheet);
  filterOverlay.addEventListener("click", function(e) {
    if (e.target === filterOverlay) closeFilterSheet();
  });

  // Handle resize
  window.addEventListener("resize", function() {
    if (!isMobile() && filterOverlay.classList.contains("open")) {
      closeFilterSheet();
    }
  });
  window.closeHoldingsFilter = closeFilterSheet;
})();

// ===== CLOSED MOBILE FILTER (Period search + year/month → bottom sheet) =====
(function() {
  const filterOverlay = document.getElementById("closed-mobile-filter-overlay");
  const filterSheet = document.getElementById("closed-mobile-filter-sheet");
  const filterBody = document.getElementById("closed-mobile-filter-body");
  const filterCloseBtn = document.getElementById("closed-mobile-filter-close");
  const filtersDiv = document.getElementById("closed-filters");
  const filterChip = document.getElementById("closed-mobile-filter-chip");
  const mobileSearch = document.getElementById("closed-mobile-filter-search");
  const desktopSearch = document.getElementById("closed-filter-search");
  if (!filterOverlay || !filterSheet || !filterBody || !filtersDiv || !filterChip) return;
  let scrollY = 0;
  const filtersParent = filtersDiv.parentElement;
  const filtersNextSibling = filtersDiv.nextSibling;
  function isMobile() { return window.matchMedia("(max-width: 768px)").matches; }
  // (desktop ↔ mobile search sync handled in syncClosedSearch above with debounced loadClosed)
  function openFilterSheet() {
    scrollY = window.scrollY;
    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollY}px`;
    document.body.style.left = "0";
    document.body.style.right = "0";
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    document.documentElement.style.overscrollBehavior = "none";
    filterBody.appendChild(filtersDiv);
    filtersDiv.style.display = "flex";
    filtersDiv.style.flexDirection = "column";
    filterOverlay.classList.add("open");
  }
  function closeFilterSheet() {
    filterOverlay.classList.remove("open");
    document.body.style.position = "";
    document.body.style.top = "";
    document.body.style.left = "";
    document.body.style.right = "";
    document.body.style.overflow = "";
    document.body.style.overscrollBehavior = "";
    document.documentElement.style.overscrollBehavior = "";
    window.scrollTo(0, scrollY);
    if (filtersNextSibling) {
      filtersParent.insertBefore(filtersDiv, filtersNextSibling);
    } else {
      filtersParent.appendChild(filtersDiv);
    }
    filtersDiv.style.display = "";
    filtersDiv.style.flexDirection = "";
  }
  filterChip.addEventListener("click", openFilterSheet);
  filterCloseBtn.addEventListener("click", closeFilterSheet);
  filterOverlay.addEventListener("click", function(e) { if (e.target === filterOverlay) closeFilterSheet(); });
  window.addEventListener("resize", function() {
    if (!isMobile() && filterOverlay.classList.contains("open")) closeFilterSheet();
  });
  window.closeClosedFilter = closeFilterSheet;
  window.openClosedFilter = openFilterSheet;
})();

// Fallback delegated handler for Closed Filters chip (covers hidden-tab init edge) — synchronous, authoritative
document.addEventListener("click", function(e) {
  const chip = e.target.closest("#closed-mobile-filter-chip");
  if (!chip) return;
  const overlay = document.getElementById("closed-mobile-filter-overlay");
  if (!overlay || overlay.classList.contains("open")) return;
  e.preventDefault();
  e.stopPropagation();
  if (window.openClosedFilter) {
    window.openClosedFilter();
  } else {
    const filtersDiv = document.getElementById("closed-filters");
    const filterBody = document.getElementById("closed-mobile-filter-body");
    if (!filtersDiv || !filterBody) return;
    filterBody.appendChild(filtersDiv);
    filtersDiv.style.display = "flex";
    filtersDiv.style.flexDirection = "column";
    overlay.classList.add("open");
    document.body.style.position = "fixed";
    document.body.style.top = `-${window.scrollY}px`;
  }
});


// ===== SWIPE TO DISMISS BOTTOM SHEETS =====
(function() {
  const DISMISS_THRESHOLD = 80;

  function setupSwipeDismiss(overlay, sheet, onDismiss) {
    if (!overlay || !sheet) return;

    let startY = 0;
    let currentY = 0;
    let isDragging = false;

    sheet.addEventListener("touchstart", function(e) {
      const header = sheet.querySelector(".mobile-form-header");
      const touchedHeader = header && header.contains(e.target);
      const scrolledToTop = sheet.scrollTop <= 0;

      if (!touchedHeader && !scrolledToTop) return;
      if (e.target.closest("button, input, select, textarea, a")) return;

      startY = e.touches[0].clientY;
      isDragging = false;
    }, { passive: true });

    sheet.addEventListener("touchmove", function(e) {
      if (startY === 0) return;
      currentY = e.touches[0].clientY;
      const deltaY = currentY - startY;

      if (deltaY < 0) {
        if (isDragging) {
          sheet.style.transform = "";
          sheet.classList.remove("dragging");
          isDragging = false;
        }
        return;
      }

      if (deltaY > 10) {
        isDragging = true;
        sheet.classList.add("dragging");
        sheet.style.transform = "translateY(" + deltaY + "px)";
      }
    }, { passive: true });

    sheet.addEventListener("touchend", function() {
      if (!isDragging) {
        startY = 0;
        return;
      }

      const deltaY = currentY - startY;
      sheet.classList.remove("dragging");

      if (deltaY > DISMISS_THRESHOLD) {
        // Reset inline transform before dismissing (fixes Safari/iOS not re-animating on next open)
        sheet.style.transition = "none";
        sheet.style.transform = "";
        void sheet.offsetHeight; // Force reflow so Safari registers the clean state
        sheet.style.transition = "";
        onDismiss();
      } else {
        // Snap back
        sheet.style.transition = "transform 0.15s ease";
        sheet.style.transform = "";
        setTimeout(function() {
          sheet.style.transition = "";
        }, 150);
      }

      startY = 0;
      currentY = 0;
      isDragging = false;
    }, { passive: true });
  }

  // Setup for New Transaction sheet
  var formOverlay = document.getElementById("mobile-form-overlay");
  var formSheet = document.getElementById("mobile-form-sheet");
  if (formOverlay && formSheet) {
    setupSwipeDismiss(formOverlay, formSheet, function() {
      var closeBtn = document.getElementById("mobile-form-close");
      if (closeBtn) closeBtn.click();
    });
  }

  // Setup for Filter sheet
  var filterOverlay = document.getElementById("mobile-filter-overlay");
  if (filterOverlay) {
    var filterSheet = filterOverlay.querySelector(".mobile-form-sheet");
    if (filterSheet) {
      setupSwipeDismiss(filterOverlay, filterSheet, function() {
        var closeBtn = document.getElementById("mobile-filter-close");
        if (closeBtn) closeBtn.click();
      });
    }
  }

// ===== APP UPDATE PROMPT =====
(function initAppUpdatePrompt() {
  const UPDATE_RELOAD_WATCHDOG_MS = 5000;
  const RELOADING_LABEL = "Reloading…";
  const UPDATE_DISMISS_KEY = "invest-update-dismissed-version";
  const UPDATE_TIMEOUT_HINT_TEXT = "Reload is taking too long. Tap Reload now again, or close and reopen Invest More.";
  const UPDATE_OFFLINE_HINT_TEXT = "You’re offline. Keep using Invest More and dismiss this if you want — Reload now will work when you’re back online.";
  function readDismissedVersion() {
    try { return window.sessionStorage ? String(window.sessionStorage.getItem(UPDATE_DISMISS_KEY) || "") : ""; } catch (error) { return ""; }
  }
  function writeDismissedVersion(version) {
    try {
      if (!window.sessionStorage) return;
      if (version) window.sessionStorage.setItem(UPDATE_DISMISS_KEY, String(version));
      else window.sessionStorage.removeItem(UPDATE_DISMISS_KEY);
    } catch (error) { /* private mode: in-memory dismissal still applies */ }
  }
  function clearReloadParamFromUrl() {
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has("_invest_reload")) return;
      url.searchParams.delete("_invest_reload");
      const clean = url.pathname + (url.search || "") + url.hash;
      if (window.history && typeof window.history.replaceState === "function") {
        window.history.replaceState(window.history.state, "", clean);
      }
    } catch (error) {
      /* keep the URL if history is unavailable */
    }
  }
  clearReloadParamFromUrl();
  const meta = document.querySelector('meta[name="app-version"]');
  const loadedVersion = meta ? String(meta.getAttribute("content") || "").trim() : "";
  if (!loadedVersion) return;
  const updateState = { version: "", dismissedVersion: readDismissedVersion(), dismissed: false, checking: false, reloading: false, overlay: null, ready: null, reloadWatchdog: null };
  if (updateState.dismissedVersion === loadedVersion) { updateState.dismissedVersion = ""; writeDismissedVersion(""); }
  function ensureUi() {
    if (updateState.overlay) return;
    const overlay = document.createElement("div");
    overlay.className = "app-update-overlay";
    overlay.hidden = true;
    overlay.innerHTML = '<div class="app-update-card" role="alertdialog" aria-modal="true" aria-labelledby="app-update-title" aria-describedby="app-update-desc">' +
      '<h2 id="app-update-title">Invest More updated</h2>' +
      '<p id="app-update-desc">A new version is ready. Reload to get the latest features and fixes. If you are typing unsaved text, finish it first — reloading clears it.</p>' +
      '<p class="app-update-hint" hidden>' + UPDATE_TIMEOUT_HINT_TEXT + '</p>' +
      '<div class="app-update-actions"><button type="button" class="app-update-later">Later</button><button type="button" class="app-update-reload">Reload now</button></div></div>';
    document.body.appendChild(overlay);
    const ready = document.createElement("button");
    ready.type = "button";
    ready.className = "app-update-ready";
    ready.hidden = true;
    ready.textContent = "Update ready — Reload";
    document.body.appendChild(ready);
    overlay.querySelector(".app-update-later").addEventListener("click", dismissPrompt);
    overlay.querySelector(".app-update-reload").addEventListener("click", hardReload);
    ready.addEventListener("click", hardReload);
    updateState.overlay = overlay;
    updateState.ready = ready;
  }
  function setButtonBusy(button, label) {
    if (!button) return;
    if (!button.dataset.idleText) button.dataset.idleText = button.textContent;
    button.disabled = true;
    button.textContent = label;
    button.setAttribute("aria-busy", "true");
  }
  function clearButtonBusy(button) {
    if (!button) return;
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (button.dataset.idleText) {
      button.textContent = button.dataset.idleText;
      delete button.dataset.idleText;
    }
  }
  function typingNow() {
    const active = document.activeElement;
    if (!active) return false;
    const tag = active.tagName ? active.tagName.toLowerCase() : "";
    return tag === "input" || tag === "textarea" || tag === "select" || active.isContentEditable === true;
  }
  function showPrompt(version) {
    if (!version || String(version) === loadedVersion) return;
    if (updateState.version && updateState.version !== String(version)) {
      updateState.dismissed = false;
      updateState.dismissedVersion = "";
      writeDismissedVersion("");
    }
    updateState.version = String(version);
    ensureUi();
    if (updateState.reloading) return;
    if (updateState.dismissedVersion === updateState.version) updateState.dismissed = true;
    if (updateState.dismissed) {
      updateState.overlay.hidden = true;
      updateState.ready.hidden = false;
      return;
    }
    const hint = updateState.overlay.querySelector(".app-update-hint");
    if (hint) { hint.textContent = UPDATE_TIMEOUT_HINT_TEXT; hint.hidden = true; }
    updateState.overlay.hidden = false;
    updateState.ready.hidden = true;
    if (!typingNow()) {
      const button = updateState.overlay.querySelector(".app-update-reload");
      if (button) button.focus({ preventScroll: true });
    }
  }
  function restoreButtons() {
    ensureUi();
    const overlay = updateState.overlay;
    const reloadButton = overlay ? overlay.querySelector(".app-update-reload") : null;
    if (reloadButton) clearButtonBusy(reloadButton);
    if (updateState.ready) clearButtonBusy(updateState.ready);
  }
  function cancelReloadAttempt() {
    updateState.reloading = false;
    if (updateState.reloadWatchdog) {
      window.clearTimeout(updateState.reloadWatchdog);
      updateState.reloadWatchdog = null;
    }
    clearReloadParamFromUrl();
    restoreButtons();
  }
  function dismissPrompt() {
    if (!updateState.overlay || updateState.overlay.hidden) return;
    cancelReloadAttempt();
    updateState.dismissed = true;
    updateState.dismissedVersion = updateState.version ? String(updateState.version) : "";
    writeDismissedVersion(updateState.dismissedVersion);
    updateState.overlay.hidden = true;
    const hint = updateState.overlay.querySelector(".app-update-hint");
    if (hint) hint.hidden = true;
    updateState.ready.hidden = false;
  }
  function activateRegistration(registration) {
    const skipWaiting = (worker) => {
      if (!worker || typeof worker.postMessage !== "function") return;
      try { worker.postMessage({ type: "SKIP_WAITING" }); } catch (error) {}
    };
    if (registration.waiting) skipWaiting(registration.waiting);
    const installing = registration.installing;
    if (installing) {
      if (installing.state === "installed") skipWaiting(installing);
      else if (typeof installing.addEventListener === "function") {
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed") skipWaiting(installing);
        });
      }
    }
  }
  function resetUpdateReloadState() {
    cancelReloadAttempt();
    ensureUi();
    const overlay = updateState.overlay;
    const hint = overlay ? overlay.querySelector(".app-update-hint") : null;
    if (updateState.dismissed || (updateState.version && updateState.dismissedVersion === updateState.version)) {
      if (overlay) overlay.hidden = true;
      if (!updateState.dismissed && updateState.version && updateState.dismissedVersion === updateState.version) updateState.dismissed = true;
      if (updateState.ready) updateState.ready.hidden = false;
      if (hint) hint.hidden = true;
      return;
    }
    if (overlay) overlay.hidden = false;
    if (hint) { hint.textContent = UPDATE_TIMEOUT_HINT_TEXT; hint.hidden = false; }
  }
  function hardReload() {
    if (updateState.reloading) return;
    ensureUi();
    const overlay = updateState.overlay;
    const hint = overlay ? overlay.querySelector(".app-update-hint") : null;
    if (navigator.onLine === false) {
      if (overlay && !overlay.hidden) {
        if (hint) { hint.textContent = UPDATE_OFFLINE_HINT_TEXT; hint.hidden = false; }
      } else if (updateState.ready) {
        const ready = updateState.ready;
        if (!ready.dataset.idleLabel) ready.dataset.idleLabel = ready.textContent;
        ready.textContent = "Offline — try again when online";
        if (ready._relayOfflineTimer) window.clearTimeout(ready._relayOfflineTimer);
        ready._relayOfflineTimer = window.setTimeout(() => {
          ready._relayOfflineTimer = null;
          if (ready.textContent === "Offline — try again when online") ready.textContent = ready.dataset.idleLabel || "Update ready — Reload";
        }, 2600);
      }
      return;
    }
    updateState.reloading = true;
    if (updateState.ready && updateState.ready._relayOfflineTimer) {
      window.clearTimeout(updateState.ready._relayOfflineTimer);
      updateState.ready._relayOfflineTimer = null;
      if (updateState.ready.textContent === "Offline — try again when online") updateState.ready.textContent = updateState.ready.dataset.idleLabel || "Update ready — Reload";
    }
    const reloadButton = overlay.querySelector(".app-update-reload");
    if (hint) hint.hidden = true;
    setButtonBusy(reloadButton, RELOADING_LABEL);
    setButtonBusy(updateState.ready, RELOADING_LABEL);
    let navigated = false;
    const navigate = () => {
      if (navigated) return;
      navigated = true;
      let target = window.location.href;
      try {
        const next = new URL(window.location.href);
        next.searchParams.set("_invest_reload", String(Date.now()));
        target = next.href;
      } catch (error) {
        /* fall back to the current URL */
      }
      try {
        window.location.replace(target);
      } catch (error) {
        window.location.href = target;
      }
    };
    if ("serviceWorker" in navigator) {
      try {
        const sw = navigator.serviceWorker;
        if (typeof sw.addEventListener === "function") {
          sw.addEventListener("controllerchange", () => {
            if (updateState.reloading) navigate();
          }, { once: true });
        }
        const targetVersion = updateState.version || loadedVersion;
        const swUrl = "/sw.js" + (targetVersion ? "?v=" + encodeURIComponent(targetVersion) : "");
        sw.register(swUrl, { scope: "/" }).then((registration) => {
          activateRegistration(registration);
          if (typeof registration.update === "function") {
            return registration.update().then(() => activateRegistration(registration)).catch(() => {});
          }
        }).catch(() => {
          /* navigation still works without the background worker update */
        });
      } catch (error) {
        /* navigation still works if service workers are unavailable */
      }
    }
    if (updateState.reloadWatchdog) {
      window.clearTimeout(updateState.reloadWatchdog);
      updateState.reloadWatchdog = null;
    }
    updateState.reloadWatchdog = window.setTimeout(() => {
      updateState.reloadWatchdog = null;
      if (!updateState.reloading) return;
      resetUpdateReloadState();
    }, UPDATE_RELOAD_WATCHDOG_MS);
    navigate();
  }
  function checkVersion() {
    if (updateState.checking || updateState.reloading) return;
    updateState.checking = true;
    fetch("/api/version", { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (data && data.version) showPrompt(data.version); })
      .catch(() => {})
      .finally(() => { updateState.checking = false; });
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && updateState.overlay && !updateState.overlay.hidden) {
      event.preventDefault();
      dismissPrompt();
    }
  }, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkVersion(); });
  window.addEventListener("focus", checkVersion);
  window.addEventListener("pageshow", checkVersion);
  window.addEventListener("online", () => {
    ensureUi();
    const hint = updateState.overlay ? updateState.overlay.querySelector(".app-update-hint") : null;
    if (hint && hint.textContent === UPDATE_OFFLINE_HINT_TEXT) hint.hidden = true;
    checkVersion();
  });
  window.addEventListener("offline", () => {
    ensureUi();
    const modal = updateState.overlay;
    const hint = modal ? modal.querySelector(".app-update-hint") : null;
    if (modal && !modal.hidden && hint) { hint.textContent = UPDATE_OFFLINE_HINT_TEXT; hint.hidden = false; }
  });
  window.setInterval(() => { if (!document.hidden && !updateState.reloading) checkVersion(); }, 60000);
  checkVersion();
})();

})();

// ===== KEYBOARD SHORTCUTS =====
// Uses public/shortcuts.js as the single source of truth for matching and for
// the shortcuts sheet. Runs after the main app IIFE and drives the UI through
// its existing controls and buttons.
(function () {
  "use strict";

  var shortcutState = { returnFocus: null };

  function shortcutItems() {
    var source = (window.InvestMoreShortcuts && Array.isArray(window.InvestMoreShortcuts.groups))
      ? window.InvestMoreShortcuts.groups : [];
    var items = [];
    source.forEach(function (group) {
      (group.items || []).forEach(function (item) { if (item && item.match) items.push(item); });
    });
    return items;
  }

  function shortcutMatches(item, event) {
    var match = item.match;
    if (!match || match.context) return false;
    var mod = event.metaKey || event.ctrlKey;
    if (match.mod) {
      if (!mod || event.altKey || event.shiftKey) return false;
    } else {
      if (mod || event.altKey) return false;
      if (event.shiftKey && match.key !== "?") return false;
    }
    if (match.code && event.code) return event.code === match.code;
    if (match.key === "Escape") return event.key === "Escape";
    return String(event.key || "").toLowerCase() === String(match.key || "").toLowerCase();
  }

  function typingTarget(target) {
    return target instanceof Element
      && Boolean(target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
  }

  function isOpen(id) {
    var el = document.getElementById(id);
    return !!(el && el.classList.contains("open"));
  }

  function anyOverlayOpen() {
    return !!document.querySelector(".modal-overlay.open, .mobile-form-overlay.open");
  }

  function shortcutsOpen() {
    return isOpen("shortcuts-modal");
  }

  function renderShortcuts() {
    var list = document.getElementById("shortcuts-list");
    var source = (window.InvestMoreShortcuts && Array.isArray(window.InvestMoreShortcuts.groups))
      ? window.InvestMoreShortcuts.groups : [];
    if (!list) return;
    var isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || "");
    list.textContent = "";
    source.forEach(function (group) {
      var section = document.createElement("section");
      section.className = "shortcuts-group";
      var title = document.createElement("h3");
      title.className = "shortcuts-group-title";
      title.textContent = group.title || "";
      section.appendChild(title);
      (group.items || []).forEach(function (item) {
        var row = document.createElement("div");
        row.className = "shortcuts-row";
        var keys = document.createElement("kbd");
        keys.className = "shortcuts-keys";
        keys.textContent = isMac ? item.mac : item.other;
        var action = document.createElement("span");
        action.className = "shortcuts-action";
        action.textContent = item.action || "";
        row.appendChild(keys);
        row.appendChild(action);
        section.appendChild(row);
      });
      list.appendChild(section);
    });
  }

  function openShortcuts() {
    if (shortcutsOpen()) return;
    shortcutState.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    renderShortcuts();
    var modal = document.getElementById("shortcuts-modal");
    if (!modal) return;
    modal.classList.add("open");
    document.body.style.overflow = "hidden";
    var close = document.getElementById("shortcuts-close");
    if (close) close.focus({ preventScroll: true });
  }

  function closeShortcuts(restoreFocus) {
    if (!shortcutsOpen()) return false;
    var modal = document.getElementById("shortcuts-modal");
    modal.classList.remove("open");
    document.body.style.overflow = "";
    var target = shortcutState.returnFocus;
    shortcutState.returnFocus = null;
    if (restoreFocus && target && target.isConnected && typeof target.focus === "function") {
      target.focus({ preventScroll: true });
    }
    return true;
  }

  function focusInvestSearch() {
    var closedActive = document.getElementById("tab-closed").classList.contains("active");
    var holdingsActive = document.getElementById("tab-holdings").classList.contains("active");
    if (!closedActive && !holdingsActive) {
      var holdingsBtn = document.querySelector('.bottom-nav-btn[data-tab="holdings"]');
      if (holdingsBtn) holdingsBtn.click();
    }
    var desktop = document.getElementById(closedActive ? "closed-filter-search" : "filter-search");
    var mobile = document.getElementById(closedActive ? "closed-mobile-filter-search" : "mobile-filter-search");
    var visible = function (el) { return !!(el && el.offsetParent !== null); };
    var target = (visible(desktop) && desktop) || (visible(mobile) && mobile) || desktop || mobile;
    if (!target) return;
    target.focus({ preventScroll: true });
    if (typeof target.select === "function") target.select();
  }

  function startNewTransaction() {
    if (!document.getElementById("tab-holdings").classList.contains("active")) {
      var holdingsBtn = document.querySelector('.bottom-nav-btn[data-tab="holdings"]');
      if (holdingsBtn) holdingsBtn.click();
    }
    var isMobile = window.matchMedia("(max-width: 768px)").matches;
    if (isMobile) {
      if (!isOpen("mobile-form-overlay")) {
        var fab = document.getElementById("mobile-add-fab");
        if (fab) fab.click();
      }
    } else {
      var content = document.getElementById("new-txn-content");
      if (content && content.style.display === "none") {
        var toggle = document.getElementById("new-txn-toggle");
        if (toggle) toggle.click();
      }
    }
    var name = document.getElementById("add-name");
    if (name) name.focus({ preventScroll: true });
  }

  function submitForm(form) {
    if (!form) return;
    if (typeof form.requestSubmit === "function") form.requestSubmit();
    else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  }

  function saveOpenInvestModal() {
    if (isOpen("edit-modal")) {
      submitForm(document.getElementById("edit-form"));
      return true;
    }
    if (isOpen("notes-modal")) {
      var notesBtn = document.getElementById("notes-save-btn");
      if (notesBtn && !notesBtn.disabled) notesBtn.click();
      return true;
    }
    if (isOpen("rename-modal")) {
      var renameBtn = document.getElementById("rename-modal-save");
      if (renameBtn && !renameBtn.disabled) renameBtn.click();
      return true;
    }
    if (isOpen("watchlist-edit-modal")) {
      var watchBtn = document.getElementById("watchlist-edit-save");
      if (watchBtn && !watchBtn.disabled) watchBtn.click();
      return true;
    }
    if (isOpen("mobile-form-overlay")) {
      submitForm(document.getElementById("add-form"));
      return true;
    }
    var active = document.activeElement;
    if (active instanceof Element && active.closest("#add-form")) {
      submitForm(document.getElementById("add-form"));
      return true;
    }
    return false;
  }

  function clickIfPresent(id) {
    var el = document.getElementById(id);
    if (!el) return false;
    el.click();
    return true;
  }

  function closeTopInvestLayer() {
    if (isOpen("confirm-modal")) return clickIfPresent("confirm-modal-no");
    if (closeShortcuts(true)) return true;
    if (isOpen("watchlist-edit-modal")) return clickIfPresent("watchlist-edit-cancel");
    if (isOpen("rename-modal")) return clickIfPresent("rename-modal-cancel");
    if (isOpen("notes-modal")) return clickIfPresent("notes-cancel-btn");
    if (isOpen("edit-modal")) return clickIfPresent("edit-cancel");
    if (isOpen("mobile-form-overlay")) return clickIfPresent("mobile-form-close");
    if (isOpen("mobile-filter-overlay")) return clickIfPresent("mobile-filter-close");
    if (isOpen("closed-mobile-filter-overlay")) return clickIfPresent("closed-mobile-filter-close");
    return false;
  }

  document.addEventListener("keydown", function (event) {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;

    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === "Enter") {
      if (shortcutsOpen()) return;
      if (anyOverlayOpen() || (document.activeElement instanceof Element && document.activeElement.closest("#add-form"))) {
        if (saveOpenInvestModal()) event.preventDefault();
      }
      return;
    }

    var items = shortcutItems();
    var active = document.activeElement;
    var inField = typingTarget(event.target) || typingTarget(active);
    for (var i = 0; i < items.length; i += 1) {
      var item = items[i];
      if (!shortcutMatches(item, event)) continue;
      if (inField && !item.match.allowInField) continue;
      if (anyOverlayOpen() && item.id !== "escape") continue;

      if (item.id === "search") {
        event.preventDefault();
        closeShortcuts(false);
        focusInvestSearch();
        return;
      }
      if (item.id === "shortcuts") {
        event.preventDefault();
        openShortcuts();
        return;
      }
      if (item.id === "new-transaction") {
        event.preventDefault();
        startNewTransaction();
        return;
      }
      if (item.id === "escape") {
        if (closeTopInvestLayer()) event.preventDefault();
        return;
      }
    }
  });

  var closeBtn = document.getElementById("shortcuts-close");
  if (closeBtn) closeBtn.addEventListener("click", function () { closeShortcuts(true); });
  var modal = document.getElementById("shortcuts-modal");
  if (modal) modal.addEventListener("click", function (event) {
    if (event.target === modal) closeShortcuts(true);
  });
})();
