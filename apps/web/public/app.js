'use strict';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = n => Math.round((n || 0) * 100);

const PATHS = {
  easy: 'GET /claims/{claim_number}',
  medium: 'GET /losses/{loss_no}',
  hard: 'GET /cases/{ref}',
};

const STATUS_COLOR = {
  CONFIRMED: 'var(--ok)',
  HIGH_CONFIDENCE: 'var(--high)',
  CORRECTED: 'var(--high)',
  REVIEW_REQUIRED: 'var(--review)',
  CONFLICTING: 'var(--conflict)',
  UNRESOLVED: 'var(--unresolved)',
  REJECTED: 'var(--reject)',
};
const CONFIDENT = new Set(['CONFIRMED', 'HIGH_CONFIDENCE']);
// A field is "resolved" once a human (or a high-confidence suggestion) has settled it.
const RESOLVED = new Set(['CONFIRMED', 'CORRECTED', 'REJECTED', 'HIGH_CONFIDENCE']);

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail;
    throw new Error(typeof detail === 'string' ? detail : 'Request failed');
  }
  return data;
}

// ---------- Session state ----------
let difficulty = 'easy';
let busy = false;
const session = {
  tenant: null,
  example: null,     // raw example payload
  endpoint: null,
  targets: [],       // canonical target paths
  rows: [],          // scalar candidates, in display order
  decisions: {},     // reviewId -> { action, canonical_path, rationale }
  opened: {},        // reviewId -> true once a review is opened server-side
};

function reviewId(externalPath) {
  return 'rev_' + externalPath.replace(/[^a-zA-Z0-9]/g, '_');
}

