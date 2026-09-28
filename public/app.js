// Dashboard client: one EventSource per selected session; server pushes list + incremental timeline.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => (n == null ? '—' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : n.toLocaleString());
const pct = (x) => (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%';
const ago = (ms) => {
  const s = (Date.now() - ms) / 1000;
  return s < 60
    ? `${Math.round(s)}s`
    : s < 3600
      ? `${Math.round(s / 60)}m`
      : s < 86400
        ? `${Math.round(s / 3600)}h`
        : `${Math.round(s / 86400)}d`;
};
const clock = (ts) => (ts ? new Date(ts).toLocaleTimeString([], { hour12: false }) : '');
const base = (p) => (p || '').split('/').filter(Boolean).pop() || p;

const GROUPS = {
  system: { label: 'System prompt', color: 'var(--c-system)' },
  tools: { label: 'Tool definitions', color: 'var(--c-tools)' },
  conversation: { label: 'Conversation', color: 'var(--c-conversation)' },
  toolcalls: { label: 'Tool calls', color: 'var(--c-toolcalls)' },
  toolresults: { label: 'Tool results', color: 'var(--c-toolresults)' },
  injected: { label: 'Injected context', color: 'var(--c-injected)' },
  summary: { label: 'Compaction summary', color: 'var(--c-summary)' },
  unaccounted: { label: 'Unaccounted', color: 'var(--c-unaccounted)' },
};
function groupOf(category) {
  if (['User prompts', 'Assistant text', 'Thinking', 'Images'].includes(category)) return 'conversation';
  if (category.startsWith('Tool calls')) return 'toolcalls';
  if (category.startsWith('Tool results')) return 'toolresults';
  if (category === 'Compaction summary') return 'summary';
  return 'injected';
}
const KIND_FILTERS = [
  ['all', 'All'],
  ['user', 'User'],
  ['assistant', 'Assistant'],
  ['thinking', 'Thinking'],
  ['tool_use', 'Tool calls'],
  ['tool_result', 'Tool results'],
  ['attachment', 'Attachments'],
  ['injected', 'Injected'],
  ['system', 'System'],
];

const state = {
  selected: new URLSearchParams(location.hash.slice(1)).get('s'),
  all: false,
  sessions: [],
  detail: null,
  events: [],
  filter: 'all',
  es: null,
};

function connect() {
  state.es?.close();
  const q = new URLSearchParams();
  if (state.selected) q.set('session', state.selected);
  if (state.all) q.set('all', '1');
  const es = new EventSource('/events?' + q);
  state.es = es;
  es.addEventListener('sessions', (e) => {
    const d = JSON.parse(e.data);
    state.sessions = d.sessions;
    $('listHint').textContent = state.all
      ? `${d.sessions.length} sessions`
      : `${d.sessions.length} live (changed in last ${d.liveWindowMin} min)`;
    renderList();
  });
  es.addEventListener('session', (e) => onDetail(JSON.parse(e.data)));
  es.onopen = () => $('live').classList.add('on');
  es.onerror = () => {
    $('live').classList.remove('on');
    $('liveText').textContent = 'reconnecting…';
  };
}

function select(id) {
  state.selected = id;
  state.detail = null;
  state.events = [];
  location.hash = id ? 's=' + id : '';
  $('timeline').innerHTML = '';
  connect();
}

function onDetail(d) {
  const first = !state.detail || d.reset || d.id !== state.detail.id;
  state.events = first ? d.events : state.events.concat(d.events);
  state.detail = d;
  $('empty').hidden = true;
  $('view').hidden = false;
  renderDetail(d);
  renderTimeline(first);
  const live = $('live');
  live.classList.add('flash');
  setTimeout(() => live.classList.remove('flash'), 600);
  $('liveText').textContent = d.live ? `updated ${clock(d.mtimeMs)}` : `idle since ${ago(d.mtimeMs)}`;
}

function renderList() {
  const ul = $('sessions');
  ul.innerHTML =
    state.sessions
      .map((s) => {
        const p = s.contextPct ?? 0;
        const title = s.title || (s.parsed ? 'Untitled session' : s.id.slice(0, 8));
        return `<li data-id="${s.id}" class="${s.id === state.selected ? 'active' : ''}">
      <div class="s-title">${s.live ? '<span class="pill-live"></span>' : ''}${esc(title)}</div>
      <div class="s-meta"><span class="path">${esc(base(s.cwd) || s.dir)}</span><span>${s.contextTokens != null ? fmt(s.contextTokens) + ' · ' : ''}${ago(s.mtimeMs)}</span></div>
      ${s.contextTokens != null ? `<div class="mini"><i class="${p > 0.8 ? 'hot' : ''}" style="width:${Math.min(100, p * 100)}%"></i></div>` : ''}
    </li>`;
      })
      .join('') || '<li class="hint">No sessions in this window.</li>';
}

function segments(d) {
  const b = d.breakdown;
  const groups = {};
  for (const c of b.categories) groups[groupOf(c.category)] = (groups[groupOf(c.category)] || 0) + c.tokens;
  const segs = [
    ['system', b.systemPrompt],
    ['tools', b.toolDefinitions],
    ...['conversation', 'toolcalls', 'toolresults', 'injected', 'summary'].map((g) => [g, groups[g] || 0]),
  ].filter(([, v]) => v > 0);
  // Estimates are chars/4; if they overshoot the real usage, scale them down to fit.
  const est = segs.reduce((s, [, v]) => s + v, 0);
  const scale = b.actual && est > b.actual ? b.actual / est : 1;
  const out = segs.map(([k, v]) => ({ key: k, tokens: Math.round(v * scale) }));
  if (b.unaccounted > 0) out.push({ key: 'unaccounted', tokens: b.unaccounted });
  return { out, scaled: scale < 1 };
}

function renderDetail(d) {
  const s = d.summary;
  $('title').textContent = s.title || s.lastPrompt?.slice(0, 90) || 'Untitled session';
  $('meta').innerHTML = [
    s.cwd && `<code>${esc(s.cwd)}</code>`,
    s.gitBranch && `⎇ ${esc(s.gitBranch)}`,
    s.model && esc(s.model),
    s.version && `v${esc(s.version)}`,
    `${s.turns} API turns`,
    s.compactions.length ? `${s.compactions.length} compaction${s.compactions.length > 1 ? 's' : ''}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  $('used').innerHTML = `${fmt(s.contextTokens)} <small>/ ${fmt(s.contextWindow)}</small>`;
  $('usedSub').textContent = `${pct(s.contextPct)} of the context window used · ${fmt(s.contextWindow - s.contextTokens)} free`;
  $('cacheKv').innerHTML = `
    <span>cache read</span><b>${fmt(s.cacheReadTokens)}</b>
    <span>cache write</span><b>${fmt(s.cacheCreationTokens)}</b>
    <span>uncached input</span><b>${fmt(s.uncachedInputTokens)}</b>
    <span>last output</span><b>${fmt(s.lastOutputTokens)}</b>`;

  const { out, scaled } = segments(d);
  const W = s.contextWindow || 1;
  $('stack').innerHTML = out
    .map(
      (g) =>
        `<div title="${esc(GROUPS[g.key].label)}: ${fmt(g.tokens)} tokens" style="width:${(g.tokens / W) * 100}%;background:${GROUPS[g.key].color}"></div>`,
    )
    .join('');
  $('legend').innerHTML =
    out.map((g) => `<li><i style="background:${GROUPS[g.key].color}"></i>${GROUPS[g.key].label} <b>${fmt(g.tokens)}</b></li>`).join('') +
    `<li><i style="background:var(--free)"></i>Free <b>${fmt(Math.max(0, W - s.contextTokens))}</b></li>`;

  const b = d.breakdown;
  const notes = [];
  if (b.toolCount)
    notes.push(`${b.toolCount} tool schemas are sent every turn; ${b.mcpTools} are MCP tools ≈ ${fmt(b.mcpToolTokens)} tokens.`);
  notes.push('Total is exact (API usage of the last turn); the split is estimated from the transcript at ~4 chars/token.');
  if (scaled) notes.push('Estimates exceeded the real total and were scaled to fit.');
  if (!b.toolDefinitions) notes.push('No prompt snapshot in this transcript, so system prompt + tools fall under “Unaccounted”.');
  $('gaugeNote').textContent = notes.join(' ');

  renderChart(d);
  renderBreakdown(d);
  renderSubagents(d);
}

function renderChart(d) {
  const pts = d.usageHistory;
  const el = $('chart');
  if (pts.length < 2) {
    el.innerHTML = '<p class="note">Not enough turns yet.</p>';
    return;
  }
  const W = 600,
    H = 200,
    L = 40,
    R = 8,
    T = 10,
    B = 20;
  const peak = Math.max(...pts.map((p) => p.tokens));
  const win = d.summary.contextWindow;
  const showLimit = peak > win * 0.6;
  const ymax = showLimit ? win * 1.02 : peak * 1.15 || 1;
  const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - v / ymax) * (H - T - B);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.tokens).toFixed(1)}`).join('');
  const ticks = [0, 0.5, 1].map((f) => ymax * f);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    ${ticks.map((t) => `<line class="axis" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${fmt(Math.round(t))}</text>`).join('')}
    <path class="area" d="${line}L${x(pts.length - 1)},${y(0)}L${x(0)},${y(0)}Z"/>
    <path class="lineP" d="${line}"/>
    ${showLimit ? `<line class="limit" x1="${L}" x2="${W - R}" y1="${y(win)}" y2="${y(win)}"/><text x="${W - R}" y="${y(win) - 4}" text-anchor="end">window ${fmt(win)}</text>` : ''}
    ${pts.map((p, i) => (p.compaction ? `<line class="compact" x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H - B}"/>` : '')).join('')}
    <text x="${L}" y="${H - 4}">turn 1</text><text x="${W - R}" y="${H - 4}" text-anchor="end">turn ${pts.length}</text>
  </svg>`;
}

function renderBreakdown(d) {
  const cats = d.breakdown.categories;
  const max = Math.max(1, ...cats.map((c) => c.tokens));
  const byGroup = {};
  for (const c of cats) (byGroup[groupOf(c.category)] ||= []).push(c);
  const order = ['toolresults', 'toolcalls', 'conversation', 'injected', 'summary'];
  $('breakdown').innerHTML =
    order
      .filter((g) => byGroup[g])
      .map((g) => {
        const rows = byGroup[g].slice(0, 12);
        const more = byGroup[g].length - rows.length;
        return (
          `<tr class="group"><td colspan="4">${GROUPS[g].label}</td></tr>` +
          rows
            .map(
              (c) =>
                `<tr><td class="name" title="${esc(c.category)}">${esc(c.category.replace(/^Tool (results|calls): /, ''))}</td><td class="num">${c.count}×</td><td class="num">${fmt(c.tokens)}</td><td class="bar"><i style="width:${(c.tokens / max) * 100}%;background:${GROUPS[g].color}"></i></td></tr>`,
            )
            .join('') +
          (more > 0 ? `<tr><td colspan="4" class="name"><small>+${more} more</small></td></tr>` : '')
        );
      })
      .join('') || '<tr><td>No messages yet.</td></tr>';
}

function renderSubagents(d) {
  const card = $('subagentsCard');
  card.hidden = !d.subagents.length;
  $('subagents').innerHTML = d.subagents
    .map(
      (a) => `<tr>
    <td class="name">${esc(a.agentType || 'agent')} <small>${esc(a.description || a.id)}</small></td>
    <td class="num">${a.turns} turn${a.turns === 1 ? '' : 's'}</td><td class="num">${fmt(a.contextTokens)}</td><td class="num">${ago(a.mtimeMs)} ago</td></tr>`,
    )
    .join('');
}

function kindColor(ev) {
  if (ev.kind === 'compact_summary') return GROUPS.summary.color;
  if (ev.kind === 'system') return 'var(--muted)';
  return GROUPS[groupOf(ev.category)].color;
}

function eventRow(ev, cut) {
  if (ev.kind === 'compact_boundary')
    return `<li class="boundary">⟲ ${esc(ev.preview)} <small>${clock(ev.ts)} · everything above is history only</small></li>`;
  const out = ev.seq < cut || ev.notInContext;
  const label =
    ev.kind === 'tool_use' || ev.kind === 'tool_result'
      ? `${ev.kind === 'tool_use' ? '→' : '←'} ${ev.tool}`
      : ev.category.replace(/ \(.*\)$/, '');
  return `<li class="${out ? 'out' : ''}" data-seq="${ev.seq}">
    <span class="t">${clock(ev.ts)}</span>
    <span class="k" title="${esc(ev.category)}"><i style="background:${kindColor(ev)}"></i>${esc(label)}${ev.isError ? '<span class="badge err">error</span>' : ''}${ev.notInContext ? '<span class="badge">not sent</span>' : ''}</span>
    <span class="p${ev.truncated ? ' clickable' : ''}">${esc(ev.preview)}</span>
    <span class="n">${ev.tokens ? fmt(ev.tokens) : ''}</span>
  </li>`;
}

const MAX_ROWS = 800;
function renderTimeline(first) {
  const list = $('timeline');
  const cut = state.detail.lastCompactionSeq;
  const f = state.filter;
  const match = (e) => f === 'all' || e.kind === f || e.kind === 'compact_boundary';
  const shown = state.events.filter(match);
  $('tlCount').textContent = `(${state.events.length} events${state.events.length !== shown.length ? `, ${shown.length} shown` : ''})`;
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  const rows = shown.slice(-MAX_ROWS);
  const hidden = shown.length - rows.length;
  // Re-render fully (cheap at ≤800 rows) so compaction dimming stays correct.
  list.innerHTML =
    (hidden ? `<li class="boundary"><small>${hidden} earlier events not rendered</small></li>` : '') +
    rows.map((e) => eventRow(e, cut)).join('');
  if ($('follow').checked && (first || nearBottom)) list.scrollTop = list.scrollHeight;
}

$('timeline').addEventListener('click', async (e) => {
  const p = e.target.closest('.p.clickable');
  if (!p) return;
  const seq = p.parentElement.dataset.seq;
  if (p.classList.toggle('expanded')) {
    p.textContent = 'loading…';
    const r = await fetch(`/api/session/${state.selected}/event/${seq}`);
    p.textContent = r.ok ? (await r.json()).full : 'failed to load';
  } else {
    p.textContent = state.events.find((x) => String(x.seq) === seq)?.preview || '';
  }
});

$('sessions').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-id]');
  if (li) select(li.dataset.id);
});
$('showAll').addEventListener('change', (e) => {
  state.all = e.target.checked;
  connect();
});
$('filters').innerHTML = KIND_FILTERS.map(([k, l]) => `<button data-k="${k}" class="${k === 'all' ? 'on' : ''}">${l}</button>`).join('');
$('filters').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.filter = b.dataset.k;
  for (const x of $('filters').children) x.classList.toggle('on', x === b);
  renderTimeline(true);
});
window.addEventListener('hashchange', () => {
  const id = new URLSearchParams(location.hash.slice(1)).get('s');
  if (id !== state.selected) select(id);
});
setInterval(renderList, 30000); // keep "ago" labels fresh

connect();
