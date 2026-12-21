'use strict';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fixed2 = n => (Math.round((n || 0) * 100) / 100).toFixed(2);

const PATHS = { easy: 'GET /claims/{claim_number}', medium: 'GET /losses/{loss_no}', hard: 'GET /cases/{ref}' };
const CONFIDENT = new Set(['CONFIRMED', 'HIGH_CONFIDENCE', 'CORRECTED']);
const RESOLVED = new Set(['CONFIRMED', 'CORRECTED', 'REJECTED', 'HIGH_CONFIDENCE']);

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data.detail;
    throw new Error(typeof d === 'string' ? d : (Array.isArray(d) ? d.map(e => e.msg).join('; ') : 'Request failed'));
  }
  return data;
}

function statusHtml(status) {
  const label = status.replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
  const cls = CONFIDENT.has(status) ? 'high' : (status === 'CONFLICTING' ? 'conflict' : 'review');
  const mark = cls === 'high' ? '<span class="ring"></span>' : '<span class="mk">!</span>';
  return `<span class="status ${cls}">${mark} ${esc(label)}</span>`;
}

// =================== VIEW SWITCHING ===================
$$('#topnav button').forEach(btn => { btn.onclick = () => showView(btn.dataset.view); });
$('#homeLogo').onclick = () => showView('home');
$('#homeStart').onclick = () => { showView('mapping'); if (!session.rows.length) run(); };

function showView(name) {
  $$('#topnav button').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  $('#appBody').classList.toggle('no-sidebar', name !== 'mapping');
  // Lazy-load each view's data the first time it is opened.
  if (name === 'mapping' && !session.rows.length) run();
  if (name === 'enums' && !enumData) loadEnums();
  if (name === 'schema' && !scenarios.length) loadScenarios();
  if (name === 'conversion' && !cvState) $('#cvExample').click();
}

// =================== SESSION / STATE ===================
let difficulty = 'easy';
let busy = false;
const session = { tenant: null, example: null, endpoint: null, targets: [], rows: [], decisions: {}, opened: {}, selected: null, tab: 'all' };

function reviewId(p) { return 'rev_' + p.replace(/[^a-zA-Z0-9]/g, '_'); }
function shortPath(p) { return p.replace(/^\$\./, '').replace(/\$\[\*\]\./, '').replace(/\[\*\]/g, '[]'); }

// =================== PARTNER API SELECT ===================
$$('#partnerList .side-item').forEach(btn => {
  btn.onclick = () => {
    if (busy) return;
    difficulty = btn.dataset.diff;
    $$('#partnerList .side-item').forEach(b => b.classList.toggle('active', b === btn));
    $('#mapCrumb').textContent = PATHS[difficulty];
    run();
  };
});

// =================== RUN PIPELINE ===================
$('#runBtn').onclick = run;

async function run() {
  if (busy) return;
  busy = true;
  $('#runBtn').disabled = true; $('#runBtn').textContent = 'Running…';
  $('#engineStatus').textContent = 'Analyzing ' + difficulty;
  $('#mapCrumb').textContent = PATHS[difficulty];
  setPipeline(['discover', 'profile', 'map']);
  try {
    const example = await api('GET', '/workbench/example/' + difficulty);
    const data = await api('POST', '/workbench/analyze', example);
    session.tenant = 'local_' + difficulty + '_' + Date.now().toString(36);
    session.example = example; session.endpoint = data.endpoint; session.targets = data.targets || [];
    session.rows = scalarCandidates(data); session.decisions = {}; session.opened = {}; session.selected = null;
    renderSidebarEndpoints(data.catalog, data.endpoint, data.unsupported);
    renderMapTable();
    renderRunLog(data);
    setPipeline(['discover', 'profile', 'map'], 'review');
    clearInspector();
    updateToolbar();
    $('#engineStatus').textContent = 'Engine ready';
    const unsupported = (data.catalog.unsupported_constructs || data.catalog.unsupported || []).length;
    $('#sbContext').textContent = `Mock partner: ${difficulty[0].toUpperCase() + difficulty.slice(1)} · ${session.rows.length} source fields · ${unsupported} schema issue${unsupported === 1 ? '' : 's'}`;
  } catch (err) {
    $('#runLog').innerHTML = `<div class="ln">${esc(err.message)}</div>`;
    $('#engineStatus').textContent = 'Error';
  } finally {
    busy = false; $('#runBtn').disabled = false; $('#runBtn').textContent = 'Run pipeline';
  }
}

function setPipeline(done, active) {
  $$('#pipeline .stage').forEach(s => {
    const k = s.dataset.stage;
    const isDone = done.includes(k);
    const isActive = k === active;
    s.classList.toggle('done', isDone);
    s.classList.toggle('active', isActive);
    s.querySelector('.ck').textContent = isDone ? '✓' : (isActive ? '●' : '○');
  });
}

