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

// Status → bar color
const STATUS_COLOR = {
  CONFIRMED: 'var(--ok)',
  HIGH_CONFIDENCE: 'var(--high)',
  REVIEW_REQUIRED: 'var(--review)',
  CONFLICTING: 'var(--conflict)',
  UNRESOLVED: 'var(--unresolved)',
  REJECTED: 'var(--reject)',
};
const CONFIDENT = new Set(['CONFIRMED', 'HIGH_CONFIDENCE']);

let difficulty = 'easy';
let busy = false;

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
    await new Promise(r => setTimeout(r, 280));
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

  try {
    const animation = animatePipeline();
    const example = await (await fetch('/workbench/example/' + difficulty)).json();
    const res = await fetch('/workbench/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(example),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Analysis failed');
    await animation;
    render(data);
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

// ---------- Render ----------
function render(data) {
  renderEndpoints(data.catalog, data.endpoint);
  renderMaps(data);
  renderStats(data);
}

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

  // Unsupported constructs (if discovery surfaced any)
  const unsupported = catalog.unsupported_constructs || catalog.unsupported || [];
  $('#warnings').innerHTML = unsupported.length
    ? `<div class="warnbox"><b>${unsupported.length} unsupported construct(s)</b>Recorded explicitly, never dropped silently.</div>`
    : '';
}

function scalarCandidates(data) {
  // Keep leaf (scalar) fields, newest-ranked first. Drop array/object containers
  // and synthetic root/array-item paths — they are not actionable scalar mappings.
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

function fieldType(endpoint, path) {
  const f = (endpoint.response_fields || []).find(x => x.json_path === path);
  return f ? f.data_type : '';
}

function renderMaps(data) {
  const rows = scalarCandidates(data);
  if (!rows.length) {
    $('#maps').innerHTML = '<div class="empty">No scalar fields to map for this endpoint.</div>';
    return;
  }
  $('#maps').innerHTML = rows.map((c, i) => rowHtml(c, i, data.endpoint)).join('');
  $$('.maprow').forEach(row => {
    row.onclick = () => {
      const open = row.classList.toggle('open');
      const drawer = row.nextElementSibling;
      if (drawer && drawer.classList.contains('evidence')) drawer.hidden = !open;
    };
  });
}

function rowHtml(c, i, endpoint) {
  const status = c.status || 'UNRESOLVED';
  const color = STATUS_COLOR[status] || 'var(--unresolved)';
  const srcType = fieldType(endpoint, c.external_path);
  const score = pct(c.score);
  const target = c.canonical_path
    ? `<span class="tgt"><code>${esc(c.canonical_path)}</code></span>`
    : `<span class="tgt none"><code>needs a human decision</code></span>`;
  const connStrong = CONFIDENT.has(status) ? 'strong' : '';
  return `<div class="maprow" tabindex="0" data-i="${i}">
    <span class="src"><code>${esc(shortPath(c.external_path))}</code><span class="typ">${esc(srcType)}</span></span>
    <span class="conn ${connStrong}">→</span>
    ${target}
    <span class="score-cell">
      <span class="pct">${score}%</span>
      <span class="bar"><i style="width:${score}%;background:${color}"></i></span>
      <span class="badge ${status}">${esc(status.replace(/_/g, ' '))}</span>
    </span>
  </div>${evidenceHtml(c)}`;
}

function shortPath(p) {
  return p.replace(/^\$\./, '').replace(/\$\[\*\]\./, '').replace(/\[\*\]/g, '[]');
}

function evidenceHtml(c) {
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
  </div></div>`;
}

function renderStats(data) {
  const rows = scalarCandidates(data);
  const confident = rows.filter(c => c.canonical_path && CONFIDENT.has(c.status || '')).length;
  const review = rows.filter(c => !CONFIDENT.has(c.status || '')).length;
  $('#statFields').textContent = rows.length;
  $('#statMapped').textContent = confident;
  $('#statReview').textContent = review;
  $('#statTargets').textContent = (data.targets || []).length;
  $('#stats').hidden = false;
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
window.addEventListener('load', () => { run(); });
