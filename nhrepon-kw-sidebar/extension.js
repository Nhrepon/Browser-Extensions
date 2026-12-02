/*!
 * KW Sidebar – content script (extension.js) v1.2
 * Keyword details on the right side of search result pages.
 * Author: Nur Hossain Repon | http://nhrepon.com/
 */
(() => {
  'use strict';

  const AUTHOR = { name: 'Nur Hossain Repon', url: 'http://nhrepon.com/' };
  const HOST_ID = 'nhr-kw-sidebar-host';

  /* ---------------------------------------------------------------
   * Search engines (selectors are best-effort; markup changes often)
   * ------------------------------------------------------------- */
  const ENGINES = [
    {
      id: 'google', match: (h) => /(^|\.)google\./.test(h), param: 'q',
      mount: ['#rhs'],
      links: ['#search a:has(h3)', '#rso a:has(h3)', '#search a h3'],
      count: ['#result-stats'],
      related: ['#botstuff a[href^="/search?"]', '#bres a[href^="/search?"]'],
      paa: ['[data-q]'],
      ads: ['#tads [data-text-ad]', '#tads .uEierd', '#tadsb [data-text-ad]'],
      features: {
        'People also ask': ['[data-q]', '.related-question-pair'],
        'Featured snippet': ['.xpdopen', '.hgKElc'],
        'Video': ['a[href*="youtube.com/watch"]'],
        'Shopping': ['.pla-unit', '.commercial-unit-desktop-top'],
        'Local pack': ['[data-local-attribute]', '.VkpGBb'],
        'Knowledge panel': ['#rhs [data-attrid="title"]', '.kp-wholepage'],
      },
    },
    {
      id: 'bing', match: (h) => /(^|\.)bing\.com$/.test(h), param: 'q',
      mount: ['#b_context'],
      links: ['li.b_algo h2 a'],
      count: ['.sb_count'],
      related: ['.b_rs li a', '.b_rrsr li a'],
      paa: ['.df_qntext', '.b_ans .rwrl_pri'],
      ads: ['.b_ad li.b_adLastChild', '.b_ad ul > li'],
      features: {
        'People also ask': ['.df_qntext', '.b_ans .rwrl_pri'],
        'Video': ['.mc_vtvc', '.vrhdata'],
        'Images': ['.imgpt'],
        'Shopping': ['.b_adSlug', '.pa_content'],
      },
    },
    {
      id: 'duckduckgo', match: (h) => /(^|\.)duckduckgo\.com$/.test(h), param: 'q',
      mount: ['.sidebar-modules', '#sidebar'],
      links: ['a[data-testid="result-title-a"]', 'article h2 a'],
      count: [], related: ['[data-testid="related-searches"] a', '.related-searches a'],
      paa: [], ads: ['[data-testid="ad"]', '.result--ad'], features: {},
    },
    {
      id: 'yahoo', match: (h) => /(^|\.)search\.yahoo\.com$/.test(h), param: 'p',
      mount: ['#right'],
      links: ['#web h3.title a', '#web .compTitle a'],
      count: ['.compPagination', '.fz-14.lh-22'],
      related: ['.AlsoTry a'], paa: [], ads: ['.searchCenterTopAds li'], features: {},
    },
  ];

  const BIG_DOMAINS = new Set([
    'wikipedia.org', 'youtube.com', 'amazon.com', 'facebook.com', 'reddit.com', 'quora.com',
    'pinterest.com', 'linkedin.com', 'medium.com', 'forbes.com', 'nytimes.com', 'bbc.com',
    'cnn.com', 'healthline.com', 'webmd.com', 'ebay.com', 'walmart.com', 'twitter.com', 'x.com',
    'instagram.com', 'tiktok.com', 'github.com', 'stackoverflow.com', 'imdb.com', 'yelp.com',
    'tripadvisor.com', 'indeed.com', 'investopedia.com', 'nih.gov', 'gov.uk',
  ]);
  // Forums / user-generated platforms – usually beatable results
  const UGC_DOMAINS = new Set([
    'reddit.com', 'quora.com', 'pinterest.com', 'medium.com', 'facebook.com', 'linkedin.com',
    'tumblr.com', 'blogspot.com', 'wordpress.com', 'substack.com', 'github.io',
    'stackexchange.com', 'stackoverflow.com', 'tiktok.com', 'instagram.com', 'x.com', 'twitter.com',
  ]);

  /* ---------------------------------------------------------------
   * Helpers
   * ------------------------------------------------------------- */
  const $$ = (sels, root = document) => {
    for (const s of sels || []) {
      try { const f = root.querySelectorAll(s); if (f.length) return [...f]; } catch (_) {}
    }
    return [];
  };
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const avg = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);

  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  const compact = (n) => {
    if (n == null) return '—';
    if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(n);
  };

  const rootDomain = (url) => {
    try {
      const host = new URL(url, location.href).hostname.replace(/^www\./, '');
      const p = host.split('.');
      if (p.length > 2 && /^(co|com|org|net|gov|ac)$/.test(p[p.length - 2])) return p.slice(-3).join('.');
      return p.slice(-2).join('.');
    } catch (_) { return ''; }
  };

  function sendMessage(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) return resolve(null);
          resolve(res);
        });
      } catch (_) { resolve(null); }
    });
  }

  async function getSettings() {
    try {
      const o = await chrome.storage.local.get(['nhrCollapsed', 'nhrGeo', 'nhrApiUrl', 'nhrOprKey', 'nhrPush']);
      return { collapsed: !!o.nhrCollapsed, geo: (o.nhrGeo || '').toUpperCase(), apiUrl: o.nhrApiUrl || '', hasOpr: !!o.nhrOprKey, push: !!o.nhrPush };
    } catch (_) { return { collapsed: false, geo: '', apiUrl: '', hasOpr: false, push: false }; }
  }

  /* ---------------------------------------------------------------
   * Analysis
   * ------------------------------------------------------------- */
  function detectIntent(q) {
    const s = q.toLowerCase();
    if (/\b(buy|price|prices|cheap|cheapest|discount|coupon|order|deal|deals|for sale|near me|hire|pricing|cost)\b/.test(s)) return 'Transactional';
    if (/\b(best|top|review|reviews|vs|versus|compare|comparison|alternative|alternatives)\b/.test(s)) return 'Commercial';
    if (/\b(login|log in|sign in|signin|official|website|homepage)\b|\.(com|net|org)\b/.test(s)) return 'Navigational';
    return 'Informational';
  }

  function parseResultCount(engine) {
    const el = $$(engine.count)[0];
    if (!el) return null;
    const txt = el.textContent.replace(/\u00a0/g, ' ');
    const m = txt.match(/([\d][\d.,\s]*)\s*(results|result|ফলাফল)/i) || txt.match(/([\d][\d.,]*)/);
    if (!m) return null;
    const n = parseInt(m[1].replace(/[^\d]/g, ''), 10);
    return Number.isFinite(n) ? n : null;
  }

  function collectSerp(engine, query) {
    const clean = (t) => (t || '').replace(/\s+/g, ' ').trim();
    const results = [];
    const seenHref = new Set();
    for (const el of $$(engine.links)) {
      const a = el.closest ? (el.closest('a') || el) : el;
      const href = a.href || '';
      if (!/^https?:/.test(href) || seenHref.has(href)) continue;
      const d = rootDomain(href);
      if (!d || /(google|bing|yahoo|duckduckgo)\./.test(d)) continue;
      seenHref.add(href);
      const title = clean((a.querySelector && a.querySelector('h3, h2') || a).textContent);
      results.push({ domain: d, title });
      if (results.length >= 10) break;
    }
    const domains = [...new Set(results.map((r) => r.domain))];

    const qLow = query.toLowerCase();
    const norm = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    const qn = norm(query);
    const exactTitleMatches = results.filter((r) => norm(r.title).includes(qn)).length;

    const related = [...new Set($$(engine.related).map((a) => clean(a.textContent)))]
      .filter((t) => t && t.toLowerCase() !== qLow && t.length < 120).slice(0, 12);
    const paa = [...new Set($$(engine.paa).map((el) => clean(el.getAttribute('data-q') || el.textContent)))]
      .filter((t) => t && t.length < 160).slice(0, 8);

    const features = Object.entries(engine.features || {})
      .filter(([, sels]) => $$(sels).length > 0).map(([name]) => name);

    const adsCount = $$(engine.ads).length;
    const resultCount = parseResultCount(engine);
    const bigCount = results.filter((r) => BIG_DOMAINS.has(r.domain)).length;
    const ugcCount = results.filter((r) => UGC_DOMAINS.has(r.domain)).length;

    // Heuristic difficulty (0–100) used until real authority data is available
    let difficulty = null;
    if (domains.length) {
      const comp = resultCount ? clamp((Math.log10(resultCount) - 4) * 10, 0, 60) : 25;
      difficulty = Math.round(clamp(comp + bigCount * 4, 0, 100));
    }
    return { results, domains, titles: results.map((r) => r.title), related, paa, features,
             adsCount, resultCount, bigCount, ugcCount, exactTitleMatches, difficulty };
  }

  // Difficulty: your API value > authority-based (Open PageRank) > heuristic
  function effectiveDifficulty(s) {
    if (s.api && typeof s.api.difficulty === 'number') return { value: Math.round(s.api.difficulty), source: 'your API' };
    if (s.opr) {
      const scores = s.serp.domains.map((d) => s.opr[d]).filter((n) => typeof n === 'number');
      if (scores.length >= 3) {
        const authority = avg(scores) * 10;
        const blended = Math.round(0.7 * authority + 0.3 * (s.serp.difficulty ?? authority));
        return { value: clamp(blended, 0, 100), source: 'authority-based' };
      }
    }
    return s.serp.difficulty == null ? null : { value: s.serp.difficulty, source: 'estimate' };
  }

  function difficultyLabel(d) {
    if (d == null) return { text: '—', cls: '' };
    if (d < 30) return { text: 'Easy', cls: 'good' };
    if (d < 55) return { text: 'Medium', cls: 'mid' };
    if (d < 75) return { text: 'Hard', cls: 'warn' };
    return { text: 'Very hard', cls: 'bad' };
  }

  // "Ranking possibility": how realistic it is for a smaller site to rank on page 1
  function possibility(s) {
    const sp = s.serp;
    const diff = effectiveDifficulty(s);
    if (!sp.domains.length || !diff) return null;
    let score = 100 - diff.value;
    const why = [];
    const weakAuth = s.opr ? sp.domains.filter((d) => typeof s.opr[d] === 'number' && s.opr[d] < 4).length : 0;
    if (weakAuth) { score += Math.min(20, weakAuth * 5); why.push(weakAuth + ' low-authority site' + (weakAuth > 1 ? 's' : '') + ' ranking'); }
    if (sp.ugcCount) { score += Math.min(15, sp.ugcCount * 5); why.push(sp.ugcCount + ' forum/UGC result' + (sp.ugcCount > 1 ? 's' : '')); }
    if (sp.titles.length) {
      const mismatch = 1 - sp.exactTitleMatches / sp.titles.length;
      score += Math.round(mismatch * 10);
      if (mismatch >= 0.6) why.push('few exact-match titles');
    }
    const words = s.query.split(/\s+/).filter(Boolean).length;
    if (words >= 4) { score += 8; why.push('long-tail (' + words + ' words)'); }
    else if (words === 3) score += 4;
    if (sp.bigCount >= 4) why.push(sp.bigCount + ' big brands on page 1');
    if (diff.value >= 75) why.push('high competition');
    score = clamp(Math.round(score), 0, 100);
    const label = score >= 60 ? { text: 'High', cls: 'good' } : score >= 35 ? { text: 'Medium', cls: 'mid' } : { text: 'Low', cls: 'bad' };
    return { score, label, why };
  }

  // Commercial value proxy from ads on the SERP (not real CPC)
  function commercialValue(s) {
    const n = s.serp.adsCount;
    const boost = /Transactional|Commercial/.test(s.intent) ? 1 : 0;
    const level = n + boost;
    if (level >= 4) return { text: 'High', cls: 'good', note: n + ' ads' };
    if (level >= 2) return { text: 'Medium', cls: 'mid', note: n + ' ads' };
    return { text: 'Low', cls: 'warn', note: n + ' ads' };
  }

  function trendStats(tl) {
    const v = (tl || []).map((p) => p.v);
    if (v.length < 12) return null;
    const last = avg(v.slice(-8));
    const prev = avg(v.slice(-16, -8));
    const first = avg(v.slice(0, 8));
    const recentChange = prev ? Math.round(((last - prev) / prev) * 100) : null;
    const yearChange = first ? Math.round(((last - first) / first) * 100) : null;
    const peakIdx = v.indexOf(Math.max(...v));
    const peakMonth = new Date(tl[peakIdx].t).toLocaleString('en', { month: 'long' });
    const mean = avg(v);
    const spiky = mean > 0 && Math.max(...v) / mean > 2.2;
    const basis = recentChange == null ? 0 : recentChange;
    const direction = basis >= 15 ? 'Rising' : basis <= -15 ? 'Declining' : 'Stable';
    return { values: v, recentChange, yearChange, peakMonth, spiky, direction, mean: Math.round(mean) };
  }

  /* ---------------------------------------------------------------
   * Styles (Shadow DOM)
   * ------------------------------------------------------------- */
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .panel { --bg:#fff; --fg:#1f2937; --muted:#6b7280; --line:#e5e7eb; --card:#f8fafc;
      --brand:#ff6b2c; --good:#16a34a; --mid:#d97706; --warn:#ea580c; --bad:#dc2626;
      font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;
      color:var(--fg); background:var(--bg); border:1px solid var(--line); border-radius:12px;
      box-shadow:0 4px 18px rgba(0,0,0,.08); overflow:hidden; width:100%; }
    @media (prefers-color-scheme: dark) {
      .panel { --bg:#1f2125; --fg:#e5e7eb; --muted:#9ca3af; --line:#33373d; --card:#2a2d33; } }
    header { display:flex; align-items:center; gap:6px; padding:10px 12px;
      background:linear-gradient(135deg,#ff6b2c,#ff9a3c); color:#fff; }
    header .logo { font-weight:800; letter-spacing:.2px; }
    header .sp { flex:1; }
    header button { all:unset; cursor:pointer; padding:2px 8px; border-radius:6px; background:rgba(255,255,255,.22); font-size:12px; }
    header button:hover { background:rgba(255,255,255,.35); }
    .body { padding:12px; max-height:78vh; overflow:auto; }
    .kw { font-size:16px; font-weight:700; word-break:break-word; margin-bottom:10px; }
    .grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:10px; }
    .card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:8px 10px; min-width:0; }
    .card.full { grid-column:1/-1; }
    .card .l { color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:.4px; }
    .card .v { font-size:18px; font-weight:700; }
    .card .s { color:var(--muted); font-size:11px; }
    .good{color:var(--good)} .mid{color:var(--mid)} .warn{color:var(--warn)} .bad{color:var(--bad)}
    h4 { margin:14px 0 6px; font-size:12px; text-transform:uppercase; letter-spacing:.5px; color:var(--muted); }
    ul { list-style:none; margin:0; padding:0; }
    li { display:flex; align-items:center; gap:6px; padding:5px 0; border-bottom:1px dashed var(--line); }
    li:last-child { border-bottom:0; }
    li a, li span.t { flex:1; color:inherit; text-decoration:none; word-break:break-word; }
    li a:hover { color:var(--brand); text-decoration:underline; }
    .mini { all:unset; cursor:pointer; color:var(--muted); font-size:11px; padding:1px 6px; border:1px solid var(--line); border-radius:6px; }
    .mini:hover { color:var(--brand); border-color:var(--brand); }
    .tag { color:var(--muted); font-size:11px; padding:1px 6px; border:1px solid var(--line); border-radius:6px; }
    .bar { height:6px; border-radius:4px; background:var(--line); overflow:hidden; margin-top:4px; }
    .bar > i { display:block; height:100%; background:var(--brand); }
    .chips { display:flex; flex-wrap:wrap; gap:5px; margin-top:6px; }
    .chip { font-size:11px; padding:2px 8px; border-radius:999px; background:var(--card); border:1px solid var(--line); }
    .spark { width:100%; height:46px; display:block; margin:4px 0; }
    .spark .area { fill:rgba(255,107,44,.18); }
    .spark .line { fill:none; stroke:var(--brand); stroke-width:2; vector-effect:non-scaling-stroke; }
    .actions { display:flex; gap:6px; flex-wrap:wrap; margin-top:12px; }
    .btn { all:unset; cursor:pointer; padding:6px 10px; border-radius:8px; background:var(--brand); color:#fff; font-weight:600; font-size:12px; }
    .btn.alt { background:var(--card); color:var(--fg); border:1px solid var(--line); }
    .note { color:var(--muted); font-size:11px; margin-top:10px; }
    .empty { color:var(--muted); font-style:italic; padding:4px 0; }
    .err { color:var(--warn); font-size:12px; }
    .settings { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:10px; margin-bottom:10px; display:grid; gap:6px; }
    .settings label { font-size:11px; color:var(--muted); }
    .settings input[type=checkbox] { width:auto; margin-right:4px; }
    .settings input { width:100%; padding:6px 8px; border-radius:6px; border:1px solid var(--line); background:var(--bg); color:var(--fg); font:inherit; }
    footer { padding:8px 12px; border-top:1px solid var(--line); font-size:11px; color:var(--muted); display:flex; justify-content:space-between; gap:8px; }
    footer a { color:var(--brand); text-decoration:none; font-weight:600; }
    .collapsed .body, .collapsed footer { display:none; }
  `;

  /* ---------------------------------------------------------------
   * UI
   * ------------------------------------------------------------- */
  let state = null;
  let collapsed = false;
  let lastQuery = null;
  let runId = 0;

  function copy(text, btn) {
    const done = () => { if (btn) { const old = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => (btn.textContent = old), 900); } };
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject())
      .then(done).catch(() => {
        const ta = h('textarea', { style: 'position:fixed;opacity:0' }); ta.value = text;
        document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); done();
      });
  }

  function searchUrl(engine, q) {
    const u = new URL(location.href); u.search = ''; u.searchParams.set(engine.param, q); return u.toString();
  }

  function kwList(engine, items, emptyText) {
    if (!items || !items.length) return h('div', { class: 'empty' }, emptyText);
    return h('ul', {}, items.map((k) => h('li', {},
      h('a', { href: searchUrl(engine, typeof k === 'string' ? k : k.query) }, typeof k === 'string' ? k : k.query),
      typeof k === 'string' ? null : h('span', { class: 'tag' }, k.value),
      h('button', { class: 'mini', title: 'Copy keyword', onclick: (e) => copy(typeof k === 'string' ? k : k.query, e.target) }, 'copy')
    )));
  }

  function spark(values) {
    const NS = 'http://www.w3.org/2000/svg';
    const W = 300, H = 46, pad = 3, n = values.length, max = Math.max(...values, 1);
    const pts = values.map((v, i) => [pad + (i * (W - 2 * pad)) / Math.max(1, n - 1), H - pad - (v / max) * (H - 2 * pad)]);
    const mk = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
    const svg = mk('svg', { viewBox: `0 0 ${W} ${H}`, class: 'spark', preserveAspectRatio: 'none' });
    svg.append(
      mk('polygon', { class: 'area', points: [[pad, H - pad], ...pts, [W - pad, H - pad]].map((p) => p.join(',')).join(' ') }),
      mk('polyline', { class: 'line', points: pts.map((p) => p.join(',')).join(' ') })
    );
    return svg;
  }

  const card = (label, value, cls, sub, full) =>
    h('div', { class: 'card' + (full ? ' full' : '') },
      h('div', { class: 'l' }, label),
      h('div', { class: 'v ' + (cls || '') }, value),
      sub ? h('div', { class: 's' }, sub) : null);

  function trendCard(s) {
    const t = s.trends;
    const box = h('div', { class: 'card full' }, h('div', { class: 'l' }, 'Trend · last 12 months' + (s.settings.geo ? ' · ' + s.settings.geo : ' · worldwide')));
    if (!t || t.status === 'loading') { box.append(h('div', { class: 'empty' }, 'Loading…')); return box; }
    if (t.status === 'error') {
      box.append(h('div', { class: 'err' }, t.error),
        h('button', { class: 'mini', onclick: () => s.retryTrends && s.retryTrends() }, 'Retry'));
      return box;
    }
    const st = t.stats;
    if (!st) { box.append(h('div', { class: 'empty' }, 'Not enough search interest data for this keyword.')); return box; }
    const cls = st.direction === 'Rising' ? 'good' : st.direction === 'Declining' ? 'bad' : 'mid';
    const sign = (n) => (n == null ? '—' : (n > 0 ? '+' : '') + n + '%');
    box.append(
      h('div', { class: 'v ' + cls }, st.direction + ' ', h('span', { class: 's' }, sign(st.recentChange) + ' vs prior 8 wks')),
      spark(st.values),
      h('div', { class: 's' }, `Peak: ${st.peakMonth} · Avg interest: ${st.mean}/100 · 12-mo change: ${sign(st.yearChange)}` + (st.spiky ? ' · seasonal/spiky' : ''))
    );
    return box;
  }

  function settingsEl(s) {
    if (s.settingsEl) return s.settingsEl;
    const geo = h('input', { type: 'text', maxlength: '2', placeholder: 'e.g. BD (blank = worldwide)', value: s.settings.geo });
    const key = h('input', { type: 'password', placeholder: s.settings.hasOpr ? 'Key saved — paste a new one to replace' : 'Free key from Open PageRank (optional)' });
    const api = h('input', { type: 'text', placeholder: 'http://localhost:3000/api/keyword', value: s.settings.apiUrl });
    const push = h('input', { type: 'checkbox' });
    push.checked = s.settings.push;
    const save = async () => {
      const o = { nhrGeo: geo.value.trim().toUpperCase(), nhrApiUrl: api.value.trim(), nhrPush: push.checked };
      if (key.value.trim()) o.nhrOprKey = key.value.trim();
      try { await chrome.storage.local.set(o); } catch (_) {}
      lastQuery = null; run();
    };
    const rm = async () => { try { await chrome.storage.local.remove(['nhrOprKey', 'nhrOprCache']); } catch (_) {} lastQuery = null; run(); };
    s.settingsEl = h('div', { class: 'settings' },
      h('label', {}, 'Trends country code'), geo,
      h('label', {}, 'Open PageRank API key (domain authority → better difficulty)'), key,
      h('label', {}, 'Your data API URL (volume, CPC, difficulty)'), api,
      h('label', {}, push, ' Send results-page snapshots to this API (searches are stored only on your server)'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: save }, 'Save'),
        s.settings.hasOpr ? h('button', { class: 'btn alt', onclick: rm }, 'Remove key') : null)
    );
    return s.settingsEl;
  }

  function exportCsv(s) {
    const rows = [['type', 'keyword', 'value']];
    const pos = possibility(s), diff = effectiveDifficulty(s);
    rows.push(['metric', s.query, '']);
    if (pos) rows.push(['metric', 'ranking_possibility', pos.score]);
    if (diff) rows.push(['metric', 'difficulty_' + diff.source, diff.value]);
    if (s.api) ['volume', 'cpc', 'competition'].forEach((k) => s.api[k] != null && rows.push(['metric', k, s.api[k]]));
    s.ideas.forEach((k) => rows.push(['idea', k, '']));
    s.questions.forEach((k) => rows.push(['question', k, '']));
    s.serp.related.forEach((k) => rows.push(['related', k, '']));
    s.serp.paa.forEach((k) => rows.push(['people-also-ask', k, '']));
    if (s.trends && s.trends.status === 'ok') {
      s.trends.rising.forEach((k) => rows.push(['rising', k.query, k.value]));
      s.trends.top.forEach((k) => rows.push(['top-related', k.query, k.value]));
    }
    s.serp.domains.forEach((d) => rows.push(['top-domain', d, s.opr && s.opr[d] != null ? s.opr[d] : '']));
    const csv = rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
    const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })),
      download: 'keywords-' + s.query.replace(/[^\w]+/g, '-').slice(0, 40) + '.csv' });
    document.body.append(a); a.click(); a.remove();
  }

  function render() {
    const host = document.getElementById(HOST_ID);
    if (!host || !state) return;
    const s = state;
    const diff = effectiveDifficulty(s);
    const dl = difficultyLabel(diff && diff.value);
    const pos = possibility(s);
    const cv = commercialValue(s);
    const words = s.query.split(/\s+/).filter(Boolean).length;
    const allKeywords = [...new Set([...s.ideas, ...s.questions, ...s.serp.related, ...s.serp.paa,
      ...((s.trends && s.trends.rising) || []).map((k) => k.query)])];
    const a = s.api;

    const posCard = pos
      ? h('div', { class: 'card full' },
          h('div', { class: 'l' }, 'Ranking possibility'),
          h('div', { class: 'v ' + pos.label.cls }, pos.score + ' · ' + pos.label.text),
          h('div', { class: 'bar' }, h('i', { style: 'width:' + pos.score + '%' })),
          pos.why.length ? h('div', { class: 'chips' }, pos.why.map((w) => h('span', { class: 'chip' }, w))) : null)
      : card('Ranking possibility', '—', '', 'Waiting for results…', true);
    const diffCard = card(diff && diff.source === 'estimate' ? 'Est. difficulty' : 'Difficulty',
      diff ? diff.value + ' · ' + dl.text : '—', dl.cls, diff ? diff.source : '');
    diffCard.append(h('div', { class: 'bar' }, h('i', { style: 'width:' + ((diff && diff.value) || 0) + '%' })));

    const grid = h('div', { class: 'grid' },
      posCard,
      diffCard,
      card('Intent', s.intent, '', words + ' words · ' + s.query.length + ' chars'),
      card('Results', compact(s.serp.resultCount), '', ''),
      card('Commercial value', cv.text, cv.cls, cv.note + ' (CPC proxy)'),
      a && a.volume != null ? card('Search volume', compact(a.volume), '', a.updatedAt ? 'as of ' + a.updatedAt : 'your API') : null,
      a && a.cpc != null ? card('CPC', '$' + Number(a.cpc).toFixed(2), '', a.competition != null ? 'competition ' + a.competition : '') : null,
      trendCard(s)
    );

    const authList = s.serp.domains.map((d, i) => {
      const o = s.opr && s.opr[d];
      return h('li', {},
        h('span', { class: 't' }, (i + 1) + '. ' + d),
        BIG_DOMAINS.has(d) ? h('span', { class: 'tag' }, 'big brand') : null,
        UGC_DOMAINS.has(d) ? h('span', { class: 'tag' }, 'UGC') : null,
        typeof o === 'number' ? h('span', { class: 'tag', title: 'Open PageRank 0–10' }, 'OPR ' + o.toFixed(1)) : null);
    });

    const panel = h('div', { class: 'panel' + (collapsed ? ' collapsed' : '') },
      h('header', {},
        h('span', { class: 'logo' }, 'KW Sidebar'), h('span', { class: 'sp' }),
        h('button', { title: 'Settings', onclick: () => { s.showSettings = !s.showSettings; render(); } }, '⚙'),
        h('button', { onclick: () => { collapsed = !collapsed; try { chrome.storage.local.set({ nhrCollapsed: collapsed }); } catch (_) {} render(); } }, collapsed ? 'Show' : 'Hide')
      ),
      h('div', { class: 'body' },
        h('div', { class: 'kw' }, s.query),
        s.showSettings ? settingsEl(s) : null,
        grid,

        s.serp.features.length || s.serp.adsCount
          ? [h('h4', {}, 'SERP features'),
             h('div', { class: 'chips' },
               s.serp.features.map((f) => h('span', { class: 'chip' }, f)),
               s.serp.adsCount ? h('span', { class: 'chip' }, s.serp.adsCount + ' ads') : null)]
          : null,

        s.pushState === 'sent' ? h('div', { class: 'note' }, 'Snapshot saved to your SEO Hub.') : null,
        s.pushState === 'error' ? h('div', { class: 'err' }, 'SEO Hub push: ' + s.pushError) : null,
        s.oprState === 'error' ? h('div', { class: 'err' }, 'Open PageRank: ' + s.oprError) : null,
        s.apiState === 'error' ? h('div', { class: 'err' }, 'Your API: ' + s.apiError) : null,

        h('h4', {}, 'Keyword ideas'),
        s.loading ? h('div', { class: 'empty' }, 'Loading…') : kwList(s.engine, s.ideas, 'No suggestions found.'),

        h('h4', {}, 'Questions'),
        s.loading ? h('div', { class: 'empty' }, 'Loading…') : kwList(s.engine, s.questions, 'No question keywords found.'),

        s.trends && s.trends.status === 'ok' && s.trends.rising.length
          ? [h('h4', {}, '🔥 Rising queries (Google Trends)'), kwList(s.engine, s.trends.rising, '')] : null,
        s.trends && s.trends.status === 'ok' && s.trends.top.length
          ? [h('h4', {}, 'Top related queries'), kwList(s.engine, s.trends.top, '')] : null,

        h('h4', {}, 'Related searches'),
        kwList(s.engine, s.serp.related, 'None detected on this page.'),

        s.serp.paa.length ? [h('h4', {}, 'People also ask'), kwList(s.engine, s.serp.paa, '')] : null,

        h('h4', {}, 'Top domains on page 1'),
        authList.length ? h('ul', {}, authList) : h('div', { class: 'empty' }, 'Results not loaded yet.'),
        !s.settings.hasOpr && authList.length
          ? h('div', { class: 'note' }, 'Add a free Open PageRank key in ⚙ to see domain authority and a sharper difficulty score.') : null,

        h('div', { class: 'actions' },
          h('button', { class: 'btn', onclick: (e) => copy(allKeywords.join('\n'), e.target) }, 'Copy all'),
          h('button', { class: 'btn alt', onclick: () => exportCsv(s) }, 'Export CSV'),
          h('a', { class: 'btn alt', target: '_blank', rel: 'noopener', href: 'https://trends.google.com/trends/explore?q=' + encodeURIComponent(s.query) + (s.settings.geo ? '&geo=' + s.settings.geo : '') }, 'Google Trends')
        ),
        h('div', { class: 'note' },
          'Possibility, difficulty (without a key/API) and commercial value are estimates from on-page signals. Exact volume and CPC need a data API (⚙).')
      ),
      h('footer', {},
        h('span', {}, 'By ', h('a', { href: AUTHOR.url, target: '_blank', rel: 'noopener' }, AUTHOR.name)),
        h('a', { href: AUTHOR.url, target: '_blank', rel: 'noopener' }, 'nhrepon.com'))
    );
    host.shadowRoot.replaceChildren(h('style', {}, CSS), panel);
  }

  function mountHost(engine) {
    document.getElementById(HOST_ID)?.remove();
    const host = h('div', { id: HOST_ID });
    host.attachShadow({ mode: 'open' });
    const target = $$(engine.mount)[0];
    if (target) {
      host.style.cssText = 'display:block;margin:0 0 14px 0;width:100%;max-width:100%;';
      target.prepend(host);
    } else {
      host.style.cssText = 'position:fixed;top:90px;right:16px;width:340px;max-width:92vw;z-index:2147483647;';
      document.documentElement.append(host);
    }
    return host;
  }

  /* ---------------------------------------------------------------
   * Main
   * ------------------------------------------------------------- */
  async function run() {
    const engine = ENGINES.find((e) => e.match(location.hostname));
    if (!engine) return;
    const query = (new URLSearchParams(location.search).get(engine.param) || '').trim();
    if (!query) { document.getElementById(HOST_ID)?.remove(); lastQuery = null; return; }
    if (query === lastQuery && document.getElementById(HOST_ID)) return;
    lastQuery = query;
    const id = ++runId;
    const current = () => id === runId;

    const settings = await getSettings();
    collapsed = settings.collapsed;
    mountHost(engine);
    state = {
      engine, query, settings, intent: detectIntent(query), loading: true,
      ideas: [], questions: [], serp: collectSerp(engine, query),
      opr: null, oprState: settings.hasOpr ? 'idle' : 'off', oprError: '',
      trends: { status: 'loading' }, api: null, apiState: settings.apiUrl ? 'loading' : 'off', apiError: '',
      showSettings: false, settingsEl: null, retryTrends: null, pushState: settings.push && settings.apiUrl ? 'idle' : 'off',
    };
    render();

    let oprSig = '';
    const loadOpr = async () => {
      if (!settings.hasOpr || !current() || !state.serp.domains.length) return;
      const sig = state.serp.domains.join(',');
      if (sig === oprSig) return;
      oprSig = sig;
      state.oprState = 'loading';
      const res = await sendMessage({ type: 'opr', domains: state.serp.domains });
      if (!current()) return;
      if (res && res.ok) { state.opr = res.data; state.oprState = 'ok'; }
      else { state.oprState = 'error'; state.oprError = (res && res.error) || 'request failed'; }
      render();
    };

    const loadTrends = async () => {
      state.trends = { status: 'loading' }; render();
      const res = await sendMessage({ type: 'trends', q: query, geo: settings.geo });
      if (!current()) return;
      if (res && res.ok) {
        const tl = res.data.timeline || [];
        state.trends = { status: 'ok', tl, stats: trendStats(tl), top: res.data.top || [], rising: res.data.rising || [] };
      } else {
        state.trends = { status: 'error', error: (res && res.error) || 'Trends unavailable' };
      }
      render();
    };
    state.retryTrends = loadTrends;

    const loadApi = async () => {
      if (!settings.apiUrl) return;
      const res = await sendMessage({ type: 'api', q: query, geo: settings.geo });
      if (!current()) return;
      if (res && res.ok) { state.api = res.data; state.apiState = 'ok'; }
      else { state.apiState = 'error'; state.apiError = (res && res.error) || 'request failed'; }
      render();
    };

    const loadSuggestions = async () => {
      const lang = (document.documentElement.lang || 'en').split('-')[0];
      const ideaQs = [query, query + ' ', 'best ' + query, query + ' for', query + ' vs', query + ' near me'];
      const questionQs = ['how ' + query, 'what ' + query, 'why ' + query, 'can ' + query, 'is ' + query, 'which ' + query];
      const res = await sendMessage({ type: 'suggest', lang, queries: [...ideaQs, ...questionQs] });
      if (!current()) return;
      if (res && res.ok) {
        const lower = query.toLowerCase();
        const uniq = (arr) => [...new Set(arr.flat().map((x) => x.trim()))].filter((x) => x && x.toLowerCase() !== lower);
        state.ideas = uniq(res.data.slice(0, ideaQs.length)).slice(0, 20);
        state.questions = uniq(res.data.slice(ideaQs.length)).slice(0, 15);
      }
      state.loading = false; render();
    };

    let pushed = false;
    const pushSnapshot = async () => {
      if (pushed || state.pushState === 'off' || !state.serp.results.length) return;
      pushed = true;
      const sp = state.serp;
      const res = await sendMessage({
        type: 'push',
        payload: {
          query,
          country: /^[A-Z]{2}$/.test(settings.geo) ? settings.geo : undefined,
          language: (document.documentElement.lang || 'en').split('-')[0],
          engine: engine.id,
          resultCount: sp.resultCount,
          adsCount: Math.min(sp.adsCount, 50),
          features: sp.features,
          results: sp.results.map((r) => ({ domain: r.domain, title: r.title.slice(0, 300) })),
        },
      });
      if (!current()) return;
      if (res && res.ok) state.pushState = 'sent';
      else { state.pushState = 'error'; state.pushError = (res && res.error) || 'request failed'; }
      render();
    };

    // Re-scan the SERP (late-rendering engines), refresh authority data, push the snapshot
    [1200, 3000].forEach((ms, i) => setTimeout(() => {
      if (!current()) return;
      state.serp = collectSerp(engine, query); render(); loadOpr();
      if (i === 1) pushSnapshot();
    }, ms));

    loadOpr(); loadApi(); loadSuggestions(); loadTrends();
  }

  // Detect query changes on SPA-style engines
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) { lastHref = location.href; run(); }
    else if (lastQuery && !document.getElementById(HOST_ID)) { lastQuery = null; run(); }
  }, 800);

  run();
})();
