// Freight policy modelling in sub-Saharan Africa: evidence dashboard.
// Runs in two places: as a Claude-hosted page (submissions and review queue in the
// page's database) and as a static website (approved additions from data/approved.json,
// submissions through a GitHub issue form). Same code for both.
{
const CFG = window.SITE_CONFIG || {};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u.trim())) ? u.trim() : '';
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '—';
const tip = $('#tip');
const COL = {National: 'var(--nat)', Corridor: 'var(--cor)', Community: 'var(--com)'};

const S = {
  base: [], approved: [], decisions: {}, queue: [], mySubs: [], geo: null,
  hosted: false, db: null, user: null, uid: null, canEdit: false, canWrite: null,
  f: {part: '', type: '', country: '', y0: null, y1: null, com: true},
  q: '', shown: 60, qshow: 'pending'
};

// ---------- helpers on records ----------
const short = (t) => String(t || '').replace(/^T\d+\s+/, '').replace(/^PQ\d+\s+/, '').replace(/^F\d+\s+/, '');
const isCom = (r) => r.source === 'Community';
function normalizeAddition(d, id) {
  // An approved addition stored by the review queue, or a row of data/approved.json.
  const list = (v) => Array.isArray(v) ? v.map(String) : String(v || '').split(';').map((s) => s.trim()).filter(Boolean);
  const fam = String(d.family || '');
  const famBase = fam && S.base.find((r) => r.family === fam);
  return {
    id: 'COM-' + String(id || d.id || '').slice(0, 40), sid: String(id || d.id || ''), source: 'Community',
    part: d.part === 'Corridor' ? 'Corridor' : 'National', arm: 'Community addition', year: Number(d.year) || null,
    title: String(d.title || ''), authors: String(d.authors || ''), venue: String(d.venue || ''), url: safeUrl(d.url),
    doctype: String(d.doctype || ''), family: fam || 'S Single study (no model family)', unit: famBase ? famBase.unit : 'COM-' + (id || d.id),
    type: String(d.type || ''), countries: list(d.countries), corridors: list(d.corridors), recs: [], level: '',
    modes: list(d.modes), levers: list(d.levers), pq: list(d.pq), lowc: !!d.lowc, ind: !!d.ind, scen: !!d.scen,
    licence: String(d.licence || 'Not stated'), licence_cat: licCat(String(d.licence || '')), evidence: 'Submission',
    qa: null, fulltext: false, validation: '', first_ssa: null, keywords: list(d.keywords).map((k) => k.toLowerCase()),
    u_low: null, u_ind: null, u_lvl: Number.isFinite(+d.depth) && d.depth !== '' && d.depth != null ? +d.depth : null,
    u_ch: [], u_dev: d.dev != null ? !!d.dev : !!d.ind, u_adp: !!d.adp, u_part: famBase ? famBase.u_part : (d.part === 'Corridor' ? 'Corridor' : 'National')
  };
}
function licCat(s) {
  s = s.toLowerCase();
  if (!s || /not (stated|reported)/.test(s)) return 'Not reported';
  if (/open|public code|github/.test(s)) return 'Open';
  if (/request/.test(s)) return 'On request';
  if (/propriet|not released|consult/.test(s)) return 'Not released or proprietary';
  if (/licen[cs]e/.test(s)) return 'Licensed software';
  return 'Other';
}
function allRecords() { return S.f.com ? S.base.concat(S.approved) : S.base; }
function filtered() {
  const f = S.f;
  return allRecords().filter((r) =>
    (!f.part || r.u_part === f.part) &&
    (!f.type || r.type === f.type) &&
    (!f.country || r.countries.includes(f.country)) &&
    (f.y0 == null || (r.year ?? 0) >= f.y0) && (f.y1 == null || (r.year ?? 9999) <= f.y1) &&
    r.part !== 'Data resource');
}
function units(rs) {
  const m = new Map();
  for (const r of rs) {
    let u = m.get(r.unit);
    if (!u) { u = {key: r.unit, part: r.u_part || r.part, types: {}, countries: new Set(), low: false, ind: false, lvl: 0, dev: false, adp: false, lic: r.u_lic || r.licence_cat, recs: 0, com: false}; m.set(r.unit, u); }
    u.recs++; u.types[r.type] = (u.types[r.type] || 0) + 1; r.countries.forEach((c) => u.countries.add(c));
    u.low = u.low || (r.u_low ?? r.lowc); u.ind = u.ind || (r.u_ind ?? r.ind);
    u.lvl = Math.max(u.lvl, r.u_lvl ?? ((r.u_ind ?? r.ind) ? 1 : 0));
    u.dev = u.dev || !!(r.u_dev ?? r.ind); u.adp = u.adp || !!r.u_adp; u.com = u.com || isCom(r);
    if (!r.u_lic && u.lic === 'Not reported' && r.licence_cat !== 'Not reported') u.lic = r.licence_cat;
  }
  for (const u of m.values()) u.type = Object.entries(u.types).sort((a, b) => b[1] - a[1])[0][0];
  return [...m.values()];
}
const count = (arr, key) => { const m = {}; for (const x of arr) for (const k of [].concat(key(x)).filter(Boolean)) m[k] = (m[k] || 0) + 1; return m; };