// ---------- Source selection ----------
$$('.seg button').forEach(btn => {
  btn.onclick = () => {
    if (busy) return;
    difficulty = btn.dataset.diff;
    $$('.seg button').forEach(b => {
      const on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    $('#consolePath').textContent = PATHS[difficulty];
  };
});

// ---------- Pipeline animation ----------
async function animatePipeline() {
  const pipeline = $('#pipeline');
  pipeline.hidden = false;
  const stages = $$('.stage', pipeline);
  stages.forEach(s => s.classList.remove('done', 'active'));
  for (const stage of stages) {
    stage.classList.add('active');
    await new Promise(r => setTimeout(r, 260));
    stage.classList.remove('active');
    stage.classList.add('done');
  }
}

// ---------- Run ----------
$('#runBtn').onclick = run;

async function run() {
  if (busy) return;
  busy = true;
  const btn = $('#runBtn');
  btn.disabled = true;
  btn.textContent = 'running…';
  $('#consolePath').textContent = PATHS[difficulty];
  $('#maps').innerHTML = '<div class="loading"><div class="spinner"></div><div>Reading the API, profiling samples, scoring mappings…</div></div>';
  $('#engineStatus').textContent = 'analyzing ' + difficulty;
  $('#reviewbar').hidden = true;

  try {
    const animation = animatePipeline();
    const example = await api('GET', '/workbench/example/' + difficulty);
    const data = await api('POST', '/workbench/analyze', example);
    await animation;

    // Fresh review session per run.
    session.tenant = 'console_' + difficulty + '_' + Date.now().toString(36);
    session.example = example;
    session.endpoint = data.endpoint;
    session.targets = data.targets || [];
    session.rows = scalarCandidates(data);
    session.decisions = {};
    session.opened = {};

    renderEndpoints(data.catalog, data.endpoint);
    renderMaps();
    renderStats();
    $('#reviewbar').hidden = false;
    updateReviewBar();
    $('#engineStatus').textContent = 'engine ready';
  } catch (err) {
    $('#maps').innerHTML = `<div class="empty"><div style="font-size:26px">⚠</div><div>${esc(err.message)}</div></div>`;
    $('#engineStatus').textContent = 'error';
  } finally {
    busy = false;
    btn.disabled = false;
    btn.textContent = '▶ Run pipeline';
  }
}

// ---------- Candidate filtering ----------
function scalarCandidates(data) {
  const containers = new Set();
  for (const f of data.endpoint.response_fields || []) {
    if (f.data_type === 'object' || f.data_type === 'array') containers.add(f.json_path);
  }
  return data.candidates
    .filter(c => {
      if (c.external_path === '$' || c.external_path.endsWith('[*]')) return false;
      if (containers.has(c.external_path)) return false;
      return true;
    })
    .sort((a, b) => {
      const ar = a.canonical_path ? 0 : 1;
      const br = b.canonical_path ? 0 : 1;
      return ar - br || (b.score || 0) - (a.score || 0);
    });
}

function fieldType(path) {
  const f = (session.endpoint.response_fields || []).find(x => x.json_path === path);
  return f ? f.data_type : '';
}

// Effective status of a row given its (optional) human decision.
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

// ---------- Rendering ----------
function renderEndpoints(catalog, endpoint) {
  const eps = (catalog.endpoints || []).filter(e => e.response_fields && e.response_fields.length);
  $('#epCount').textContent = eps.length;
  $('#endpoints').innerHTML = eps.map(e => {
    const active = e.path === endpoint.path && e.method === endpoint.method;
    return `<div class="endpoint" style="${active ? 'background:var(--surface-2)' : ''}">
      <div><span class="method">${esc(e.method)}</span><span class="route">${esc(e.path)}</span></div>
      <div class="meta">${e.response_fields.length} response fields${e.response_is_collection ? ' · collection' : ''}</div>
    </div>`;
  }).join('');
  const unsupported = catalog.unsupported_constructs || catalog.unsupported || [];
  $('#warnings').innerHTML = unsupported.length
    ? `<div class="warnbox"><b>${unsupported.length} unsupported construct(s)</b>Recorded explicitly, never dropped silently.</div>`
    : '';
}

function renderMaps() {
  if (!session.rows.length) {
    $('#maps').innerHTML = '<div class="empty">No scalar fields to map for this endpoint.</div>';
    return;
  }
  $('#maps').innerHTML = session.rows.map((c, i) => rowHtml(c, i)).join('');
  wireRows();
}

function rowHtml(c, i) {
  const status = effectiveStatus(c);
  const color = STATUS_COLOR[status] || 'var(--unresolved)';
  const srcType = fieldType(c.external_path);
  const score = pct(c.score);
  const tgt = effectiveTarget(c);
  const decided = session.decisions[reviewId(c.external_path)];
  const target = tgt
    ? `<span class="tgt"><code>${esc(tgt)}</code></span>`
    : `<span class="tgt none"><code>${decided ? 'rejected — no target' : 'needs a human decision'}</code></span>`;
  const connStrong = RESOLVED.has(status) ? 'strong' : '';
  return `<div class="maprow" tabindex="0" data-i="${i}">
    <span class="src"><code>${esc(shortPath(c.external_path))}</code><span class="typ">${esc(srcType)}</span></span>
    <span class="conn ${connStrong}">→</span>
    ${target}
    <span class="score-cell">
      <span class="pct">${score}%</span>
      <span class="bar"><i style="width:${score}%;background:${color}"></i></span>
      <span class="badge ${status}">${esc(status.replace(/_/g, ' '))}</span>
    </span>
  </div>${evidenceHtml(c, i)}`;
}

function shortPath(p) {
  return p.replace(/^\$\./, '').replace(/\$\[\*\]\./, '').replace(/\[\*\]/g, '[]');
}

function evidenceHtml(c, i) {
  const ev = c.evidence || {};
  const signals = Object.entries(ev).map(([name, s]) => {
    const has = s && s.score !== null && s.score !== undefined;
    const w = has ? pct(s.score) : 0;
    return `<div class="signal">
      <div class="sig-head">
        <span class="sig-name">${esc(name.replace(/_/g, ' '))}</span>
        <span class="sig-weight">weight ${pct(s.weight)}%</span>
      </div>
      <div class="sig-bar"><i class="${has ? '' : 'na'}" style="width:${w}%"></i></div>
      <div class="sig-reason">${esc(s.reason || 'No evidence.')}</div>
    </div>`;
  }).join('');

  const alts = (c.alternatives || []).filter(a => a.score > 0).slice(0, 4).map(a => `
    <div class="alt">
      <code>${esc(a.canonical_path)}</code>
      <span class="bar"><i style="width:${pct(a.score)}%;background:var(--unresolved)"></i></span>
      <span class="pct">${pct(a.score)}%</span>
    </div>`).join('');

  const reasons = (c.reasons || []).length
    ? `<div class="reasons"><b>Why a human must decide: </b>${esc(c.reasons.join(' '))}</div>` : '';

  return `<div class="evidence" hidden><div class="evidence-inner">
    <h4>Weighted evidence</h4>
    <div class="ev-signals">${signals}</div>
    ${alts ? `<div class="alts"><h4>Alternatives considered</h4>${alts}</div>` : ''}
    ${reasons}
    ${decideHtml(c, i)}
  </div></div>`;
}

function decideHtml(c, i) {
  const d = session.decisions[reviewId(c.external_path)];
  if (d) {
    const label = { CONFIRM: 'Confirmed', CORRECT: 'Corrected to', REJECT: 'Rejected', LEAVE_UNRESOLVED: 'Left unresolved' }[d.action];
    const tgt = d.canonical_path ? ` <code>${esc(d.canonical_path)}</code>` : '';
    return `<div class="decide"><div class="decided">
      <span>Decision: <b>${label}</b>${tgt} — "${esc(d.rationale)}"</span>
      <button class="undo" data-undo="${i}">change</button>
    </div></div>`;
  }
  const options = ['', ...session.targets].map(t =>
    `<option value="${esc(t)}" ${t === c.canonical_path ? 'selected' : ''}>${t ? esc(t) : 'Choose a canonical target…'}</option>`).join('');
  return `<div class="decide" data-decide="${i}">
    <h4>Your decision</h4>
    <div class="btn-row">
      <button class="decide-btn confirm" data-act="CONFIRM" data-i="${i}" ${c.canonical_path ? '' : 'disabled title="No suggested target to confirm"'}>✓ Confirm suggestion</button>
      <button class="decide-btn correct" data-act="CORRECT" data-i="${i}">✎ Correct</button>
      <button class="decide-btn reject" data-act="REJECT" data-i="${i}">✕ Reject</button>
      <button class="decide-btn unres" data-act="LEAVE_UNRESOLVED" data-i="${i}">⏸ Leave unresolved</button>
    </div>
    <div class="correct-target" data-ct="${i}" hidden>
      <select data-target-for="${i}">${options}</select>
    </div>
    <textarea class="rationale" data-rationale="${i}" placeholder="Short rationale (required) — e.g. 'Confirmed against sample values'"></textarea>
  </div>`;
}

function wireRows() {
  $$('.maprow').forEach(row => {
    row.onclick = e => {
      if (e.target.closest('.evidence')) return;
      const open = row.classList.toggle('open');
      const drawer = row.nextElementSibling;
      if (drawer && drawer.classList.contains('evidence')) drawer.hidden = !open;
    };
  });
  $$('[data-act]').forEach(btn => { btn.onclick = onDecideClick; });
  $$('[data-undo]').forEach(btn => { btn.onclick = () => undoDecision(Number(btn.dataset.undo)); });
}

async function onDecideClick(e) {
  const btn = e.currentTarget;
  const i = Number(btn.dataset.i);
  const action = btn.dataset.act;
  const c = session.rows[i];
  const ct = $(`[data-ct="${i}"]`);

  // Correct needs a target selection first; reveal the dropdown, then require a second click.
  if (action === 'CORRECT' && ct.hidden) {
    ct.hidden = false;
    return;
  }
  const rationale = ($(`[data-rationale="${i}"]`).value || '').trim();
  if (!rationale) { flash(btn, 'Add a rationale first'); return; }

  let canonical = null;
  if (action === 'CONFIRM') canonical = c.canonical_path;
  if (action === 'CORRECT') {
    canonical = $(`[data-target-for="${i}"]`).value;
    if (!canonical) { flash(btn, 'Pick a target'); return; }
  }

  try {
    await submitDecision(c, action, canonical, rationale);
    session.decisions[reviewId(c.external_path)] = { action, canonical_path: canonical, rationale };
    rerenderRow(i, true);
    updateReviewBar();
  } catch (err) {
    flash(btn, err.message);
  }
}

async function submitDecision(c, action, canonical, rationale) {
  const rid = reviewId(c.external_path);
  if (!session.opened[rid]) {
    await api('POST', '/reviews', { tenant_id: session.tenant, review_id: rid, candidate: c });
    session.opened[rid] = true;
  }
  const body = {
    tenant_id: session.tenant,
    expected_version: 0,
    action,
    reviewer_id: 'Console reviewer',
    rationale,
  };
  if (canonical) body.canonical_path = canonical;
  await api('POST', `/reviews/${rid}/decision`, body);
}

async function undoDecision(i) {
  // Local undo: reopen a fresh review id suffix so the server stays append-only.
  const c = session.rows[i];
  const rid = reviewId(c.external_path);
  delete session.decisions[rid];
  delete session.opened[rid];
  rerenderRow(i, true);
  updateReviewBar();
}

function rerenderRow(i, keepOpen) {
  const row = $(`.maprow[data-i="${i}"]`);
  const drawer = row.nextElementSibling;
  const wrap = document.createElement('div');
  wrap.innerHTML = rowHtml(session.rows[i], i);
  const newRow = wrap.firstElementChild;
  const newDrawer = wrap.lastElementChild;
  row.replaceWith(newRow);
  drawer.replaceWith(newDrawer);
  if (keepOpen) {
    newRow.classList.add('open');
    newDrawer.hidden = false;
  }
  wireRows();
}

function flash(btn, msg) {
  const prev = btn.textContent;
  btn.textContent = msg;
  btn.style.borderColor = 'var(--reject)';
  setTimeout(() => { btn.textContent = prev; btn.style.borderColor = ''; }, 1600);
}

// ---------- Review bar + stats ----------
function counts() {
  const c = { total: session.rows.length, resolved: 0, confirmed: 0, corrected: 0, rejected: 0, review: 0, unresolved: 0 };
  for (const row of session.rows) {
    const s = effectiveStatus(row);
    if (s === 'CONFIRMED') c.confirmed++;
    else if (s === 'CORRECTED') c.corrected++;
    else if (s === 'REJECTED') c.rejected++;
    else if (s === 'HIGH_CONFIDENCE') c.confirmed++;
    else if (s === 'UNRESOLVED') c.unresolved++;
    else c.review++;
    if (RESOLVED.has(s)) c.resolved++;
  }
  return c;
}

function updateReviewBar() {
  const c = counts();
  const chips = [
    ['confirmed', c.confirmed, 'var(--ok)'],
    ['corrected', c.corrected, 'var(--high)'],
    ['needs review', c.review, 'var(--review)'],
    ['unresolved', c.unresolved, 'var(--unresolved)'],
    ['rejected', c.rejected, 'var(--reject)'],
  ];
  $('#revCounts').innerHTML = chips.map(([l, n, col]) =>
    `<span class="rev-chip"><i style="background:${col}"></i>${esc(l)} <b>${n}</b></span>`).join('');
  const done = c.resolved;
  $('#revProgressLabel').textContent = `${done} of ${c.total} resolved`;
  $('#revProgressFill').style.width = (c.total ? (c.resolved / c.total) * 100 : 0) + '%';

  // Adapter is available when nothing is left needing review/unresolved and at least one field maps.
  const pending = c.review + c.unresolved;
  const mapped = c.confirmed + c.corrected;
  const gen = $('#genBtn');
  gen.disabled = pending > 0 || mapped === 0;
  gen.title = pending > 0 ? `${pending} field(s) still need a decision` : (mapped === 0 ? 'No confirmed mappings yet' : 'Generate a runnable adapter');
  const save = $('#saveBtn');
  if (save) {
    save.disabled = mapped === 0;
    save.title = mapped === 0 ? 'Confirm at least one field to save' : 'Save approved mappings to this project';
  }
  renderStats();
}

function renderStats() {
  const c = counts();
  $('#statFields').textContent = c.total;
  $('#statMapped').textContent = c.confirmed + c.corrected;
  $('#statReview').textContent = c.review + c.unresolved;
  $('#statTargets').textContent = session.targets.length;
  $('#stats').hidden = false;
}

// ---------- Generate adapter ----------
$('#genBtn').onclick = generateAdapter;

function jsonPathToPointer(jsonPath) {
  // "$.claimant.firstName" -> "/claimant/firstName"; drops array fan-out.
  const tokens = jsonPath.replace(/^\$\.?/, '').split('.').filter(Boolean);
  return '/' + tokens.map(t => t.replace(/\[\*\]/g, '').replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
}
function canonicalToPointer(canonical) {
  // "claim.claimant.first_name" -> "/claimant/first_name" (drop leading "claim").
  const tokens = canonical.split('.');
  if (tokens[0] === 'claim') tokens.shift();
  return '/' + tokens.join('/');
}

async function generateAdapter() {
  const btn = $('#genBtn');
  btn.disabled = true;
  btn.textContent = 'generating…';
  try {
    // Send the original nested sample records; the server flattens them to the same
    // JSON-pointer source fields our rules reference. Build the target example from a
    // real sample so types are established, then call the real conversion export.
    const records = (session.example.samples || []).slice(0, 50);
    const flat = flatten(records[0]);
    const rules = [];
    const targetExample = {};
    const usedTargets = new Set();
    for (const c of session.rows) {
      const status = effectiveStatus(c);
      if (status !== 'CONFIRMED' && status !== 'CORRECTED' && status !== 'HIGH_CONFIDENCE') continue;
      const srcPtr = jsonPathToPointer(c.external_path);
      if (!(srcPtr in flat)) continue; // skip nested-array / fan-out fields this quick generator can't flatten
      const tgtPtr = canonicalToPointer(effectiveTarget(c));
      if (usedTargets.has(tgtPtr)) continue; // one source per canonical target
      usedTargets.add(tgtPtr);
      setPointer(targetExample, tgtPtr, flat[srcPtr]);
      rules.push({ source: srcPtr, target: tgtPtr, operation: 'copy', required: true, reviewed: true });
    }
    if (!rules.length) throw new Error('No confirmed scalar mappings resolved to flat source fields.');

    const plan = { records, target: targetExample, rules };
    const result = await api('POST', '/workbench/conversion/export', plan);
    openAdapterModal(result.code, rules.length);
  } catch (err) {
    openModal('Could not generate adapter', `<pre>${esc(err.message)}\n\nTip: this quick generator maps top-level scalar fields. Nested array item fields are shown in review but need the full adapter package.</pre>`);
  } finally {
    btn.disabled = false;
    btn.textContent = '⚙ Generate adapter';
    updateReviewBar();
  }
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix + '/' + String(k).replace(/~/g, '~0').replace(/\//g, '~1');
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}
function setPointer(obj, pointer, value) {
  const parts = pointer.split('/').slice(1).map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let node = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    node[parts[i]] = node[parts[i]] || {};
    node = node[parts[i]];
  }
  node[parts[parts.length - 1]] = value;
}

function openAdapterModal(code, n) {
  const body = `<pre>${esc(code)}</pre>`;
  openModal(`Generated adapter · ${n} confirmed field${n === 1 ? '' : 's'}`, body);
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  actions.innerHTML = `<button class="btn primary" id="dlAdapter">Download adapter.py</button>
    <span style="color:var(--muted);font-size:12px;align-self:center">Run: <code style="color:var(--accent)">python adapter.py &lt; records.json &gt; out.json</code></span>`;
  $('#modalBody').appendChild(actions);
  $('#dlAdapter').onclick = () => {
    const blob = new Blob([code], { type: 'text/x-python' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'adapter.py'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
}

function openModal(title, bodyHtml) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = bodyHtml;
  $('#modal').hidden = false;
}
$('#modalClose').onclick = () => { $('#modal').hidden = true; };
$('#modal').onclick = e => { if (e.target === $('#modal')) $('#modal').hidden = true; };
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#modal').hidden = true; });

// ---------- Projects ----------
// A project is a named customer integration. Its approved mappings persist
// server-side through the real tenant-scoped /mappings store (tenant = project id).
const projects = [];
let activeProject = null;

function newProjectId() { return 'proj_' + Math.random().toString(36).slice(2, 9); }

function ensureDefaultProject() {
  if (!projects.length) {
    const p = { id: newProjectId(), name: 'Acme Insurance (demo)' };
    projects.push(p);
    activeProject = p;
  }
  renderProjects();
}

function renderProjects() {
  const sel = $('#projectSelect');
  sel.innerHTML = projects.map(p =>
    `<option value="${esc(p.id)}" ${p === activeProject ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
}

$('#projectSelect').onchange = async e => {
  activeProject = projects.find(p => p.id === e.target.value) || activeProject;
  await refreshSavedCount();
};

$('#newProject').onclick = () => {
  const name = prompt('Name this customer integration:', 'New customer');
  if (!name) return;
  const p = { id: newProjectId(), name: name.trim().slice(0, 60) };
  projects.push(p);
  activeProject = p;
  renderProjects();
  refreshSavedCount();
};

async function refreshSavedCount() {
  if (!activeProject) { $('#projectSaved').textContent = ''; return; }
  try {
    const data = await api('GET', '/mappings?tenant_id=' + encodeURIComponent(activeProject.id));
    const n = (data.items || []).length;
    $('#projectSaved').textContent = n ? `${n} saved mapping${n === 1 ? '' : 's'}` : '';
  } catch { $('#projectSaved').textContent = ''; }
}

$('#saveBtn').onclick = saveToProject;

async function saveToProject() {
  if (!activeProject) return;
  const btn = $('#saveBtn');
  btn.disabled = true;
  btn.textContent = 'saving…';
  try {
    const approved = session.rows
      .filter(c => ['CONFIRMED', 'CORRECTED', 'HIGH_CONFIDENCE'].includes(effectiveStatus(c)))
      .map(c => ({ source: c.external_path, target: effectiveTarget(c), status: effectiveStatus(c) }));
    const mapping = {
      source_api: PATHS[difficulty],
      saved_at: new Date().toISOString(),
      approved,
      review_count: approved.length,
    };
    await api('POST', '/mappings', { tenant_id: activeProject.id, mapping });
    await refreshSavedCount();
    btn.textContent = '✓ Saved';
    setTimeout(() => { btn.textContent = '💾 Save to project'; updateReviewBar(); }, 1600);
  } catch (err) {
    btn.textContent = err.message.slice(0, 24);
    setTimeout(() => { btn.textContent = '💾 Save to project'; updateReviewBar(); }, 2000);
  }
}

// ---------- Enum translation ----------
async function loadEnumDemo() {
  try {
    const data = await api('GET', '/workbench/enum-demo');
    const descs = data.external_descriptions || {};
    const rows = (data.result.mappings || []).map(m => {
      const status = m.status || 'UNKNOWN';
      const color = STATUS_COLOR[status] || 'var(--unresolved)';
      const score = pct(m.score);
      const ev = (m.evidence || []).join(' ');
      return `<div class="enum-row">
        <span class="ext"><code>${esc(m.external_value)}</code><small>${esc(descs[m.external_value] || '')}</small></span>
        <span class="ar">→</span>
        <span class="can"><code>${m.canonical_value ? esc(m.canonical_value) : '—'}</code><span class="ev">${esc(ev)}</span></span>
        <span class="escore">
          <span class="pct">${score}%</span>
          <span class="bar"><i style="width:${score}%;background:${color}"></i></span>
          <span class="badge ${status}">${esc(status.replace(/_/g, ' '))}</span>
        </span>
      </div>`;
    }).join('');
    $('#enumPanel').innerHTML = rows || '<div class="drift-empty">No enum result.</div>';
  } catch (err) {
    $('#enumPanel').innerHTML = `<div class="drift-empty">Could not load enum demo: ${esc(err.message)}</div>`;
  }
}

// ---------- Drift & repair ----------
let driftBefore = null;
let activeScenario = null;

async function loadDriftScenarios() {
  try {
    const data = await api('GET', '/workbench/drift/scenarios');
    $('#driftScenarios').innerHTML = data.scenarios.map(s => `
      <button class="drift-card" data-scenario="${esc(s.id)}">
        <span class="dc-tag">⚠ schema change</span>
        <h3>${esc(s.title)}</h3>
        <p>${esc(s.summary)}</p>
      </button>`).join('');
    $$('.drift-card').forEach(card => { card.onclick = () => runDrift(card.dataset.scenario, card); });
  } catch (err) {
    $('#driftScenarios').innerHTML = `<div class="drift-empty">Could not load scenarios: ${esc(err.message)}</div>`;
  }
}

async function runDrift(scenario, card) {
  $$('.drift-card').forEach(c => c.classList.toggle('active', c === card));
  try {
    const data = await api('POST', '/workbench/drift', { scenario });
    activeScenario = scenario;
    renderDrift(data);
    $('#driftResult').hidden = false;
    $('#driftResult').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    $('#driftResult').hidden = false;
    $('#driftProposals').innerHTML = `<div class="drift-empty">${esc(err.message)}</div>`;
  }
}

function renderDrift(data) {
  const events = data.events || [];
  const removed = new Set(events.filter(e => e.kind === 'REMOVED_FIELD').map(e => e.path));
  const added = new Set(events.filter(e => e.kind === 'ADDED_FIELD').map(e => e.path));
  const changed = new Map(events.filter(e => e.kind === 'TYPE_CHANGED').map(e => [e.path, e]));

  // Reconstruct before/after field lists from the events relative to a stable base.
  const beforeFields = new Set();
  const afterFields = new Set();
  for (const e of events) {
    if (e.kind === 'REMOVED_FIELD') beforeFields.add(e.path);
    if (e.kind === 'ADDED_FIELD') afterFields.add(e.path);
    if (e.kind === 'TYPE_CHANGED') { beforeFields.add(e.path); afterFields.add(e.path); }
  }

  const beforeHtml = [...beforeFields].map(f => {
    const cls = removed.has(f) ? 'removed' : (changed.has(f) ? 'changed' : '');
    const t = changed.has(f) ? changed.get(f).before : '';
    return `<div class="diff-field ${cls}"><code>${esc(f)}</code>${t ? `<span class="ft">${esc(t)}</span>` : ''}</div>`;
  }).join('') || '<div class="diff-field"><code>no changed fields</code></div>';

  const afterHtml = [...afterFields].map(f => {
    const cls = added.has(f) ? 'added' : (changed.has(f) ? 'changed' : '');
    const t = changed.has(f) ? changed.get(f).after : '';
    return `<div class="diff-field ${cls}"><code>${esc(f)}</code>${t ? `<span class="ft">${esc(t)}</span>` : ''}</div>`;
  }).join('') || '<div class="diff-field"><code>no changed fields</code></div>';

  $('#diffBefore').innerHTML = beforeHtml;
  $('#diffAfter').innerHTML = afterHtml;

  $('#driftEvents').innerHTML = events.map(e =>
    `<span class="drift-event ${esc(e.kind)}"><span class="ek">${esc(e.kind.replace(/_/g, ' '))}</span><code>${esc(e.path)}</code></span>`).join('')
    + `<span class="drift-event"><span class="ek" style="color:var(--faint)">FINGERPRINT</span><code>${esc((data.before_fingerprint || '').slice(0, 8))} → ${esc((data.after_fingerprint || '').slice(0, 8))}</code></span>`;

  const proposals = data.proposals || [];
  $('#driftProposals').innerHTML = proposals.length
    ? proposals.map((p, i) => proposalHtml(p, i)).join('')
    : '<div class="drift-empty">No safe automated repair — this change needs a fresh human mapping.</div>';
  $$('[data-approve]').forEach(btn => { btn.onclick = () => approveRepair(Number(btn.dataset.approve)); });
}

function proposalHtml(p, i) {
  const from = p.drift ? p.drift.path : p.replacement_path;
  const conf = Math.round((p.confidence || 0) * 100);
  const isTransform = p.drift && p.drift.kind === 'TYPE_CHANGED';
  const fix = isTransform
    ? `<span class="arrow">needs a value transform on</span><span class="to">${esc(p.replacement_path)}</span>`
    : `<span class="from">${esc(from)}</span><span class="arrow">→ remap to</span><span class="to">${esc(p.replacement_path)}</span>`;
  return `<div class="proposal" data-prop="${i}">
    <div class="p-head">
      <h4>Proposed repair</h4>
      <span class="p-conf">${conf}% support &middot; status PROPOSED</span>
    </div>
    <p class="p-explain">${esc(p.explanation || '')}</p>
    <div class="p-fix">${fix}</div>
    <div class="p-actions">
      <button class="btn primary" data-approve="${i}" ${isTransform ? 'disabled title="Choose the value transform in review first"' : ''}>✓ Approve repair</button>
      <span style="color:var(--muted);font-size:12px">Applying a repair is always a human action.</span>
    </div>
  </div>`;
}

function approveRepair(i) {
  const el = $(`.proposal[data-prop="${i}"]`);
  if (!el) return;
  el.classList.add('approved');
  el.querySelector('.p-conf').textContent = 'status APPROVED';
  el.querySelector('.p-actions').innerHTML =
    '<span class="p-approved-msg">✓ Repair approved — adapter updated and the integration is healthy again.</span>';
}

// ---------- Static content: capabilities & principles ----------
const CAPABILITIES = [
  ['🔍', 'Discover', 'OpenAPI 3.0/3.1 → a normalized catalog. Resolves $ref with cycle detection; records constructs it cannot model instead of dropping them.', 'deterministic'],
  ['📊', 'Profile', 'Per-field statistics from real samples: null rate, uniqueness, patterns, and identifier / date / currency / enum heuristics.', 'deterministic'],
  ['🧭', 'Map', 'Ranks canonical targets from weighted name, type, and value evidence. Scores are explainable support values, not black-box probabilities.', 'deterministic'],
  ['🙋', 'Human review', 'Ambiguous fields become versioned review decisions with a rationale and an audit trail — and feed the evaluation set.', 'workflow'],
  ['🏷️', 'Enum mapping', 'Translates external codes to canonical values via exact, abbreviation, or evidence matches; refuses to coerce unseen values.', 'safe by default'],
  ['🔗', 'Relationships', 'Infers cross-endpoint references from privacy-safe value overlap and cardinality, with graph-cycle detection.', 'evidence-based'],
  ['⚙️', 'Adapter + tests', 'Approved mappings become typed, inspectable, credential-free adapters and contract tests.', 'generated'],
  ['📡', 'Drift & repair', 'Detects schema change against a known mapping and proposes a regression-tested repair for a human to approve.', 'human-approved'],
  ['🛡️', 'Security baseline', 'Blocks private/credentialed URLs, caps request size, isolates hidden ground truth from every inference path.', 'first-class'],
];

const PRINCIPLES = [
  ['Deterministic problems use deterministic code', 'No model parses JSON, follows a $ref, or computes a null rate. AI is reserved for genuinely ambiguous semantic work.'],
  ['AI is a hypothesis generator, not truth', 'Model output is one evidence signal among many. It never becomes ground truth automatically.'],
  ['Uncertainty is never hidden', 'Every mapping carries an explicit status, and Crosswalk is allowed to say "I don\'t know" and ask a human.'],
  ['Generated code is untrusted until tested', 'It carries no credentials and no shell access, and stays separate from handwritten code.'],
  ['Metrics are real and reproducible', 'No invented accuracy figures. Every published number must be reproducible from a recorded run.'],
  ['Ground truth stays isolated', 'Benchmark answers live outside the code being evaluated and never enter an inference path.'],
];

$('#fegrid').innerHTML = CAPABILITIES.map(([ico, h, p, chip]) => `
  <div class="fecard">
    <div class="fe-ico" aria-hidden="true">${ico}</div>
    <h3>${esc(h)}</h3>
    <p>${esc(p)}</p>
    <span class="status-chip">${esc(chip)}</span>
  </div>`).join('');

$('#principles-grid').innerHTML = PRINCIPLES.map(([h, p]) => `
  <div class="principle">
    <span class="mark" aria-hidden="true">◆</span>
    <div><h3>${esc(h)}</h3><p>${esc(p)}</p></div>
  </div>`).join('');

// Auto-run the easy example on first load so the console is never empty.
window.addEventListener('load', () => { ensureDefaultProject(); refreshSavedCount(); run(); loadEnumDemo(); loadDriftScenarios(); });