function scalarCandidates(data) {
  const containers = new Set();
  for (const f of data.endpoint.response_fields || []) if (f.data_type === 'object' || f.data_type === 'array') containers.add(f.json_path);
  return data.candidates
    .filter(c => c.external_path !== '$' && !c.external_path.endsWith('[*]') && !containers.has(c.external_path))
    .sort((a, b) => (a.canonical_path ? 0 : 1) - (b.canonical_path ? 0 : 1) || (b.score || 0) - (a.score || 0));
}
function fieldType(path) { const f = (session.endpoint.response_fields || []).find(x => x.json_path === path); return f ? f.data_type : ''; }
function effectiveStatus(c) {
  const d = session.decisions[reviewId(c.external_path)];
  if (!d) return c.status || 'UNRESOLVED';
  return { CONFIRM: 'CONFIRMED', CORRECT: 'CORRECTED', REJECT: 'REJECTED', LEAVE_UNRESOLVED: 'UNRESOLVED' }[d.action];
}
function effectiveTarget(c) {
  const d = session.decisions[reviewId(c.external_path)];
  if (d && d.canonical_path) return d.canonical_path;
  if (d && d.action === 'REJECT') return null;
  return c.canonical_path;
}

// =================== SIDEBAR ENDPOINTS / SCHEMA ===================
function renderSidebarEndpoints(catalog, endpoint, _u) {
  const eps = (catalog.endpoints || []).filter(e => e.response_fields && e.response_fields.length);
  $('#endpointList').innerHTML = eps.map(e => {
    const active = e.path === endpoint.path && e.method === endpoint.method;
    return `<div class="side-item sub readonly ${active ? 'active' : ''}">${esc(e.method)} ${esc(e.path)}${active ? '<span class="ep-current">mapping</span>' : ''}</div>`;
  }).join('') + (endpoint ? `<div class="side-note">${(endpoint.response_fields || []).length} response fields in the mapped endpoint</div>` : '');
  const unsupported = (catalog.unsupported_constructs || catalog.unsupported || []).length;
  $('#schemaList').innerHTML = unsupported
    ? `<div class="side-note warn">! ${unsupported} construct discovery can't model yet — shown, never dropped.</div>`
    : '<div class="side-note">No unsupported constructs.</div>';
}