// ---------- small chart builders (HTML rows) ----------
function barRows(el, rows, opts = {}) {
  // rows: [{label, segs:[{v, c, name}], total?}]
  const max = opts.max || Math.max(1, ...rows.map((r) => r.segs.reduce((s, x) => s + x.v, 0)));
  el.innerHTML = rows.length ? rows.map((r) => {
    const tot = r.segs.reduce((s, x) => s + x.v, 0);
    const segs = r.segs.filter((x) => x.v > 0).map((x) => `<i style="width:${(100 * x.v / max).toFixed(2)}%;background:${x.c}" data-tip="${esc(r.label)}: ${esc(x.name ? x.name + ' ' : '')}${x.v}"></i>`).join('');
    return `<div class="bar"><span class="lab">${esc(r.label)}</span><span class="trk">${segs}</span><span class="num">${opts.fmt ? opts.fmt(tot) : tot}</span></div>`;
  }).join('') : '<p class="muted small">No records match the filters.</p>';
}
function partSegs(arr) {
  const n = arr.filter((x) => (x.part || x.u_part) === 'National').length;
  return [{v: n, c: COL.National, name: 'national'}, {v: arr.length - n, c: COL.Corridor, name: 'corridor'}];
}
document.addEventListener('pointermove', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) { tip.hidden = true; return; }
  tip.textContent = t.getAttribute('data-tip'); tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.min(window.innerWidth - w - 8, e.clientX + 12) + 'px';
  tip.style.top = (e.clientY - h - 12 < 4 ? e.clientY + 16 : e.clientY - h - 12) + 'px';
});

// ---------- header ----------
function renderHeader(rs, us) {
  const ssa = new Set(S.geo?.ssa || []);
  const cs = new Set(); us.forEach((u) => u.countries.forEach((c) => ssa.has(c) && cs.add(c)));
  const low = us.filter((u) => u.low).length, ind = us.filter((u) => u.ind).length, both = us.filter((u) => u.low && u.ind).length;
  const set = (k, v) => $$(`[data-k="${k}"]`).forEach((e) => { e.textContent = v; });
  set('records', rs.length); set('units', us.length); set('countries', cs.size);
  set('low', `${low} (${pct(low, us.length)})`); set('ind', `${ind} (${pct(ind, us.length)})`); set('both', `${both} (${pct(both, us.length)})`);
  $('#comcount').textContent = S.approved.length;
}

// ---------- views ----------
const V = {};
V.overview = (rs, us) => {
  // records per year, stacked by part and community
  const el = $('#ch-years'); const w = Math.max(280, el.clientWidth || 600), h = 220, pad = {l: 30, r: 6, t: 8, b: 24};
  const ys = rs.map((r) => r.year).filter(Boolean); const y0 = Math.min(...ys, 2001), y1 = Math.max(...ys, 2026);
  const years = d3.range(y0, y1 + 1);
  const data = years.map((y) => { const a = rs.filter((r) => r.year === y); return {y, nat: a.filter((r) => !isCom(r) && r.part === 'National').length, cor: a.filter((r) => !isCom(r) && r.part === 'Corridor').length, com: a.filter(isCom).length}; });
  const ymax = Math.max(1, ...data.map((d) => d.nat + d.cor + d.com));
  const x = d3.scaleBand().domain(years).range([pad.l, w - pad.r]).padding(0.18), y = d3.scaleLinear().domain([0, ymax]).nice().range([h - pad.b, pad.t]);
  let s = `<svg width="${w}" height="${h}" role="img" aria-label="Records per year">`;
  for (const t of y.ticks(4)) s += `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11">${t}</text>`;
  for (const d of data) {
    let base = 0;
    for (const [k, c, nm] of [['nat', COL.National, 'national'], ['cor', COL.Corridor, 'corridor'], ['com', COL.Community, 'community']]) {
      if (!d[k]) continue;
      s += `<rect x="${x(d.y)}" width="${x.bandwidth()}" y="${y(base + d[k])}" height="${y(base) - y(base + d[k])}" fill="${c}" data-tip="${d.y}: ${d[k]} ${nm}"/>`; base += d[k];
    }
  }
  const step = Math.ceil(years.length / Math.max(4, Math.floor(w / 60)));
  years.forEach((yy, i) => { if (i % step === 0 || (yy === y1 && (years.length - 1) % step >= step / 2)) s += `<text x="${x(yy) + x.bandwidth() / 2}" y="${h - 6}" text-anchor="middle" font-size="11">${yy}</text>`; });
  el.innerHTML = s + '</svg>';
  // model types by part (units)
  const byType = d3.groups(us, (u) => u.type).map(([t, a]) => ({label: short(t), segs: partSegs(a)})).sort((a, b) => b.segs[0].v + b.segs[1].v - a.segs[0].v - a.segs[1].v);
  barRows($('#ch-types'), byType);
  const pq = Object.entries(count(rs, (r) => r.pq)).sort((a, b) => b[1] - a[1]);
  barRows($('#ch-pq'), pq.map(([k, v]) => ({label: short(k), segs: partSegs(rs.filter((r) => r.pq.includes(k)))})));
  const md = Object.entries(count(rs, (r) => r.modes)).sort((a, b) => b[1] - a[1]).slice(0, 10);
  barRows($('#ch-modes'), md.map(([k, v]) => ({label: k, segs: [{v, c: 'var(--ink)'}]})));
};

