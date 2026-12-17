/* Shared UI i18n for viewer + admin. Vanilla JSON dictionaries (no bundler).
   Load: <script src="/locales/i18n.js"></script> then await WFi18n.init({ enabled, base }).
   POI/room names are not translated — only UI chrome. */
(function (global) {
  "use strict";
  const LS = "wf_lang";
  const RTL = new Set(["ar", "he", "fa", "ur"]);
  const CATALOG = [
    { code: "en", native: "English" },
    { code: "es", native: "Español" },
    { code: "fr", native: "Français" },
    { code: "de", native: "Deutsch" },
    { code: "pt", native: "Português" },
    { code: "ar", native: "العربية" },
    { code: "hi", native: "हिन्दी" },
    { code: "kn", native: "ಕನ್ನಡ" },
    { code: "ta", native: "தமிழ்" },
    { code: "ml", native: "മലയാളം" },
    { code: "te", native: "తెలుగు" },
    { code: "bn", native: "বাংলা" },
    { code: "zh", native: "中文" },
    { code: "ja", native: "日本語" }
  ];
  const CACHE = {};
  let dict = {};
  let locale = "en";
  let enabled = ["en"];
  let base = "/locales";
  const listeners = [];
  let localeRequest = 0;
  let textKeys = new Map(), textPatterns = [], sourceText = new Map();
  const renderedText = new WeakMap();
  let chromeObserver;

  // Legacy UI (preview, dialogs and directory) contains plain English labels.
  // Translate only dictionary-backed text, never input values or map assets.
  // Remember the source so changing languages also updates already open panels.
  function indexText() {
    textKeys = new Map(); textPatterns = []; sourceText = new Map();
    const walk = (obj, prefix) => Object.entries(obj || {}).forEach(([key, value]) => {
      const path = prefix ? prefix + '.' + key : key;
      if (typeof value === 'object') { walk(value, path); return; }
      if (typeof value !== 'string' || !value.trim()) return;
      if (!value.includes('{{')) {
        textKeys.set(value.trim(), path);
        Object.values(CACHE).forEach(data => {
          const translated = lookup(data, path);
          if (translated) sourceText.set(translated.trim(), value.trim());
        });
        return;
      }
      const variants = new Set([value, ...Object.values(CACHE).map(data => lookup(data,path)).filter(Boolean)]);
      for (const variant of variants) {
        const names = [], literals = [];
        const pattern = variant.split(/(\{\{\w+\}\})/).map(part => {
          if (/^\{\{\w+\}\}$/.test(part)) { names.push(part.slice(2,-2)); return '(.+?)'; }
          literals.push(part);
          return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }).join('');
        const hint = literals.sort((a,b)=>b.length-a.length)[0] || '';
        textPatterns.push({key:path, names, hint, regex:new RegExp('^' + pattern + '$')});
      }
    });
    walk(CACHE.en?.common, 'common'); walk(CACHE.en?.viewer, 'viewer');
  }
  function text(value) {
    const source = String(value ?? ''), raw = source.trim(), trimmed = sourceText.get(raw) || raw;
    if (!raw || /^[\d\s:./+−–—%-]+$/.test(raw)) return source;
    const key = textKeys.get(trimmed);
    let result = key ? t(key) : null;
    if (result == null) {
      for (const item of textPatterns) {
        if (item.hint && !trimmed.includes(item.hint)) continue;
        const match = trimmed.match(item.regex);
        if (!match) continue;
        const vars = Object.fromEntries(item.names.map((name,i)=>[name,match[i+1]]));
        result = t(item.key, vars); break;
      }
    }
    return result == null ? source : source.replace(raw, () => result);
  }
  const CHROME = '#ui, #overviewDirectory, #mpDock, #mpRouteGuidance, #mpInstr, #mpDistHud, #wfArrivedCard';
  const SKIP = 'script,style,canvas,iframe,textarea,input,.ms,.material-symbols-outlined,[data-i18n],[data-i18n-html],[translate="no"],#appLanguage';
  function translateNode(node) {
    if (node.nodeType !== 3 || !node.parentElement?.closest(CHROME) || node.parentElement.closest(SKIP)) return;
    const previous = renderedText.get(node);
    const source = previous && previous.output === node.nodeValue ? previous.source : node.nodeValue;
    const output = text(source);
    renderedText.set(node, {source, output});
    if (node.nodeValue !== output) node.nodeValue = output;
  }
  function translateChrome(root = document) {
    if (root.nodeType === 3) { translateNode(root); return; }
    if (root.nodeType === 1 && root.closest(SKIP)) return;
    const walker = document.createTreeWalker(root, 4);
    while (walker.nextNode()) translateNode(walker.currentNode);
  }
  function observeChrome() {
    if (chromeObserver || !document.body || !global.MutationObserver) return;
    chromeObserver = new MutationObserver(records => {
      const changed = new Set();
      records.forEach(record => {
        if (record.type === 'characterData') changed.add(record.target);
        else record.addedNodes.forEach(node => changed.add(node));
      });
      for (const node of changed) {
        if (!node.isConnected) continue;
        if (node.nodeType === 3 || node.nodeType === 1 && (node.closest(CHROME) || node.querySelector(CHROME))) translateChrome(node);
      }
    });
    chromeObserver.observe(document.body, {childList:true, subtree:true, characterData:true});
  }

  function lookup(obj, key) {
    if (!obj || !key) return undefined;
    if (Object.prototype.hasOwnProperty.call(obj, key) && typeof obj[key] === "string") return obj[key];
    const parts = key.split(".");
    let cur = obj;
    for (const p of parts) {
      if (cur == null || typeof cur !== "object") return undefined;
      cur = cur[p];
    }
    return typeof cur === "string" ? cur : undefined;
  }

  function t(key, vars) {
    let s = lookup(dict, key);
    if (s == null && locale !== "en" && CACHE.en) s = lookup(CACHE.en, key);
    if (s == null) s = key;
    if (!vars) return s;
    return s.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ""));
  }

  function normalizeEnabled(list) {
    const allow = new Set(CATALOG.map(c => c.code));
    const s = new Set();
    (Array.isArray(list) ? list : ["en"]).forEach(c => { if (allow.has(c)) s.add(c); });
    s.add("en");
    return CATALOG.map(c => c.code).filter(c => s.has(c));
  }

  function resolveBase(explicit) {
    if (explicit) return explicit.replace(/\/?$/, "");
    // Prefer absolute /locales (FastAPI mount / viewer symlink); fall back to relative.
    const path = location.pathname || "/";
    if (path.indexOf("/admin") === 0) return "/locales";
    return "/locales";
  }

  async function fetchLocale(code) {
    if (CACHE[code]) return CACHE[code];
    const r = await fetch(base + "/" + code + ".json", { cache: "no-cache" });
    if (!r.ok) throw new Error("locale " + code + " " + r.status);
    const j = await r.json();
    CACHE[code] = j;
    return j;
  }

  function applyDocument(code, meta) {
    const dir = (meta && meta.dir) || (RTL.has(code) ? "rtl" : "ltr");
    document.documentElement.lang = code;
    document.documentElement.dir = dir;
    document.documentElement.setAttribute("data-locale", code);
  }

  function applyDom(root) {
    const scope = root || document;
    scope.querySelectorAll("[data-i18n]").forEach(el => {
      const k = el.getAttribute("data-i18n");
      if (k) el.textContent = t(k);
    });
    scope.querySelectorAll("[data-i18n-html]").forEach(el => {
      const k = el.getAttribute("data-i18n-html");
      if (k) el.innerHTML = t(k);
    });
    scope.querySelectorAll("[data-i18n-placeholder]").forEach(el => {
      const k = el.getAttribute("data-i18n-placeholder");
      if (k) el.setAttribute("placeholder", t(k));
    });
    scope.querySelectorAll("[data-i18n-aria-label]").forEach(el => {
      const k = el.getAttribute("data-i18n-aria-label");
      if (k) el.setAttribute("aria-label", t(k));
    });
    scope.querySelectorAll("[data-i18n-title]").forEach(el => {
      const k = el.getAttribute("data-i18n-title");
      if (k) el.setAttribute("title", t(k));
    });
  }

  async function setLocale(code, opts) {
    const request = ++localeRequest;
    opts = opts || {};
    if (!CATALOG.some(c => c.code === code)) code = "en";
    if (!enabled.includes(code)) code = enabled[0] || "en";
    let data;
    try {
      data = await fetchLocale(code);
    } catch (e) {
      if (code !== "en") {
        code = "en";
        data = await fetchLocale("en");
      } else throw e;
    }
    if (!CACHE.en && code !== "en") {
      try { await fetchLocale("en"); } catch (e) { /* ignore */ }
    }
    if (request !== localeRequest) return locale;
    dict = data;
    locale = code;
    indexText();
    if (opts.persist !== false) {
      try { localStorage.setItem(LS, code); } catch (e) { /* ignore */ }
    }
    applyDocument(code, data.meta);
    applyDom();
    listeners.slice().forEach(fn => { try { fn(code); } catch (e) { console.error(e); } });
    document.querySelectorAll(CHROME).forEach(root => translateChrome(root));
    observeChrome();
    return code;
  }

  function setEnabled(list) {
    enabled = normalizeEnabled(list);
    if (!enabled.includes(locale)) {
      return setLocale(enabled[0] || "en");
    }
    return Promise.resolve(locale);
  }

  function enabledCatalog() {
    return CATALOG.filter(c => enabled.includes(c.code));
  }

  function mountSwitcher(el, opts) {
    if (!el) return null;
    opts = opts || {};
    const sel = document.createElement("select");
    sel.className = (opts.className || "wf-lang-switch") + "";
    sel.setAttribute("aria-label", t("common.language"));
    function refill() {
      const cur = locale;
      sel.innerHTML = "";
      enabledCatalog().forEach(c => {
        const o = document.createElement("option");
        o.value = c.code;
        o.textContent = c.native;
        if (c.code === cur) o.selected = true;
        sel.appendChild(o);
      });
      sel.hidden = enabledCatalog().length < 2 && !opts.alwaysShow;
    }
    refill();
    sel.onchange = () => { setLocale(sel.value); };
    el.innerHTML = "";
    if (opts.label !== false) {
      const lab = document.createElement("label");
      lab.className = "wf-lang-label";
      lab.appendChild(document.createTextNode(""));
      const span = document.createElement("span");
      span.setAttribute("data-i18n", "common.language");
      span.textContent = t("common.language");
      lab.appendChild(span);
      lab.appendChild(sel);
      el.appendChild(lab);
    } else {
      el.appendChild(sel);
    }
    const unsub = onChange(() => { refill(); sel.setAttribute("aria-label", t("common.language")); applyDom(el); });
    return { el: sel, refresh: refill, destroy: unsub };
  }

  function onChange(fn) {
    listeners.push(fn);
    return () => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  async function init(opts) {
    opts = opts || {};
    base = resolveBase(opts.base);
    enabled = normalizeEnabled(opts.enabled);
    let want = opts.locale;
    if (!want) {
      try { want = localStorage.getItem(LS) || ""; } catch (e) { want = ""; }
    }
    if (!want || !enabled.includes(want)) want = enabled[0] || "en";
    await setLocale(want, { persist: !!localStorage.getItem(LS) });
    return api;
  }

  const api = {
    t, text, init, setLocale, setEnabled, getLocale: () => locale, getEnabled: () => enabled.slice(),
    catalog: CATALOG, enabledCatalog, applyDom, mountSwitcher, onChange, RTL,
    ready: null
  };
  global.WFi18n = api;
})(typeof window !== "undefined" ? window : globalThis);