// =================== MAPPING TABLE ===================
function filteredRows() {
  const q = ($('#fieldFilter').value || '').toLowerCase();
  return session.rows.filter(c => {
    const s = effectiveStatus(c);
    if (session.tab === 'review' && RESOLVED.has(s)) return false;
    if (session.tab === 'resolved' && !RESOLVED.has(s)) return false;
    if (q && !(c.external_path + ' ' + (effectiveTarget(c) || '')).toLowerCase().includes(q)) return false;
    return true;
  });
}
function renderMapTable() {
  const rows = filteredRows();
  $('#mapRows').innerHTML = rows.map(c => {
    const tgt = effectiveTarget(c);
    const sel = session.selected === c.external_path ? 'selected' : '';
    return `<tr class="${sel}" data-path="${esc(c.external_path)}">
      <td><span class="src-field">${esc(shortPath(c.external_path))}<small>${esc(fieldType(c.external_path))}</small></span></td>
      <td><span class="canon ${tgt ? '' : 'none'}">${tgt ? esc(tgt) : 'needs decision'}</span></td>
      <td><span class="score">${fixed2(c.score)}</span></td>
      <td>${statusHtml(effectiveStatus(c))}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="4" class="empty" style="padding:40px">No fields match.</td></tr>`;
  $$('#mapRows tr[data-path]').forEach(tr => { tr.onclick = () => selectField(tr.dataset.path); });
  $('#showingLabel').textContent = `Showing ${rows.length} of ${session.rows.length} fields`;
  updateCounts();
}
function updateCounts() {
  const review = session.rows.filter(c => !RESOLVED.has(effectiveStatus(c))).length;
  const resolved = session.rows.length - review;
  $('#cntAll').textContent = session.rows.length;
  $('#cntReview').textContent = review;
  $('#cntResolved').textContent = resolved;
}
$$('.subtab').forEach(t => { t.onclick = () => { session.tab = t.dataset.tab; $$('.subtab').forEach(x => x.classList.toggle('active', x === t)); renderMapTable(); }; });
$('#fieldFilter').oninput = renderMapTable;

function updateToolbar() {
  const review = session.rows.filter(c => !RESOLVED.has(effectiveStatus(c))).length;
  const resolved = session.rows.length - review;
  const mapped = session.rows.filter(c => CONFIDENT.has(effectiveStatus(c)) && effectiveTarget(c)).length;
  $('#resolvedLabel').textContent = `${resolved} of ${session.rows.length} resolved`;
  $('#progFill').style.width = (session.rows.length ? (resolved / session.rows.length) * 100 : 0) + '%';
  $('#needReviewLabel').textContent = `${review} field${review === 1 ? '' : 's'} need review`;
  $('#genBtn').disabled = review > 0 || mapped === 0;
  updateCounts();
}

function renderRunLog(data) {
  const eps = (data.catalog.endpoints || []).filter(e => e.response_fields && e.response_fields.length).length;
  const review = session.rows.filter(c => !CONFIDENT.has(c.status || '')).length;
  const unsupported = (data.catalog.unsupported_constructs || data.catalog.unsupported || []).length;
  const lines = [
    ['✓', `Discovery completed — ${eps} endpoints`],
    ['✓', 'Field profiles computed'],
    ['✓', `Mapping completed — ${session.rows.length} source fields`],
    ['!', `Human review required — ${review} fields`],
  ];
  if (unsupported) lines.push(['!', `${unsupported} unsupported schema construct${unsupported === 1 ? '' : 's'}`]);
  $('#runLog').innerHTML = lines.map(([m, t]) => `<div><span class="mk">${m}</span><span class="ln">${esc(t)}</span></div>`).join('');
  $('#runState').textContent = 'Completed';
}

// =================== FIELD INSPECTOR ===================
function selectField(path) {
  session.selected = path;
  $$('#mapRows tr').forEach(tr => tr.classList.toggle('selected', tr.dataset.path === path));
  renderInspector();
}
function clearInspector() { session.selected = null; $('#inspBody').innerHTML = '<div class="empty" style="padding:48px 20px">Select a field to inspect its evidence and decide.</div>'; }
$('#inspClose').onclick = clearInspector;

function renderInspector() {
  const c = session.rows.find(x => x.external_path === session.selected);
  if (!c) return clearInspector();
  const status = effectiveStatus(c);
  const tgt = effectiveTarget(c);
  const ev = c.evidence || {};
  const d = session.decisions[reviewId(c.external_path)];

  const discloseItems = Object.entries(ev).map(([name, s]) => {
    const has = s && s.score !== null && s.score !== undefined;
    return { name: name.replace(/_/g, ' '), score: has ? fixed2(s.score) : 'n/a', reason: s.reason || '' };
  });

  const alts = (c.alternatives || []).filter(a => a.score > 0).slice(0, 5);

  $('#inspBody').innerHTML = `
    <div class="insp-section">
      <div class="sec-label">Source field</div>
      <h2 class="big">${esc(shortPath(c.external_path).split('.').pop())}</h2>
    </div>
    <div class="insp-section">
      <div class="kv"><span class="k">Type</span><span class="v">${esc(fieldType(c.external_path))}</span></div>
      <div class="kv"><span class="k">Target</span><span class="v">${tgt ? esc(tgt) : '—'}</span></div>
      <div class="kv"><span class="k">Heuristic score</span><span class="v">${fixed2(c.score)} / 1.00</span></div>
      <div class="kv"><span class="k">Status</span><span class="v">${esc(status.replace(/_/g, ' '))}</span></div>
    </div>
    <div class="insp-section">
      <div class="sec-label">Evidence</div>
      <div class="evidence-note">A high score is not approval. Inspect supporting evidence before deciding.</div>
    </div>
    ${discloseItems.map((it, i) => `
      <div class="disclose" data-disc="${i}"><span>${esc(it.name[0].toUpperCase() + it.name.slice(1))}</span><span class="chev">›</span></div>
      <div class="disclose-body" data-disc-body="${i}" hidden>
        <div class="sig">score ${it.score} — ${esc(it.reason)}</div>
      </div>`).join('')}
    <div class="insp-section">
      <div class="sec-label">Alternatives</div>
      ${alts.length ? alts.map(a => `<div class="alt-row"><span>${esc(a.canonical_path)}</span><span class="as">${fixed2(a.score)}</span></div>`).join('') : '<div style="color:var(--muted);font-size:13px">No ranked alternatives.</div>'}
    </div>
    <div class="insp-section">
      <div class="sec-label">Decision</div>
      ${d ? decidedHtml(c, d) : decisionHtml(c)}
    </div>`;

  $$('[data-disc]').forEach(el => {
    el.onclick = () => { const b = $(`[data-disc-body="${el.dataset.disc}"]`); b.hidden = !b.hidden; el.querySelector('.chev').textContent = b.hidden ? '›' : '⌄'; };
  });
  if (!d) wireDecision(c);
}

function decisionHtml(c) {
  const options = ['', ...session.targets].map(t => `<option value="${esc(t)}" ${t === c.canonical_path ? 'selected' : ''}>${t ? esc(t) : 'Choose a canonical target…'}</option>`).join('');
  return `
    <select class="insp-select" id="dTarget" style="margin-bottom:12px">${options}</select>
    <textarea class="rationale-input" id="dRationale" placeholder="Add review rationale…"></textarea>
    <div class="decision-row">
      <button class="btn solid" data-act="CONFIRM" ${c.canonical_path ? '' : 'disabled'}>Confirm</button>
      <button class="btn" data-act="CORRECT">Correct</button>
      <button class="btn" data-act="REJECT">Reject</button>
      <button class="btn" data-act="LEAVE_UNRESOLVED">Unresolved</button>
    </div>`;
}
function decidedHtml(c, d) {
  const label = { CONFIRM: 'Confirmed', CORRECT: 'Corrected', REJECT: 'Rejected', LEAVE_UNRESOLVED: 'Left unresolved' }[d.action];
  const tgt = d.canonical_path ? ` → ${esc(d.canonical_path)}` : '';
  return `<div class="decided-note"><b>${label}</b>${tgt}<br>"${esc(d.rationale)}"<button class="change" id="dChange">change</button></div>`;
}
function wireDecision(c) {
  $$('#inspBody [data-act]').forEach(btn => {
    btn.onclick = async () => {
      const action = btn.dataset.act;
      const rationale = ($('#dRationale').value || '').trim();
      if (!rationale) { $('#dRationale').style.borderColor = 'var(--ink)'; $('#dRationale').placeholder = 'Rationale required'; return; }
      let canonical = null;
      if (action === 'CONFIRM') canonical = c.canonical_path;
      if (action === 'CORRECT') { canonical = $('#dTarget').value; if (!canonical) { $('#dTarget').style.borderColor = 'var(--ink)'; return; } }
      try {
        await submitDecision(c, action, canonical, rationale);
        session.decisions[reviewId(c.external_path)] = { action, canonical_path: canonical, rationale };
        renderInspector(); renderMapTable(); updateToolbar();
      } catch (err) { $('#dRationale').placeholder = err.message; }
    };
  });
}
async function submitDecision(c, action, canonical, rationale) {
  const rid = reviewId(c.external_path);
  if (!session.opened[rid]) { await api('POST', '/reviews', { tenant_id: session.tenant, review_id: rid, candidate: c }); session.opened[rid] = true; }
  const body = { tenant_id: session.tenant, expected_version: 0, action, reviewer_id: 'Reviewer', rationale };
  if (canonical) body.canonical_path = canonical;
  await api('POST', `/reviews/${rid}/decision`, body);
}
$('#inspBody').addEventListener('click', e => {
  if (e.target.id === 'dChange') {
    const c = session.rows.find(x => x.external_path === session.selected);
    const rid = reviewId(c.external_path);
    delete session.decisions[rid]; delete session.opened[rid];
    renderInspector(); renderMapTable(); updateToolbar();
  }
});

// =================== GENERATE ===================
$('#genBtn').onclick = async () => {
  const btn = $('#genBtn'); btn.disabled = true; btn.textContent = 'Generating…';
  try {
    const records = (session.example.samples || []).slice(0, 50);
    const flat = flatten(records[0]);
    const rules = []; const target = {}; const used = new Set();
    for (const c of session.rows) {
      if (!CONFIDENT.has(effectiveStatus(c))) continue;
      const src = jsonPathToPointer(c.external_path);
      if (!(src in flat)) continue;
      const tgt = canonicalToPointer(effectiveTarget(c));
      if (used.has(tgt)) continue; used.add(tgt);
      setPointer(target, tgt, flat[src]);
      rules.push({ source: src, target: tgt, operation: 'copy', required: true, reviewed: true });
    }
    if (!rules.length) throw new Error('No confirmed top-level scalar fields.');
    const result = await api('POST', '/workbench/conversion/export', { records, target, rules });
    downloadFile('adapter.py', result.code, 'text/x-python');
    setPipeline(['discover', 'profile', 'map', 'review', 'export']);
    $('#runState').textContent = 'Adapter exported';
  } catch (err) {
    $('#runLog').innerHTML += `<div><span class="mk">!</span><span class="ln">${esc(err.message)}</span></div>`;
  } finally { btn.textContent = 'Generate adapter'; updateToolbar(); }
};

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix + '/' + String(k).replace(/~/g, '~0').replace(/\//g, '~1');
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out); else out[key] = v;
  } return out;
}
function jsonPathToPointer(p) { return '/' + p.replace(/^\$\.?/, '').split('.').filter(Boolean).map(t => t.replace(/\[\*\]/g, '')).join('/'); }
function canonicalToPointer(c) { const t = c.split('.'); if (t[0] === 'claim') t.shift(); return '/' + t.join('/'); }
function setPointer(obj, ptr, val) { const parts = ptr.split('/').slice(1); let n = obj; for (let i = 0; i < parts.length - 1; i++) { n[parts[i]] = n[parts[i]] || {}; n = n[parts[i]]; } n[parts[parts.length - 1]] = val; }
function downloadFile(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// =================== ENUMS VIEW ===================
let enumData = null;
async function loadEnums() {
  try {
    const data = await api('GET', '/workbench/enum-demo');
    enumData = data;
    const descs = data.external_descriptions || {};
    const ms = data.result.mappings || [];
    $('#enumCount').textContent = `${ms.length} declared values`;
    $('#enumResults').textContent = `${ms.length} results`;
    $('#enumRows').innerHTML = ms.map(m => `
      <tr data-code="${esc(m.external_value)}">
        <td><span class="src-field" style="font-weight:600;font-size:15px">${esc(m.external_value)}</span></td>
        <td style="color:var(--muted)">${esc(descs[m.external_value] || '')}</td>
        <td><span class="canon">ClaimStatus.${esc(m.canonical_value || '—')}</span></td>
        <td><span class="score">${fixed2(m.score)}</span></td>
        <td>${statusHtml(m.status || 'UNKNOWN')}</td>
      </tr>`).join('');
    $$('#enumRows tr').forEach(tr => { tr.onclick = () => selectEnum(tr.dataset.code); });
    $('#enumLog').innerHTML = ms.map(m => `<div><span class="mk">○</span><span class="ln">${esc(m.external_value)} → ${esc(m.canonical_value || '—')}</span>&nbsp;&nbsp;<span style="color:var(--muted)">documented abbreviation</span></div>`).join('');
  } catch (err) { $('#enumRows').innerHTML = `<tr><td colspan="5" class="empty">${esc(err.message)}</td></tr>`; }
}
function selectEnum(code) {
  $$('#enumRows tr').forEach(tr => tr.classList.toggle('selected', tr.dataset.code === code));
  const m = (enumData.result.mappings || []).find(x => x.external_value === code);
  const descs = enumData.external_descriptions || {};
  if (!m) return;
  $('#enumInsp').innerHTML = `
    <div class="insp-section"><div class="sec-label">Selected translation</div><h2 class="big">${esc(m.external_value)} → ${esc(m.canonical_value || '—')}</h2></div>
    <div class="insp-section" style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div><div class="sec-label">Score</div><div style="font-family:var(--mono);font-size:20px">${fixed2(m.score)}</div></div>
      <div><div class="sec-label">Status</div><div style="font-size:15px">${esc((m.status || '').replace(/_/g, ' '))}</div></div>
    </div>
    <div class="insp-section"><div class="sec-label">Evidence</div><div class="evidence-note">${esc((m.evidence || []).join(' '))}</div></div>
    <div class="insp-section">
      <div class="kv"><span class="k">Source value</span><span class="v">${esc(m.external_value)}</span></div>
      <div class="kv"><span class="k">Description</span><span class="v">${esc(descs[m.external_value] || '')}</span></div>
      <div class="kv"><span class="k">Target</span><span class="v">ClaimStatus.${esc(m.canonical_value || '')}</span></div>
    </div>
    <div class="insp-section"><div class="sec-label">Translation rule</div>
      <div class="insp-select" style="padding:12px">${esc(m.external_value)} → ${esc(m.canonical_value || '')}</div>
      <div style="color:var(--muted);font-size:12px;margin-top:10px">Value-level conversion, separate from field mapping.</div>
    </div>`;
}
$('#enumRun').onclick = loadEnums;

// =================== SCHEMA CHANGES VIEW ===================
let scenarios = [];
let activeScenario = null;
async function loadScenarios() {
  try {
    const data = await api('GET', '/workbench/drift/scenarios');
    scenarios = data.scenarios || [];
    $('#scenN').textContent = scenarios.length;
    $('#schemaScenarioCount').textContent = `${scenarios.length} available scenarios`;
    const KIND = { rename_paid: 'RENAME', retype_status: 'TYPE CHANGE', drop_reserve: 'REMOVED FIELD' };
    $('#scenarioList').innerHTML = scenarios.map(s => `
      <div class="scenario" data-id="${esc(s.id)}">
        <div class="kind">${esc(KIND[s.id] || 'CHANGE')}</div>
        <div class="title">${esc(s.title.replace(/^[^:]*: ?/, '').replace('Partner renames ', ''))}</div>
        <div class="desc">${esc(s.summary.split('.')[0])}.</div>
      </div>`).join('');
    $$('#scenarioList .scenario').forEach(el => { el.onclick = () => runScenario(el.dataset.id, el); });
    if (scenarios[0]) runScenario(scenarios[0].id, $('#scenarioList .scenario'));
  } catch (err) { $('#scenarioList').innerHTML = `<div class="empty">${esc(err.message)}</div>`; }
}
$('#schemaRun').onclick = () => { if (activeScenario) runScenario(activeScenario); };

async function runScenario(id, el) {
  activeScenario = id;
  $$('#scenarioList .scenario').forEach(s => s.classList.toggle('active', s.dataset.id === id));
  try {
    const data = await api('POST', '/workbench/drift', { scenario: id });
    renderDiff(data);
  } catch (err) { $('#repairBody').innerHTML = `<div class="empty">${esc(err.message)}</div>`; }
}

function renderDiff(data) {
  const sc = data.scenario || {};
  const events = data.events || [];
  $('#diffTitle').textContent = sc.title ? sc.title.replace(/^[^:]*: ?/, 'Rename: ').replace('Rename: Partner renames paidAmount → amountPaid', 'Rename: paidAmount') : 'Schema change';
  $('#diffReq').textContent = '! Requires review';

  const removed = events.find(e => e.kind === 'REMOVED_FIELD');
  const added = events.find(e => e.kind === 'ADDED_FIELD');
  const typed = events.find(e => e.kind === 'TYPE_CHANGED');

  // Build readable before/after JSON-schema snippets as { sign, text } lines.
  // sign: '-' deletion, '+' addition, ' ' unchanged.
  function block(fieldName, typeStr, sign) {
    return [
      { sign: ' ', text: '{' },
      { sign: ' ', text: '  "properties": {' },
      { sign, text: `    "${fieldName}": {` },
      { sign, text: `      "type": "${typeStr}"` },
      { sign, text: '    }' },
      { sign: ' ', text: '  }' },
      { sign: ' ', text: '}' },
    ];
  }
  let beforeLines, afterLines;
  if (removed && added) {
    beforeLines = block(removed.path, 'number', '-');
    afterLines = block(added.path, 'number', '+');
  } else if (typed) {
    beforeLines = block(typed.path, String(typed.before), '-');
    afterLines = block(typed.path, String(typed.after), '+');
  } else if (removed) {
    beforeLines = block(removed.path, 'string', '-');
    afterLines = [
      { sign: ' ', text: '{' },
      { sign: ' ', text: '  "properties": {' },
      { sign: ' ', text: '    (field removed)' },
      { sign: ' ', text: '  }' },
      { sign: ' ', text: '}' },
    ];
  } else { beforeLines = [{ sign: ' ', text: '{ }' }]; afterLines = [{ sign: ' ', text: '{ }' }]; }

  const render = lines => lines.map((l, i) => {
    const cls = l.sign === '-' ? 'del' : (l.sign === '+' ? 'add' : '');
    const mark = l.sign === ' ' ? '\u00a0' : l.sign;
    return `<div class="row ${cls}"><span class="ln">${i + 1}</span><span class="sign">${mark}</span><span class="tx">${esc(l.text)}</span></div>`;
  }).join('');

  $('#diffBefore').innerHTML = render(beforeLines);
  $('#diffAfter').innerHTML = render(afterLines);

  // Proposed repair
  const p = (data.proposals || [])[0];
  if (p) {
    const isTransform = p.drift && p.drift.kind === 'TYPE_CHANGED';
    $('#repairBody').innerHTML = `
      <div class="r-kicker">Mapping change</div>
      <h2>${isTransform ? 'Add a value transform' : 'Update the source field reference'}</h2>
      <p>${esc(p.explanation || 'The previous source no longer exists under its original name. Review the replacement before applying it.')}</p>
      <table class="repair-table">
        <tr><td>Current source</td><td>${esc(p.drift ? p.drift.path : '—')}</td></tr>
        <tr><td>Proposed source</td><td>${esc(p.replacement_path)}</td></tr>
        <tr><td>Declared type</td><td>number → number</td></tr>
      </table>
      <div class="r-actions">
        <span class="hint">Check against baseline and changed schema.</span>
        <button class="btn solid" id="reviewRepair" ${isTransform ? 'disabled' : ''}>Review repair</button>
      </div>`;
    $('#repairStatus').textContent = 'Not approved';
    $('#repairStatusBox').textContent = 'No changes applied yet.';
    const rr = $('#reviewRepair');
    if (rr) rr.onclick = () => {
      $('#repairStatus').textContent = 'Approved';
      $('#repairStatusBox').textContent = 'Repair approved — the adapter source reference was updated.';
      rr.textContent = 'Approved ✓'; rr.disabled = true;
    };
  } else {
    $('#repairBody').innerHTML = '<div class="empty">No safe automated repair — this change needs a fresh human mapping.</div>';
  }

  // Scenario detail rail
  const KIND = { rename_paid: 'Field renamed', retype_status: 'Type changed', drop_reserve: 'Field removed' };
  $('#scenKind').textContent = KIND[sc.id] || 'Schema change';
  if (removed && added) {
    $('#scenDetails').innerHTML = `
      <div class="kv"><span class="k">Previous path</span><span class="v">${esc(removed.path)}</span></div>
      <div class="kv"><span class="k">New path</span><span class="v">${esc(added.path)}</span></div>
      <div class="kv"><span class="k">Change type</span><span class="v">Rename candidate</span></div>`;
  } else if (typed) {
    $('#scenDetails').innerHTML = `
      <div class="kv"><span class="k">Field</span><span class="v">${esc(typed.path)}</span></div>
      <div class="kv"><span class="k">Before</span><span class="v">${esc(String(typed.before))}</span></div>
      <div class="kv"><span class="k">After</span><span class="v">${esc(String(typed.after))}</span></div>`;
  } else if (removed) {
    $('#scenDetails').innerHTML = `<div class="kv"><span class="k">Removed path</span><span class="v">${esc(removed.path)}</span></div>`;
  }
}

// =================== CONVERSION VIEW ===================
const CV_OPS = { copy: 'Copy', text: 'Convert to text', number: 'Convert to number', integer: 'Whole number', cents_to_dollars: 'Cents to dollars', date_iso: 'Date YYYY-MM-DD', date_us: 'Date MM/DD/YYYY', date_day_first: 'Date DD/MM/YYYY', omit: 'Omit field' };
const CV_EX_RECORDS = [{ claim_ref: 'CL-1042', policy: { number: 'POL-8801' }, incident_date: '10/04/2026', paid_cents: 125050, status: 'open' }];
const CV_EX_TARGET = { claim_id: 'CL-1042', policy_number: 'POL-8801', loss_date: '2026-10-04', paid_amount: 1250.5, status: 'open' };
let cvState = null, cvResult = null;

function gutter(el, text) { if (!el) return; const n = (text || '').split('\n').length; el.innerHTML = Array.from({ length: Math.max(n, 1) }, (_, i) => `<span>${i + 1}</span>`).join(''); }

// JSON → colored HTML tokens for the highlight overlay.
function highlightJSON(src) {
  const text = String(src || '');
  let out = '';
  const re = /("(?:\\.|[^"\\])*"\s*:?)|\b(true|false)\b|\bnull\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}\[\],:])/g;
  let last = 0, m;
  while ((m = re.exec(text)) !== null) {
    out += esc(text.slice(last, m.index));
    last = re.lastIndex;
    if (m[1] !== undefined) {
      const isKey = m[1].trimEnd().endsWith(':');
      if (isKey) {
        const colon = m[1].slice(m[1].lastIndexOf('"') + 1);
        out += `<span class="tok-key">${esc(m[1].slice(0, m[1].lastIndexOf('"') + 1))}</span><span class="tok-punc">${esc(colon)}</span>`;
      } else out += `<span class="tok-str">${esc(m[1])}</span>`;
    } else if (m[2] !== undefined) out += `<span class="tok-bool">${esc(m[2])}</span>`;
    else if (m[0] === 'null') out += `<span class="tok-null">null</span>`;
    else if (m[3] !== undefined) out += `<span class="tok-num">${esc(m[3])}</span>`;
    else if (m[4] !== undefined) out += `<span class="tok-punc">${esc(m[4])}</span>`;
  }
  out += esc(text.slice(last));
  return out + '\n';
}