V.countries = (rs, us) => {
  const ssa = new Set(S.geo.ssa);
  const per = {}; for (const u of us) for (const c of u.countries) { const p = per[c] ||= {n: 0, nat: 0, cor: 0, low: 0, ind: 0}; p.n++; p[u.part === 'National' ? 'nat' : 'cor']++; if (u.low) p.low++; if (u.ind) p.ind++; }
  const el = $('#ch-map'); const w = Math.max(280, el.clientWidth || 560), h = Math.round(w * 1.05);
  const proj = d3.geoMercator().fitSize([w, h], {type: 'FeatureCollection', features: S.geo.features});
  const path = d3.geoPath(proj); const max = Math.max(1, ...Object.values(per).map((p) => p.n));
  const col = d3.scaleSequentialLog([1, max], (t) => d3.interpolateRgb('#cce3fd', '#0e3d7e')(t));
  let s = `<svg width="${w}" height="${h}" role="img" aria-label="Map of models per country">`;
  for (const f of S.geo.features) {
    const n = f.properties.name, p = per[n], isS = f.properties.ssa;
    const fill = !isS ? 'var(--card)' : p ? col(p.n) : 'var(--plane)';
    const t = isS ? (p ? `${n}: ${p.n} model${p.n > 1 ? 's' : ''} (${p.nat} national, ${p.cor} corridor; ${p.low} low-carbon, ${p.ind} industrial link)` : `${n}: no model`) : `${n} (outside the review)`;
    s += `<path d="${path(f)}" fill="${fill}" stroke="var(--bg)" stroke-width="0.7" data-tip="${esc(t)}"/>`;
  }
  el.innerHTML = s + '</svg>';
  const rows = Object.entries(per).filter(([c]) => ssa.has(c)).sort((a, b) => b[1].n - a[1].n).slice(0, 20);
  $('#t-countries tbody').innerHTML = rows.map(([c, p]) => `<tr><td>${esc(c)}</td><td class="n">${p.n}</td><td class="n">${p.nat}</td><td class="n">${p.cor}</td><td class="n">${p.low}</td><td class="n">${p.ind}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No models match the filters.</td></tr>';
  const gap = S.geo.ssa.filter((c) => !per[c]);
  $('#ch-gap').innerHTML = gap.map((c) => `<span>${esc(c)}</span>`).join('') || '<span>None</span>';
  $('#map-title').textContent = `${S.geo.ssa.length - gap.length} of ${S.geo.ssa.length} sub-Saharan countries have at least one model`;
};

V['climate-industry'] = (rs, us) => {
  const c = (lo, in_) => us.filter((u) => !!u.low === lo && !!u.ind === in_).length;
  const cell = (n, cls = '') => `<div class="${cls}"><b>${n}</b>${pct(n, us.length)} of models</div>`;
  $('#ch-matrix').innerHTML = `<div class="h"></div><div class="h">Industrial link</div><div class="h">No industrial link</div>
    <div class="h">Low-carbon</div>${cell(c(true, true), 'hot')}${cell(c(true, false))}
    <div class="h">No low-carbon</div>${cell(c(false, true))}${cell(c(false, false))}`;
  barRows($('#ch-depth'), [0, 1, 2, 3].map((l) => ({label: `Level ${l}`, segs: partSegs(us.filter((u) => u.lvl === l))})));
  barRows($('#ch-ccd'), [['Development', 'dev'], ['Mitigation (low-carbon)', 'low'], ['Adaptation', 'adp']].map(([lab, k]) => ({label: lab, segs: partSegs(us.filter((u) => u[k]))})));
  const lv = Object.entries(count(rs, (r) => r.levers)).sort((a, b) => b[1] - a[1]);
  barRows($('#ch-levers'), lv.map(([k]) => ({label: k.replace(/\s*\(.*\)$/, ''), segs: partSegs(rs.filter((r) => r.levers.includes(k)))})));
};

V.capacity = (rs, us) => {
  const qa = rs.filter((r) => r.qa && Number.isFinite(+r.qa.total));
  barRows($('#ch-qa'), d3.range(8, -1, -1).map((s) => ({label: `Score ${s}`, segs: partSegs(qa.filter((r) => +r.qa.total === s))})));
  const m = (k) => qa.length ? d3.mean(qa, (r) => +r.qa[k]) : 0;
  barRows($('#ch-qacomp'), [['Transparency', 'transparency'], ['Data', 'data'], ['Validation', 'validation'], ['Policy relevance', 'policy']].map(([l, k]) => ({label: l, segs: [{v: m(k), c: 'var(--ink)'}]})), {max: 2, fmt: (v) => v.toFixed(2)});
  const lic = Object.entries(count(us, (u) => u.lic)).sort((a, b) => b[1] - a[1]);
  barRows($('#ch-lic'), lic.map(([k]) => ({label: k, segs: partSegs(us.filter((u) => u.lic === k))})));
  const ft = rs.filter((r) => r.fulltext && r.validation);
  const vv = Object.entries(count(ft, (r) => r.validation)).sort((a, b) => b[1] - a[1]);
  barRows($('#ch-val'), vv.map(([k]) => ({label: k, segs: partSegs(ft.filter((r) => r.validation === k))})));
  const fs = rs.filter((r) => r.first_ssa != null);
  $('#valnote').textContent = `${ft.length} records read in full. First author based in sub-Saharan Africa: ${fs.filter((r) => r.first_ssa).length} of ${fs.length} records with a known affiliation (${pct(fs.filter((r) => r.first_ssa).length, fs.length)}).`;
};

V.bibliometrics = (rs) => {
  const br = CFG.trendBreaks || [2014, 2019, 2023];
  const withK = rs.filter((r) => r.keywords && r.keywords.length && r.year);
  const yMax = Math.max(2026, ...withK.map((r) => r.year)), yMin = Math.min(2001, ...withK.map((r) => r.year));
  const per = [[yMin, br[0]], ...br.slice(1).map((b, i) => [br[i] + 1, b]), [br[br.length - 1] + 1, yMax]];
  const pName = (p) => `${p[0]}-${p[1]}`;
  const groups = per.map((p) => withK.filter((r) => r.year >= p[0] && r.year <= p[1]));
  const top = Object.entries(count(withK, (r) => [...new Set(r.keywords)])).sort((a, b) => b[1] - a[1]).slice(0, 30).map((x) => x[0]);
  const share = groups.map((g) => top.map((k) => g.length ? 100 * g.filter((r) => r.keywords.includes(k)).length / g.length : 0));
  const mx = Math.max(1, ...share.flat());
  let s = '<table class="heat"><thead><tr><th class="k">Keyword</th>' + per.map((p, i) => `<th>${esc(pName(p))}<br><span class="muted">${groups[i].length} rec.</span></th>`).join('') + '</tr></thead><tbody>';
  top.forEach((k, j) => {
    s += `<tr><th class="k" title="${esc(k)}">${esc(k)}</th>` + share.map((row, i) => { const v = row[j], a = v / mx; return `<td style="background:rgba(27,100,190,${(0.08 + 0.92 * a).toFixed(2)});color:${a > .5 ? '#fff' : 'var(--ink)'}" data-tip="${esc(k)}, ${esc(pName(per[i]))}: ${v.toFixed(0)}% of records">${v ? v.toFixed(0) : ''}</td>`; }).join('') + '</tr>';
  });
  $('#ch-trends').innerHTML = withK.length ? s + '</tbody></table>' : '<p class="muted small">No records with keywords match the filters.</p>';
};

V.records = (rs) => {
  const q = S.q.trim().toLowerCase();
  const list = rs.filter((r) => !q || `${r.title} ${r.authors} ${r.venue}`.toLowerCase().includes(q)).sort((a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title));
  $('#r-count').textContent = `${list.length} records${q ? ' match the search' : ''}${list.length > S.shown ? `, first ${S.shown} shown` : ''}.`;
  $('#t-records tbody').innerHTML = list.slice(0, S.shown).map((r) => {
    const u = safeUrl(r.url); const t = u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(r.title)}</a>` : esc(r.title);
    return `<tr><td class="n">${esc(r.year ?? '')}</td><td>${esc(r.part)}</td><td>${t}<div class="small muted">${esc(String(r.authors).split(';').slice(0, 3).join(';'))}${String(r.authors).split(';').length > 3 ? ' et al.' : ''}${r.venue ? ' · ' + esc(r.venue) : ''}</div></td><td>${esc(short(r.type))}</td><td>${esc(r.countries.join(', '))}</td><td>${isCom(r) ? '<span class="tag c">Community</span>' : `<span class="tag">${esc(r.arm)}</span>`}</td></tr>`;
  }).join('');
  $('#r-more').hidden = list.length <= S.shown;
  S._list = list;
};

