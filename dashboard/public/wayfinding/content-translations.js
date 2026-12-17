/* Public translation snapshot exported from Studio. Live authored values win. */
(function (global) {
  const clean = value => Object.fromEntries(Object.entries(value || {}).filter(([key,text]) =>
    /^[a-z]{2}(?:-[A-Za-z]+)?$/.test(key) && typeof text === 'string' && text.trim()));
  function merge(fallback, current, english) {
    // Never attach translations of an old name to an independently renamed POI.
    const saved = clean(fallback), fresh = clean(current);
    const sameName = !saved.en || !english || saved.en.trim() === english.trim();
    return {...(sameName ? saved : {}), ...fresh, en:english || fresh.en || saved.en || ''};
  }
  const pending = new Map();
  function load(slug) {
    if (slug !== 'uncc-main-campus') return Promise.resolve({});
    if (!pending.has(slug)) pending.set(slug, fetch(new URL('locales/uncc-content.json?v=1', document.baseURI))
      .then(r => r.ok ? r.json() : {}).then(data => data.building === slug ? data : {}).catch(() => ({})));
    return pending.get(slug);
  }
  global.WFContentTranslations = {merge, load};
})(window);