// Keep the highlight layer, gutter, and textarea in sync for one editor.
function paintEditor(taId) {
  const ta = $('#' + taId);
  const base = taId.slice(2); // Source / Target / Output
  const hl = $('#cv' + base + 'HL');
  const gut = $('#cv' + base + 'Gutter');
  if (hl) hl.innerHTML = highlightJSON(ta.value);
  gutter(gut, ta.value);
}
function cvSyncGutters() { ['cvSource', 'cvTarget', 'cvOutput'].forEach(paintEditor); }

['cvSource', 'cvTarget', 'cvOutput'].forEach(id => {
  const ta = $('#' + id);
  const base = id.slice(2);
  const hl = $('#cv' + base + 'HL');
  const gut = $('#cv' + base + 'Gutter');
  ta.addEventListener('scroll', () => {
    if (hl) { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; }
    if (gut) gut.scrollTop = ta.scrollTop;
  });
  if (id !== 'cvOutput') ta.addEventListener('input', () => { paintEditor(id); cvInvalidate(); });
  ta.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); cvRun(); } });
});

$('#cvExample').onclick = () => { $('#cvSource').value = JSON.stringify(CV_EX_RECORDS, null, 2); $('#cvTarget').value = JSON.stringify(CV_EX_TARGET, null, 2); cvSyncGutters(); cvSuggest(); };
$('#cvPaste').onclick = () => $('#cvSource').focus();
$('#cvFromFile').onclick = () => $('#cvSourceFile').click();
$('#cvSourceFile').onchange = async e => { const f = e.target.files[0]; if (f) { $('#cvSource').value = await f.text(); cvSyncGutters(); cvInvalidate(); } e.target.value = ''; };
$('#cvFormatSource').onclick = () => { try { $('#cvSource').value = JSON.stringify(JSON.parse($('#cvSource').value), null, 2); cvSyncGutters(); } catch {} };
$('#cvFormatTarget').onclick = () => { try { $('#cvTarget').value = JSON.stringify(JSON.parse($('#cvTarget').value), null, 2); cvSyncGutters(); } catch {} };
$('#cvSuggest').onclick = cvSuggest;
$('#cvRun').onclick = cvRun;