V.submit = () => renderMySubs();
V.review = () => renderQueue();
V.about = () => {
  $('#about-data').textContent = `Data: ${S.base.length} records from the review (${CFG.reviewDate || ''}) and ${S.approved.length} approved community additions. ${S.hosted ? 'This copy is hosted on Claude.' : 'This copy runs as a static website.'}`;
};

// ---------- render loop ----------
let current = 'overview';
function render() {
  if (!S.base.length || !S.geo) return;
  const rs = filtered(), us = units(rs);
  renderHeader(rs, us);
  try { V[current]?.(rs, us); } catch (e) { console.error(e); }
}
function show(tab) {
  if (!$(`[data-view="${tab}"]`) || (tab === 'review' && !S.canEdit)) tab = 'overview';
  current = tab;
  $$('[data-view]').forEach((s) => { s.hidden = s.dataset.view !== tab; });
  $$('nav.tabs a').forEach((a) => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $('#filters').hidden = ['submit', 'review', 'about'].includes(tab);
  render();
}
window.addEventListener('hashchange', () => show(location.hash.slice(1) || 'overview'));
new ResizeObserver(() => { clearTimeout(S._rt); S._rt = setTimeout(render, 120); }).observe(document.body);

// ---------- filters ----------
function fillFilters() {
  const types = [...new Set(S.base.map((r) => r.type))].sort((a, b) => (+a.match(/\d+/)) - (+b.match(/\d+/)));
  $('#f-type').innerHTML = '<option value="">All model types</option>' + types.map((t) => `<option value="${esc(t)}">${esc(short(t))}</option>`).join('');
  const cs = [...new Set(allRecords().flatMap((r) => r.countries))].sort();
  const cur = $('#f-country').value;
  $('#f-country').innerHTML = '<option value="">All countries</option>' + cs.map((c) => `<option>${esc(c)}</option>`).join('');
  $('#f-country').value = cur;
  const ys = allRecords().map((r) => r.year).filter(Boolean); const a = Math.min(...ys), b = Math.max(...ys, new Date().getFullYear());
  const opts = d3.range(a, b + 1).map((y) => `<option>${y}</option>`).join('');
  for (const [id, v] of [['#f-y0', S.f.y0 ?? a], ['#f-y1', S.f.y1 ?? b]]) { $(id).innerHTML = opts; $(id).value = v; }
}
$('#filters').addEventListener('change', () => {
  S.f = {part: $('#f-part').value, type: $('#f-type').value, country: $('#f-country').value, y0: +$('#f-y0').value || null, y1: +$('#f-y1').value || null, com: $('#f-com').checked};
  S.shown = 60; render();
});
$('#filters').addEventListener('submit', (e) => e.preventDefault());
$('#f-reset').addEventListener('click', () => { $('#filters').reset(); S.f = {part: '', type: '', country: '', y0: null, y1: null, com: true}; fillFilters(); render(); });
$('#r-q').addEventListener('input', (e) => { S.q = e.target.value; S.shown = 60; render(); });
$('#r-more').addEventListener('click', () => { S.shown += 120; render(); });

// ---------- CSV ----------
function csv() {
  const cols = ['id', 'year', 'part', 'title', 'authors', 'venue', 'url', 'doctype', 'type', 'family', 'countries', 'corridors', 'modes', 'pq', 'lowc', 'ind', 'licence', 'source'];
  const q = (v) => { v = Array.isArray(v) ? v.join('; ') : String(v ?? ''); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  return [cols.join(',')].concat((S._list || filtered()).map((r) => cols.map((c) => q(r[c])).join(','))).join('\n');
}
$('#r-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(csv()); $('#r-msg').textContent = 'Copied.'; } catch { $('#r-msg').textContent = 'Copy was blocked by the browser.'; } });
$('#r-csv').addEventListener('click', async () => {
  const data = csv(), filename = 'freight_review_records.csv';
  if (S.hosted) {
    try { const dl = await claude.use('downloads'); if (!dl) throw 0; await dl.save({filename, data}); $('#r-msg').textContent = ''; }
    catch { $('#r-msg').textContent = 'Download not available here; use Copy CSV.'; }
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], {type: 'text/csv'})); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
});

// ---------- submission form ----------
function fillForm() {
  const types = [...new Set(S.base.map((r) => r.type))].sort((a, b) => (+a.match(/\d+/)) - (+b.match(/\d+/)));
  $('#s-type').innerHTML = types.map((t) => `<option value="${esc(t)}">${esc(short(t))}</option>`).join('');
  const fams = [...new Set(S.base.map((r) => r.family).filter((f) => /^F\d/.test(f)))].sort((a, b) => (+a.match(/\d+/)) - (+b.match(/\d+/)));
  $('#s-family').innerHTML = '<option value="">None: a single study</option>' + fams.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join('');
  const box = (id, items, name) => { $(id).innerHTML = items.map((x, i) => `<label><input type="checkbox" name="${name}" value="${esc(x)}" id="${name}-${i}"> ${esc(name === 'pq' ? short(x) : x)}</label>`).join(''); };
  box('#s-countries', S.geo.ssa, 'country');
  box('#s-modes', ['Road', 'Rail', 'Maritime', 'Inland waterway', 'Air', 'Pipeline', 'Multimodal (not specified)'], 'mode');
  box('#s-pq', [...new Set(S.base.flatMap((r) => r.pq))].filter((p) => /^PQ\d/.test(p)).sort((a, b) => (+a.match(/\d+/)) - (+b.match(/\d+/))), 'pq');
}
function setSubmitState() {
  const closed = $('#sub-closed'), txt = $('#sub-closed-text'), form = $('#subform');
  if (S.db && S.uid && S.canWrite !== false) { form.hidden = false; closed.hidden = true; return; }
  form.hidden = true; closed.hidden = false;
  if (!S.hosted) {
    const repo = (CFG.githubRepo || '').replace(/[^\w.\-\/]/g, '');
    if (repo) { txt.innerHTML = `Submissions for this website are made through a short form on GitHub, where the review team checks them. <a href="https://github.com/${esc(repo)}/issues/new?template=submit-study.yml" target="_blank" rel="noopener">Open the submission form</a>.`; }
    else txt.textContent = 'Submissions are not open on this copy of the dashboard.';
  } else if (S.db && S.canWrite === false) txt.textContent = 'Your access to this dashboard is view-only. Ask its owner for Contributor access to submit a study.';
  else txt.textContent = 'Sign in to Claude to submit a study. Submissions are open to people with Contributor access to this dashboard.';
}
$('#subform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#s-msg'); msg.className = '';
  const vals = (n) => $$(`input[name="${n}"]:checked`).map((x) => x.value);
  const url = $('#s-url').value.trim();
  const d = {
    title: $('#s-title').value.trim(), authors: $('#s-authors').value.trim(), year: +$('#s-year').value, url: safeUrl(url), venue: $('#s-venue').value.trim(),
    doctype: $('#s-doctype').value, part: $('#s-part').value, type: $('#s-type').value, family: $('#s-family').value,
    countries: vals('country'), corridors: $('#s-corridors').value.split(';').map((s) => s.trim()).filter(Boolean), modes: vals('mode'), pq: vals('pq'),
    lowc: $('#s-lowc').checked, ind: $('#s-ind').checked, adp: $('#s-adp').checked, scen: $('#s-scen').checked,
    keywords: $('#s-keywords').value.split(';').map((s) => s.trim().toLowerCase()).filter(Boolean), licence: $('#s-licence').value.trim(), note: $('#s-note').value.trim()
  };
  if (!d.countries.length) { msg.textContent = 'Choose at least one country.'; msg.className = 'err'; return; }
  if (url && !d.url) { msg.textContent = 'The web address must start with https://'; msg.className = 'err'; return; }
  if (!['s-e1', 's-e2', 's-e3', 's-e4'].every((id) => $('#' + id).checked)) { msg.textContent = 'Please confirm the four eligibility points.'; msg.className = 'err'; return; }
  const btn = $('#s-send'); btn.disabled = true; msg.textContent = 'Submitting…';
  try {
    const ref = S.db.doc('queue/' + S.uid);
    const snap = await ref.get();
    const items = snap.exists ? [...(snap.data().items || [])] : [];
    const sid = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    items.push({sid, submitted_at: new Date().toISOString(), data: d});
    await ref.set({items, by: S.uid});
    msg.textContent = 'Thank you. Your study is in the review queue.';
    $('#subform').reset();
  } catch (err) {
    msg.className = 'err';
    msg.textContent = err?.code === 'quota_exceeded' ? 'The dashboard storage is full; please tell the dashboard owner.' : 'That was not saved. You may need Contributor access to this dashboard.';
    if (err?.code === 'invalid_argument') { S.canWrite = false; setSubmitState(); }
  } finally { btn.disabled = false; }
});
function renderMySubs() {
  const box = $('#mysubs'); $('#mysubs-h').hidden = !S.mySubs.length;
  box.innerHTML = S.mySubs.slice().reverse().map((it) => {
    const dec = S.decisions[it.sid]; const st = dec ? (dec.status === 'approved' ? 'Approved and included' : `Not included (${esc(dec.code || '')}${dec.note ? ': ' + esc(dec.note) : ''})`) : 'Awaiting review';
    return `<div class="subitem"><b>${esc(it.data?.title)}</b><div class="small muted">${esc(it.data?.year)} · submitted ${esc(String(it.submitted_at || '').slice(0, 10))} · ${st}</div></div>`;
  }).join('');
}

