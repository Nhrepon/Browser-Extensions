/*
 * KW Sidebar – background service worker (v1.1)
 * Author: Nur Hossain Repon | http://nhrepon.com/
 *
 * Message types:
 *   suggest : Google Autocomplete suggestions
 *   trends  : Google Trends (unofficial endpoints, best effort) – timeline + top/rising queries
 *   opr     : Open PageRank domain authority (needs a free API key saved in settings)
 *   api     : your own local/remote data API (volume, CPC, difficulty…)
 *   push    : send the analysed results page to your API (POST /api/serp), opt-in
 */

/* ---------- Autocomplete ---------- */
async function fetchSuggestions(query, lang) {
  const url =
    'https://suggestqueries.google.com/complete/search?client=firefox&hl=' +
    encodeURIComponent(lang || 'en') + '&q=' + encodeURIComponent(query);
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json = await res.json();
  return Array.isArray(json[1]) ? json[1] : [];
}

/* ---------- Google Trends (unofficial) ---------- */
const stripGuard = (txt) => JSON.parse(txt.slice(txt.indexOf('{')));

async function trendsGet(url) {
  const res = await fetch(url, { credentials: 'include' });
  if (res.status === 429) throw new Error('Google Trends rate-limited this request (429). Try again later.');
  if (!res.ok) throw new Error('Google Trends HTTP ' + res.status);
  return stripGuard(await res.text());
}

async function fetchTrends(q, geo) {
  const tz = new Date().getTimezoneOffset();
  const exploreReq = {
    comparisonItem: [{ keyword: q, geo: geo || '', time: 'today 12-m' }],
    category: 0,
    property: '',
  };
  const explore = await trendsGet(
    'https://trends.google.com/trends/api/explore?hl=en-US&tz=' + tz +
    '&req=' + encodeURIComponent(JSON.stringify(exploreReq))
  );
  const widgets = explore.widgets || [];
  const ts = widgets.find((w) => w.id === 'TIMESERIES');
  const rq = widgets.find((w) => w.id === 'RELATED_QUERIES');
  if (!ts) throw new Error('No trend widget returned');

  const line = await trendsGet(
    'https://trends.google.com/trends/api/widgetdata/multiline?hl=en-US&tz=' + tz +
    '&req=' + encodeURIComponent(JSON.stringify(ts.request)) +
    '&token=' + encodeURIComponent(ts.token)
  );
  const timeline = ((line.default && line.default.timelineData) || []).map((p) => ({
    t: Number(p.time) * 1000,
    v: (p.value && p.value[0]) || 0,
  }));

  let top = [], rising = [];
  if (rq) {
    try {
      const rel = await trendsGet(
        'https://trends.google.com/trends/api/widgetdata/relatedsearches?hl=en-US&tz=' + tz +
        '&req=' + encodeURIComponent(JSON.stringify(rq.request)) +
        '&token=' + encodeURIComponent(rq.token)
      );
      const lists = (rel.default && rel.default.rankedList) || [];
      const pick = (l) => ((l && l.rankedKeyword) || []).slice(0, 10)
        .map((k) => ({ query: k.query, value: k.formattedValue }));
      top = pick(lists[0]);
      rising = pick(lists[1]);
    } catch (_) { /* related queries are optional */ }
  }
  return { timeline, top, rising };
}

/* ---------- Open PageRank (domain authority) ---------- */
async function fetchOpr(domains) {
  const store = await chrome.storage.local.get(['nhrOprKey', 'nhrOprCache']);
  const key = store.nhrOprKey;
  if (!key) throw new Error('No Open PageRank key saved');
  const cache = store.nhrOprCache || {};
  const now = Date.now();
  const TTL = 7 * 24 * 3600 * 1000; // cache a week to save your monthly quota
  const out = {};
  const need = [];
  for (const d of domains.slice(0, 100)) {
    const c = cache[d];
    if (c && now - c.t < TTL) out[d] = c.v; else need.push(d);
  }
  if (need.length) {
    const res = await fetch('https://openpagerank.keywordseverywhere.com/v1/domains/bulk', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ domains: need, include_history: false }),
    });
    if (!res.ok) {
      let msg = 'Open PageRank HTTP ' + res.status;
      try { const j = await res.json(); if (j.error && j.error.message) msg = j.error.message; } catch (_) {}
      throw new Error(msg);
    }
    const json = await res.json();
    for (const r of json.results || []) {
      const v = r.found ? r.open_page_rank : null;
      out[r.domain] = v;
      cache[r.domain] = { t: now, v };
    }
    if (Object.keys(cache).length > 3000) for (const k of Object.keys(cache)) delete cache[k];
    await chrome.storage.local.set({ nhrOprCache: cache });
  }
  return out;
}

/* ---------- Your own data API (e.g. local SQLite tool) ---------- */
async function fetchLocalApi(q, geo) {
  const { nhrApiUrl } = await chrome.storage.local.get('nhrApiUrl');
  if (!nhrApiUrl) throw new Error('No API URL set');
  const u = new URL(nhrApiUrl);
  u.searchParams.set('q', q);
  if (geo) u.searchParams.set('country', geo);
  const res = await fetch(u.toString());
  if (!res.ok) throw new Error('API HTTP ' + res.status);
  return res.json();
}

/* ---------- Push a results-page snapshot to your local SEO Hub ---------- */
async function pushSerp(payload) {
  const { nhrApiUrl, nhrPush } = await chrome.storage.local.get(['nhrApiUrl', 'nhrPush']);
  if (!nhrApiUrl || !nhrPush) throw new Error('SERP push is disabled');
  const res = await fetch(new URL('/api/serp', nhrApiUrl).toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('API HTTP ' + res.status);
  return res.json();
}

/* ---------- Router ---------- */
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;
  let job;
  switch (msg.type) {
    case 'suggest':
      job = Promise.all((msg.queries || []).slice(0, 12).map((q) => fetchSuggestions(q, msg.lang).catch(() => [])));
      break;
    case 'trends': job = fetchTrends(msg.q, msg.geo); break;
    case 'opr': job = fetchOpr(msg.domains || []); break;
    case 'api': job = fetchLocalApi(msg.q, msg.geo); break;
    case 'push': job = pushSerp(msg.payload); break;
    default: return;
  }
  job.then((data) => sendResponse({ ok: true, data }))
     .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true; // async response
});