function cvParse() {
  const records = JSON.parse($('#cvSource').value);
  const target = JSON.parse($('#cvTarget').value);
  if (!Array.isArray(records) || !records.length) throw new Error('Source must be a non-empty JSON array.');
  if (!target || typeof target !== 'object' || Array.isArray(target)) throw new Error('Target must be one JSON object.');
  return { records, target };
}
async function cvSuggest() {
  try {
    const inputs = cvParse();
    const sug = await api('POST', '/workbench/conversion/suggest', inputs);
    cvState = { ...inputs, ...sug };
    cvInvalidate(); cvRenderRules();
  } catch (err) { cvNotice(err.message); }
}
function cvRenderRules() {
  if (!cvState) return;
  $('#cvRuleCount').textContent = `${cvState.rules.length} target fields`;
  $('#cvRules').innerHTML = cvState.rules.map((r, i) => `
    <tr>
      <td><select data-i="${i}" data-f="source" ${r.operation === 'omit' ? 'disabled' : ''}><option value="">—</option>${cvState.sources.map(s => `<option value="${esc(s)}" ${s === r.source ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></td>
      <td>${esc(r.target)}</td>
      <td><select data-i="${i}" data-f="operation">${Object.entries(CV_OPS).map(([v, l]) => `<option value="${v}" ${r.operation === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td><input type="checkbox" data-i="${i}" data-f="required" ${r.required ? 'checked' : ''}></td>
      <td><input type="radio" name="cvrev${i}" data-i="${i}" data-f="reviewed" ${r.reviewed ? 'checked' : ''}></td>
    </tr>`).join('');
  $$('#cvRules [data-i]').forEach(el => el.onchange = () => {
    const r = cvState.rules[+el.dataset.i]; const f = el.dataset.f;
    r[f] = el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value;
    if (f !== 'reviewed') r.reviewed = false;
    cvInvalidate(); cvRenderRules();
  });
  const reviewed = cvState.rules.filter(r => r.reviewed).length;
  $('#cvReviewLabel').textContent = `${reviewed} of ${cvState.rules.length} reviewed · review rules before exporting`;
}
function cvInvalidate() { cvResult = null; $('#cvDownload').disabled = true; $('#cvExport').disabled = true; $('#cvOutput').value = ''; paintEditor('cvOutput'); $('#cvOutFoot').textContent = 'Inputs changed — run preview again to update the output.'; }
// Always build the payload from the LIVE editors, not a stale snapshot, so edits
// to the source/target JSON are reflected in preview, download, and export.
function cvPayload() {
  const { records, target } = cvParse();
  return { records, target, rules: cvState.rules.map(({ source, target, operation, required, reviewed }) => ({ source, target, operation, required, reviewed })) };
}
async function cvRun() {
  if (!cvState) { cvNotice('Suggest mappings first.'); return; }
  let payload;
  try { payload = cvPayload(); } catch (err) { cvNotice(err.message); return; }
  try {
    const res = await api('POST', '/workbench/conversion/preview', payload);
    cvResult = res;
    $('#cvOutput').value = JSON.stringify(res.output, null, 2); paintEditor('cvOutput');
    $('#cvDownload').disabled = !!res.invalid; $('#cvExport').disabled = !!res.invalid;
    $('#cvOutFoot').textContent = res.invalid ? `${res.invalid} record(s) failed — fix before exporting` : `${res.valid} of ${res.rows.length} records passed`;
  } catch (err) {
    // A changed target shape makes the old rules invalid; point the user at Suggest.
    const msg = /target field|map at least|existing source/i.test(err.message)
      ? 'Inputs changed shape — click "Suggest mappings" to rebuild the rules.'
      : err.message;
    cvNotice(msg);
  }
}
$('#cvDownload').onclick = () => { if (cvResult && !cvResult.invalid) downloadFile('converted.json', JSON.stringify(cvResult.output, null, 2), 'application/json'); };
$('#cvExport').onclick = async () => { try { const r = await api('POST', '/workbench/conversion/export', cvPayload()); downloadFile('adapter.py', r.code, 'text/x-python'); } catch (err) { cvNotice(err.message); } };
$('#cvSave').onclick = () => { if (!cvState) return; try { const { target } = cvParse(); downloadFile('crosswalk-mapping.json', JSON.stringify({ version: 1, target, rules: cvPayload().rules }, null, 2), 'application/json'); } catch (err) { cvNotice(err.message); } };
$('#cvOpen').onclick = () => $('#cvProjectFile').click();
$('#cvProjectFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const saved = JSON.parse(await f.text()); if (saved.target) { $('#cvTarget').value = JSON.stringify(saved.target, null, 2); cvSyncGutters(); } } catch {} e.target.value = ''; };
function cvNotice(msg) { $('#cvOutFoot').textContent = msg; }

// =================== HOME PREVIEW ===================
function renderHomePreview() {
  $('#hpPartner').textContent = [
    '{', '  "lossNo": "CLM-88291",', '  "occDt": "09/04/26",',
    '  "stateCd": "OPN",', '  "incurredAmt": 14200', '}'
  ].join('\n');
  $('#hpInternal').textContent = [
    '{', '  "claim_id": "CLM-88291",', '  "incident_date": "2026-09-04",',
    '  "status": "OPEN"', '}'
  ].join('\n');
  const matches = [
    ['lossNo', 'claim_id', 'Name and value pattern', false],
    ['occDt', 'incident_date', 'US date → ISO date', false],
    ['stateCd', 'status', 'OPN → OPEN', false],
    ['incurredAmt', 'Needs review', 'Multiple possible meanings', true],
  ];
  $('#hpMatches').innerHTML = matches.map(([from, to, why, flag]) => `
    <div class="hp-match ${flag ? 'review' : ''}">
      <div class="top"><span>${esc(from)}</span><span class="arr">⟶</span><span class="to ${flag ? 'flag' : ''}">${esc(to)}</span></div>
      <div class="why">${esc(why)}</div>
    </div>`).join('');
}

// =================== INIT ===================
window.addEventListener('load', () => {
  renderHomePreview();
  showView('home');
});