// ---------- review queue (editors) ----------
const CODES = [['E1', 'Outside sub-Saharan Africa'], ['E2', 'Freight not the object'], ['E3', 'Firm, facility, terminal or city scale only'], ['E4', 'No quantitative model, tool or dataset'], ['E5', 'Review or commentary'], ['E6', 'Language'], ['E7', 'Not enough information'], ['DUP', 'Already in the review']];
function renderQueue() {
  const box = $('#queue'); if (!box || !S.canEdit) return;
  const want = S.qshow;
  const items = S.queue.filter((q) => { const st = S.decisions[q.sid]?.status || 'pending'; return want === 'all' || st === want; });
  const pend = S.queue.filter((q) => !S.decisions[q.sid]).length;
  $('#pendingcount').textContent = pend ? `(${pend})` : '';
  if (!items.length) { box.innerHTML = `<p class="muted">No ${want === 'all' ? '' : want + ' '}submissions.</p>`; return; }
  // Patch in place: keep cards whose content did not change, so a field being edited is not rebuilt.
  const seen = new Set();
  for (const q of items) {
    seen.add(q.sid);
    const st = S.decisions[q.sid]?.status || 'pending';
    const sig = JSON.stringify([q.data, st, S.decisions[q.sid]?.code]);
    let card = box.querySelector(`[data-sid="${CSS.escape(q.sid)}"]`);
    if (card && card.dataset.sig === sig) continue;
    const html = queueCard(q, st);
    if (card) { if (card.contains(document.activeElement)) continue; card.outerHTML = html; }
    else box.insertAdjacentHTML('beforeend', html);
    box.querySelector(`[data-sid="${CSS.escape(q.sid)}"]`).dataset.sig = sig;
  }
  $$('[data-sid]', box).forEach((c) => { if (!seen.has(c.dataset.sid)) c.remove(); });
  $$('p.muted', box).forEach((p) => p.remove());
}
function queueCard(q, st) {
  const d = q.data || {}; const id = esc(q.sid); const dup = S.base.find((r) => (d.url && r.url && r.url.toLowerCase() === String(d.url).toLowerCase()) || r.title.toLowerCase().trim() === String(d.title || '').toLowerCase().trim());
  const types = [...new Set(S.base.map((r) => r.type))].sort((a, b) => (+a.match(/\d+/)) - (+b.match(/\d+/)));
  const fams = [...new Set(S.base.map((r) => r.family).filter((f) => /^F\d/.test(f)))];
  const opt = (arr, v, lab = (x) => x) => arr.map((x) => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${esc(lab(x))}</option>`).join('');
  const u = safeUrl(d.url);
  return `<article class="qitem" data-sid="${id}" data-uid="${esc(q.uid)}">
   <h3>${esc(d.title)}</h3>
   <div class="small muted">${esc(d.authors)} · ${esc(d.year)}${d.venue ? ' · ' + esc(d.venue) : ''} · submitted ${esc(String(q.submitted_at || '').slice(0, 10))} · status: <b>${esc(st)}</b></div>
   ${dup ? `<p class="err small">Possible duplicate of review record ${esc(dup.id)}: ${esc(dup.title)}</p>` : ''}
   <dl>
    <dt>Link</dt><dd>${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>` : 'none given'}</dd>
    <dt>Countries</dt><dd>${esc((d.countries || []).join(', '))}</dd>
    <dt>Corridors</dt><dd>${esc((d.corridors || []).join(', ') || '—')}</dd>
    <dt>Modes</dt><dd>${esc((d.modes || []).join(', ') || '—')}</dd>
    <dt>Policy questions</dt><dd>${esc((d.pq || []).map(short).join('; ') || '—')}</dd>
    <dt>Keywords</dt><dd>${esc((d.keywords || []).join('; ') || '—')}</dd>
    <dt>Licence</dt><dd>${esc(d.licence || '—')}</dd>
    <dt>Why it fits</dt><dd>${esc(d.note || '—')}</dd>
   </dl>
   <div class="edit">
    <label>Part<select data-f="part">${opt(['National', 'Corridor'], d.part)}</select></label>
    <label>Model type<select data-f="type">${opt(types, d.type, short)}</select></label>
    <label>Model family<select data-f="family"><option value="">Single study</option>${opt(fams, d.family)}</select></label>
    <label>Industrial depth<select data-f="depth">${opt(['0', '1', '2', '3'], d.ind ? '1' : '0', (x) => 'Level ' + x)}</select></label>
    <label class="chk"><span><input type="checkbox" data-f="lowc"${d.lowc ? ' checked' : ''}> Low-carbon dimension</span></label>
    <label class="chk"><span><input type="checkbox" data-f="ind"${d.ind ? ' checked' : ''}> Industrial link</span></label>
    <label class="chk"><span><input type="checkbox" data-f="adp"${d.adp ? ' checked' : ''}> Adaptation</span></label>
    <label>Exclusion code (if rejecting)<select data-f="code">${opt(CODES.map((c) => c[0]), S.decisions[q.sid]?.code || 'E4', (c) => c + ' ' + CODES.find((x) => x[0] === c)[1])}</select></label>
    <label>Note to submitter<input type="text" data-f="note" maxlength="300" value="${esc(S.decisions[q.sid]?.note || '')}"></label>
   </div>
   <div class="acts">
    ${st !== 'approved' ? '<button type="button" class="btn sm acc" data-act="approve">Approve and include</button>' : ''}
    ${st !== 'rejected' ? '<button type="button" class="btn sm" data-act="reject">Reject</button>' : ''}
    ${st !== 'pending' ? '<button type="button" class="btn sm" data-act="reopen">Move back to pending</button>' : ''}
    <span class="small muted" data-msg aria-live="polite"></span>
   </div></article>`;
}
$('#queue').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const card = b.closest('[data-sid]'); const sid = card.dataset.sid; const q = S.queue.find((x) => x.sid === sid); if (!q) return;
  const g = (f) => card.querySelector(`[data-f="${f}"]`); const msg = card.querySelector('[data-msg]');
  $$('button', card).forEach((x) => { x.disabled = true; }); msg.textContent = 'Saving…';
  try {
    const now = new Date().toISOString();
    if (b.dataset.act === 'approve') {
      const d = {...q.data, part: g('part').value, type: g('type').value, family: g('family').value, depth: +g('depth').value, lowc: g('lowc').checked, ind: g('ind').checked, adp: g('adp').checked};
      delete d.note;
      await S.db.doc('approved/' + sid).set({...d, sid, approved_at: now, approved_by: S.uid});
      await S.db.doc('decisions/' + sid).set({status: 'approved', code: '', note: g('note').value.trim(), at: now});
    } else if (b.dataset.act === 'reject') {
      await S.db.doc('approved/' + sid).delete();
      await S.db.doc('decisions/' + sid).set({status: 'rejected', code: g('code').value, note: g('note').value.trim(), at: now});
    } else {
      await S.db.doc('approved/' + sid).delete();
      await S.db.doc('decisions/' + sid).delete();
    }
    msg.textContent = 'Saved.';
  } catch (err) { msg.textContent = 'Not saved: ' + (err?.code || 'error'); $$('button', card).forEach((x) => { x.disabled = false; }); }
});
$('#q-show').addEventListener('change', (e) => { S.qshow = e.target.value; $('#queue').innerHTML = ''; renderQueue(); });
$('#q-export').addEventListener('click', async () => {
  const rows = S.approvedRaw || [];
  try { await navigator.clipboard.writeText(JSON.stringify(rows, null, 1)); $('#q-msg').textContent = `Copied ${rows.length} approved additions. Paste them into data/approved.json of the website to publish them there.`; }
  catch { $('#q-msg').textContent = 'Copy was blocked by the browser.'; }
});

// ---------- data loading ----------
const loadJSON = (p) => fetch(p).then((r) => { if (!r.ok) throw new Error(p); return r.json(); });
function setApproved(rows) {
  S.approvedRaw = rows;
  S.approved = rows.filter((d) => d && d.title).map((d) => normalizeAddition(d, d.sid || d.id));
  fillFilters(); render();
}
async function startHosted() {
  let db = null, user = null;
  try { [db, user] = await Promise.all([claude.use('db'), claude.use('user')]); } catch {}
  S.db = db; S.user = user;
  if (user) {
    try { S.uid = await user.id(); } catch {}
    try { S.canEdit = !!(await user.canEdit()); } catch {}
    try { S.canWrite = await user.can('data.write'); } catch { S.canWrite = null; }
  }
  setSubmitState();
  if (!db) { $('#modeline').textContent = `Showing the ${S.base.length} records of the review. Sign in to see community additions and to submit studies.`; return; }
  const note = $('#modeline'); note.textContent = 'Loading community additions…';
  const timer = setTimeout(() => { note.textContent = 'Community additions cannot be reached yet; the review data is shown.'; }, 10000);
  db.collection('approved').onSnapshot((snap) => {
    if (!snap.metadata.fromCache) clearTimeout(timer);
    setApproved(snap.docs.map((d) => ({...d.data(), sid: d.id})));
    note.textContent = `Showing ${S.base.length} review records and ${S.approved.length} approved community additions. Updates appear as soon as an editor approves a study.`;
  }, () => { clearTimeout(timer); note.textContent = 'Community additions are not available right now; the review data is shown.'; });
  db.collection('decisions').onSnapshot((snap) => {
    S.decisions = Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
    if (current === 'submit') renderMySubs(); if (current === 'review') renderQueue(); else if (S.canEdit) $('#pendingcount').textContent = S.queue.filter((q) => !S.decisions[q.sid]).length ? `(${S.queue.filter((q) => !S.decisions[q.sid]).length})` : '';
  }, () => {});
  if (S.uid) db.doc('queue/' + S.uid).onSnapshot((snap) => { S.mySubs = snap.exists ? (snap.data().items || []) : []; if (current === 'submit') renderMySubs(); }, () => {});
  if (S.canEdit) {
    $('#reviewtab').hidden = false;
    db.collection('queue').onSnapshot((snap) => {
      S.queue = snap.docs.flatMap((d) => (d.data().items || []).map((it) => ({...it, uid: d.id})));
      S.queue.sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at)));
      const pend = S.queue.filter((q) => !S.decisions[q.sid]).length; $('#pendingcount').textContent = pend ? `(${pend})` : '';
      if (current === 'review') renderQueue();
    }, () => {});
    if (location.hash === '#review') show('review');
  }
}
async function start() {
  try {
    const [base, geo] = await Promise.all([loadJSON('data/base_records.json'), loadJSON('data/africa.geojson')]);
    S.base = base; S.geo = geo;
  } catch (e) { $('#modeline').textContent = 'The review data could not be loaded.'; return; }
  $('#biblio-run').textContent = CFG.bibliometricsRun || '';
  const FIGS = [['B2_thematic_evolution', 'Thematic evolution across four periods, thematic maps and keyword trends.'], ['B5_bibliographic_coupling', 'Bibliographic coupling: national and corridor studies share less than half the references expected by chance.'], ['B1_keyword_cooccurrence', 'Keyword co-occurrence network with Louvain clusters.'], ['B3_country_collaboration', 'Country collaboration among authors.'], ['B4_studied_country_cooccurrence', 'Countries studied together.']];
  let figs = FIGS.map(([f, c]) => ({file: `figures/${f}.jpg`, caption: c}));
  try { const fj = await loadJSON('data/figures.json'); if (Array.isArray(fj) && fj.length) figs = fj.filter((x) => x && typeof x.file === 'string' && /^figures\/[\w.\-\/]+$/.test(x.file)); } catch {}
  $('#figs').innerHTML = figs.map((x, i) => `<figure class="card" id="fig-${i}"><img src="${esc(x.file)}" alt="${esc(x.caption)}" loading="lazy"><figcaption>${esc(x.caption)}</figcaption></figure>`).join('');
  fillFilters(); fillForm();
  S.hosted = typeof window.claude === 'object' && typeof window.claude.use === 'function';
  show(location.hash.slice(1) || 'overview');
  if (S.hosted) {
    $('#modeline').textContent = `Showing the ${S.base.length} records of the review.`;
    startHosted();
  } else {
    setSubmitState();
    try { setApproved(await loadJSON('data/approved.json')); } catch { setApproved([]); }
    $('#modeline').textContent = `Showing ${S.base.length} review records and ${S.approved.length} approved community additions.`;
  }
}
start();
}
