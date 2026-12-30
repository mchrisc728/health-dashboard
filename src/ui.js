/* The page. Reads HealthHub.resolve() and draws it; holds no health logic of its own. */
{
  const H = globalThis.HealthHub, $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k in e && k !== 'style' ? (e[k] = v) : e.setAttribute(k, v); e.append(...kids.filter((x) => x !== null && x !== undefined)); return e; };
  const fill = (node, ...kids) => { node.replaceChildren(...kids.filter(Boolean)); return node; };
  const copy = (x) => JSON.parse(JSON.stringify(x));

  // settings live in this browser only
  const KEY = 'health-dashboard-settings';
  const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
  const state = { settings: saved.settings || copy(H.DEFAULT_SETTINGS), targets: { ...H.TARGETS, ...saved.targets }, n: saved.n || 30, manual: {}, day: null, hover: null, why: 'all', shown: 12, mine: false };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ settings: state.settings, targets: state.targets, n: state.n })); } catch { /* private mode: settings last until reload */ } };

  let entries = H.loadFiles(H.sampleFiles()), R, all, shown;
  const app = (a) => (H.APPS[a] ? H.APPS[a].label : a);
  const num = (v, d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const hm = (h) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
  const show = (metric, v) => metric === 'sleep' ? hm(v) : metric === 'weight' ? num(v, 1) + ' lb' : num(v) + (H.METRICS[metric].unit ? ' ' + H.METRICS[metric].unit : '');
  const date = (d, o = { month: 'short', day: 'numeric' }) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
  const val = (d, m, k = 'value') => R.days[d]?.[m]?.[k];
  const css = (v) => `var(--${v})`;
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const series = (m, k) => shown.map((d) => val(d, m, k)).filter((v) => v !== undefined);

  function update() {
    R = H.resolve(entries, state.settings, state.manual);
    const got = Object.keys(R.days).sort();
    all = got.length ? Array.from({ length: Math.min(3660, Math.round((Date.parse(got.at(-1)) - Date.parse(got[0])) / 864e5) + 1) }, (_, i) => H.addDays(got.at(-1), -i)).reverse() : [];
    shown = all.slice(-state.n);
    if (!all.includes(state.day)) state.day = all.at(-1);
    hero(); chart(); day(); apps(); dupes(); table();
    for (const b of $('range').children) b.ariaPressed = String(+b.dataset.n === state.n);
  }

  function hero() {
    const T = state.targets, sleep = series('sleep'), prot = series('food', 'protein'), kcal = series('food'), steps = series('steps'), ready = series('readiness'), w = series('weight');
    const hit = prot.filter((p) => p >= T.protein).length;
    const parts = [sleep.length && `${hm(mean(sleep))} of sleep a night`, prot.length && `protein target hit on ${hit} of ${prot.length} days`].filter(Boolean);
    $('find').textContent = parts.length ? parts.join(', ') : 'No sleep or food in these files yet';
    const f = (name, v, note) => el('div', {}, el('dt', { textContent: name }), el('dd', { className: 'v', textContent: v }), el('dd', { className: 'n', textContent: note }));
    fill($('figs'),
      ready.length && f('Readiness', num(mean(ready)), `lowest ${num(Math.min(...ready))}`),
      kcal.length && f('Calories a day', num(mean(kcal)), `target ${num(T.kcal)}`),
      prot.length && f('Protein a day', num(mean(prot)) + ' g', `target ${num(T.protein)} g`),
      steps.length && f('Steps a day', num(mean(steps)), `target ${num(T.steps)}`),
      w.length > 1 && f('Weight', num(w.at(-1), 1) + ' lb', `${w.at(-1) <= w[0] ? 'down' : 'up'} ${num(Math.abs(w.at(-1) - w[0]), 1)} lb in ${shown.length} days`));
  }

  /* ---- the lined-up charts: one svg, one shared set of days ---- */
  const NS = 'http://www.w3.org/2000/svg';
  const s = (parent, tag, at, text) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); if (text !== undefined) e.textContent = text; parent.append(e); return e; };
  const LEFT = 58, RIGHT = 10, PLOT = 78, GAP = 14;
  let X = null;
  const rowsOf = () => { const T = state.targets; return [
    { title: 'Sleep', m: 'sleep', bars: [['deep', 'Deep', 'deep'], ['rem', 'REM', 'rem'], ['light', 'Light', 'light'], ['unstaged', 'No stages', 'axis']], goal: T.sleep, fmt: (v) => num(v) + 'h', goalText: `target ${num(T.sleep, 1)}h` },
    { title: 'Scores', m: 'readiness', lines: [['sleepScore', 'Sleep score', 'violet'], ['readiness', 'Readiness', 'green']], min: 50, max: 100, fmt: (v) => num(v) },
    { title: 'Calories eaten', m: 'food', bars: [['value', '', 's1']], goal: T.kcal, fmt: num, goalText: `target ${num(T.kcal)}` },
    { title: 'Macros, grams', m: 'food', bars: [['protein', 'Protein', 's1'], ['carbs', 'Carbs', 's2'], ['fat', 'Fat', 's3']], fmt: num },
    { title: 'Steps', m: 'steps', bars: [['value', '', 's1']], goal: T.steps, fmt: num, goalText: `target ${num(T.steps)}` },
    { title: 'Weight, lb', m: 'weight', lines: [['weight', '', 's1']], pad: 1, fmt: (v) => num(v) },
  ]; };
  const step = (hi) => { const p = 10 ** Math.floor(Math.log10(hi / 2)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => hi / k <= 2.6) || 10 * p; };

  function chart() {
    const box = $('chart'), W = box.clientWidth || 720, tight = W < 560, HEAD = tight ? 54 : 34, rows = rowsOf(), h = rows.length * (HEAD + PLOT + GAP) + 24;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${h}`); svg.setAttribute('height', h); svg.setAttribute('aria-hidden', 'true');
    fill(box, svg);                                   // in the page first, so text can be measured
    const wide = (t, guess) => (t.getComputedTextLength ? t.getComputedTextLength() : guess);
    const band = (W - LEFT - RIGHT) / Math.max(1, shown.length), cx = (i) => LEFT + band * (i + 0.5), bw = Math.max(3, Math.min(24, band * 0.66));
    X = { band, W };
    const mark = (cls, op) => s(svg, 'rect', { class: cls, y: 0, height: h - 20, width: band, fill: css('field'), opacity: op, visibility: 'hidden' });
    X.sel = mark('sel', 1); X.hov = mark('hov', 0.7);

    rows.forEach((r, ri) => {
      const top = ri * (HEAD + PLOT + GAP) + HEAD, base = top + PLOT;
      let hi, lo = 0;
      if (r.bars) hi = Math.max(r.goal || 0, ...shown.map((d) => r.bars.reduce((t, [k]) => t + (val(d, r.m, k) || 0), 0))) * 1.06 || 1;
      else { const v = r.lines.flatMap(([m]) => series(m)); hi = r.max ?? Math.ceil(Math.max(...v, 1) + r.pad); lo = r.min ?? Math.floor(Math.min(...v, hi) - r.pad); if (r.min) lo = Math.min(lo, ...v.map((x) => Math.floor(x / 10) * 10)); }
      const y = (v) => base - ((v - lo) / (hi - lo)) * PLOT;

      const titleY = tight ? top - 34 : top - 14, title = s(svg, 'text', { class: 't', x: LEFT, y: titleY }, r.title);
      const named = (r.bars || r.lines).filter((x) => x[1]);
      let lx = tight ? LEFT : LEFT + wide(title, r.title.length * 8) + 16;
      for (const [, name, c] of named) { r.bars ? s(svg, 'rect', { x: lx, y: top - 23, width: 10, height: 10, rx: 2, fill: css(c) }) : s(svg, 'line', { x1: lx, x2: lx + 12, y1: top - 18, y2: top - 18, stroke: css(c), 'stroke-width': 2 }); const t = s(svg, 'text', { x: lx + 16, y: top - 14 }, name); lx += 16 + wide(t, name.length * 7.5) + 14; }

      const st = lo ? (hi - lo > 12 ? 25 : Math.max(1, Math.round((hi - lo) / 3))) : step(hi);
      for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) {
        s(svg, 'line', { x1: LEFT, x2: W - RIGHT, y1: y(v), y2: y(v), stroke: css(v === lo ? 'axis' : 'line') });
        s(svg, 'text', { x: LEFT - 7, y: y(v) + 4, 'text-anchor': 'end' }, hi >= 10000 && v ? v / 1000 + 'K' : r.fmt(v));
      }
      if (r.bars) shown.forEach((d, i) => {
        const cell = R.days[d]?.[r.m]; if (!cell) return;
        let acc = 0; const parts = r.bars.filter(([k]) => cell[k] > 0);
        parts.forEach(([k, , c], pi) => {
          const y0 = y(acc) - (pi ? 2 : 0), y1 = y(acc + cell[k]), x = cx(i) - bw / 2, R4 = pi === parts.length - 1 ? Math.min(4, bw / 2, Math.max(0, y0 - y1)) : 0; acc += cell[k];
          if (y0 > y1) s(svg, 'path', { fill: css(c), d: `M${x} ${y0}V${y1 + R4}q0 ${-R4} ${R4} ${-R4}h${bw - 2 * R4}q${R4} 0 ${R4} ${R4}V${y0}z` });
        });
        if (cell.fallbackFrom) s(svg, 'path', { d: `M${cx(i)} ${y(acc) - 12}l5 5l-5 5l-5 -5z`, fill: css('mark') });
      });
      else for (const [m, , c] of r.lines) {
        const pts = shown.map((d, i) => [cx(i), val(d, m)]).filter((p) => p[1] !== undefined);
        if (!pts.length) continue;
        s(svg, 'path', { fill: 'none', stroke: css(c), 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', d: pts.map(([x, v], i) => (i ? 'L' : 'M') + x + ' ' + y(v)).join('') });
        const [ex, ev] = pts.at(-1); s(svg, 'circle', { cx: ex, cy: y(ev), r: 4, fill: css(c), stroke: css('bg'), 'stroke-width': 2 });
      }
      if (r.goal) { s(svg, 'line', { x1: LEFT, x2: W - RIGHT, y1: y(r.goal), y2: y(r.goal), stroke: css('soft'), 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }); s(svg, 'text', { x: W - RIGHT, y: titleY, 'text-anchor': 'end' }, r.goalText); }
    });
    const every = Math.ceil(56 / band);
    shown.forEach((d, i) => { if ((shown.length - 1 - i) % every === 0) s(svg, 'text', { x: Math.min(cx(i), W - 32), y: h - 4, 'text-anchor': 'middle' }, date(d)); });
    const keep = el('div', { id: 'tip', hidden: true });
    const anyFall = shown.some((d) => ['sleep', 'food', 'steps'].some((m) => val(d, m, 'fallbackFrom')));
    const note = anyFall ? el('p', { className: 'small', style: 'margin:8px 0 0' }, el('span', { className: 'fall', textContent: '◆ ' }), 'Your first-choice app had nothing that day, so the next one stepped in.') : null;
    fill(box, svg, keep, note);
    place(X.sel, shown.indexOf(state.day));
  }
  const place = (rect, i) => { if (i < 0) rect.setAttribute('visibility', 'hidden'); else { rect.setAttribute('x', LEFT + X.band * i); rect.setAttribute('visibility', 'visible'); } };
  const indexAt = (e) => { const r = $('chart').getBoundingClientRect(); return Math.max(0, Math.min(shown.length - 1, Math.floor((e.clientX - r.left - LEFT) / X.band))); };

  function tip(i) {
    const t = $('tip'), d = shown[i]; if (!d) return;
    place(X.hov, i);
    const line = (name, v) => (v === undefined ? null : el('div', {}, el('span', { className: 'soft', textContent: name }), el('b', { textContent: v })));
    const g = (m, k, f) => { const v = val(d, m, k); return v === undefined ? undefined : f(v); };
    fill(t, el('div', { className: 'd', textContent: date(d, { weekday: 'short', month: 'short', day: 'numeric' }) }),
      line('Sleep', g('sleep', 'value', hm)), line('Sleep score', g('sleepScore', 'value', num)), line('Readiness', g('readiness', 'value', num)), line('Calories', g('food', 'value', num)),
      line('Protein', g('food', 'protein', (v) => num(v) + ' g')), line('Carbs', g('food', 'carbs', (v) => num(v) + ' g')), line('Fat', g('food', 'fat', (v) => num(v) + ' g')),
      line('Steps', g('steps', 'value', num)), line('Workouts', g('workout', 'value', (v) => num(v) + ' min')), line('Weight', g('weight', 'value', (v) => num(v, 1) + ' lb')));
    t.hidden = false;
    const x = LEFT + X.band * (i + 0.5); t.style.left = (x + 236 < X.W ? x + 14 : Math.max(0, x - 232)) + 'px'; t.style.top = '30px';
  }
  const pick = (d) => { state.day = d; place(X.sel, shown.indexOf(d)); day(); };
  $('chart').addEventListener('pointermove', (e) => tip(indexAt(e)));
  $('chart').addEventListener('pointerleave', () => { $('tip').hidden = true; place(X.hov, -1); });
  $('chart').addEventListener('click', (e) => { if (shown.length) pick(shown[indexAt(e)]); });
  $('chart').addEventListener('keydown', (e) => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!k) return; e.preventDefault(); const i = Math.max(0, Math.min(shown.length - 1, shown.indexOf(state.day) + k)); pick(shown[i]); tip(i); });
  $('chart').addEventListener('blur', () => { $('tip').hidden = true; place(X.hov, -1); });

  /* ---- one day ---- */
  function day() {
    const d = state.day, D = R.days[d] || {};
    $('daytitle').textContent = d ? date(d, { weekday: 'long', month: 'long', day: 'numeric' }) : 'No days yet';
    const rows = ['sleep', 'sleepScore', 'readiness', 'hrv', 'restingHr', 'steps', 'activeCal', 'workout', 'weight'].filter((m) => D[m]).map((m) => {
      const c = D[m], others = H.othersSaid(R, d, m).map((o) => `${app(o.app)} said ${show(m, o.value)}`), notes = [];
      if (m === 'workout') notes.push(c.entries.map((e) => `${e.meta.name}, ${num(e.value)} min`).join('; '));
      if (others.length) notes.push(others.join(', ') + '. Not added.');
      return el('div', { className: 'row' }, el('span', {}, H.METRICS[m].label, el('span', { className: 'tag', textContent: 'from ' + c.apps.map(app).join(' and ') })), el('span', { className: 'v', textContent: show(m, c.value) }),
        c.fallbackFrom && el('span', { className: 'n fall', textContent: `◆ ${app(c.fallbackFrom)} had nothing this day, so ${app(c.app)} stepped in.` }), notes.length ? el('span', { className: 'n', textContent: notes.join(' ') }) : null);
    });
    fill($('dayrows'), ...rows, !rows.length && el('p', { className: 'soft', textContent: 'No sleep or activity for this day.' }));
    const f = D.food, T = state.targets;
    if (!f) return fill($('dayfood'), el('h3', { textContent: 'Food' }), el('p', { className: 'soft', textContent: 'Nothing logged this day.' }));
    const meter = (name, v, t, c, u) => { const b = el('b'); b.style.cssText = `width:${Math.min(100, (v / t) * 100)}%;background:${css(c)}`; return el('div', { className: 'meter' }, el('div', {}, el('span', { textContent: name }), el('span', {}, el('strong', { textContent: num(v) }), ` of ${num(t)}${u}`)), el('i', {}, b)); };
    fill($('dayfood'), el('h3', {}, 'Food', el('span', { className: 'tag', textContent: 'from ' + app(f.app) })),
      meter('Calories', f.value, T.kcal, 's1', ''), meter('Protein', f.protein, T.protein, 's1', ' g'), meter('Carbs', f.carbs, T.carbs, 's2', ' g'), meter('Fat', f.fat, T.fat, 's3', ' g'),
      ...f.entries.map((e) => el('div', { className: 'row' }, el('span', { textContent: e.meta.name || 'Meal' }), el('span', { className: 'v', textContent: num(e.value) + ' kcal' }))));
  }

  /* ---- which app wins ---- */
  function apps() {
    const here = new Set(R.entries.map((e) => e.app)), order = state.settings.order, listed = order.filter((a) => here.has(a));
    const move = (a, by) => { const i = listed.indexOf(a), b = listed[i + by], o = [...order], x = o.indexOf(a), y = o.indexOf(b); [o[x], o[y]] = [o[y], o[x]]; state.settings.order = o; save(); update(); (document.getElementById(`mv${by}${a}`)?.disabled ? document.getElementById(`mv${-by}${a}`) : document.getElementById(`mv${by}${a}`))?.focus(); };
    const btn = (a, by, off) => { const b = el('button', { id: `mv${by}${a}`, textContent: by < 0 ? '↑' : '↓', ariaLabel: `Move ${app(a)} ${by < 0 ? 'up' : 'down'}`, disabled: off }); b.onclick = () => move(a, by); return b; };
    fill($('order'), ...listed.map((a, i) => el('li', {}, el('span', { textContent: `${i + 1}. ${app(a)}` }), btn(a, -1, i === 0), btn(a, 1, i === listed.length - 1))));
    fill($('per'), ...Object.keys(H.METRICS).map((m) => {
      const can = order.filter((a) => R.entries.some((e) => e.metric === m && e.app === a)); if (!can.length) return null;
      const own = state.settings.perMetric[m]?.[0], name = el('td', { textContent: H.METRICS[m].label });
      const by = {}; for (const d of shown) for (const a of R.days[d]?.[m]?.apps || []) by[a] = (by[a] || 0) + 1;
      const count = el('td', { className: 'soft', textContent: Object.entries(by).sort((a, b) => b[1] - a[1]).map(([a, n]) => `${app(a)} ${n}`).join(', ') });
      let ctl;
      if (can.length < 2) ctl = el('td', { className: 'soft', textContent: `Only ${app(can[0])} has it` });
      else {
        const sel = el('select', { id: 'use-' + m, ariaLabel: 'Use first for ' + H.METRICS[m].label }, el('option', { value: '', textContent: `Default (${app(can[0])})` }), ...can.map((a) => el('option', { value: a, textContent: app(a) })));
        sel.value = own && can.includes(own) ? own : '';
        sel.onchange = () => { if (sel.value) state.settings.perMetric[m] = [sel.value]; else delete state.settings.perMetric[m]; save(); update(); $('use-' + m)?.focus(); };
        ctl = el('td', {}, sel);
      }
      return label(el('tr', {}, name, ctl, count), ['Metric', 'Use first', 'Days']);
    }));
  }
  const label = (tr, names) => { [...tr.cells].forEach((c, i) => c.setAttribute('data-l', names[i] || '')); return tr; };
  $('reset').onclick = () => { state.settings = copy(H.DEFAULT_SETTINGS); save(); update(); };

  /* ---- duplicates ---- */
  const WHY = { route: 'Came in two ways', overlap: 'Same session', 'overlap-same': 'Same session', priority: 'Other app ranks higher', resync: 'Synced again', earlier: 'Earlier reading', device: 'Two devices', you: 'Your call' };
  const because = ({ entry: e, reason, winner: w }) => ({
    route: `The same ${app(e.app)} reading, also passed along through Apple Health.`,
    overlap: `Its time overlaps the one from ${w && app(w.app)}, so it is the same ${e.metric === 'sleep' ? 'night' : 'session'}.`,
    'overlap-same': `Another recording of the same ${e.metric === 'sleep' ? 'night' : 'session'} was used.`,
    device: 'Another device counted more that hour, so only that one is used.',
    priority: `${w && app(w.app)} ranks above ${app(e.app)} for this.`,
    resync: 'A newer export replaced it.', earlier: 'A later reading that day was used.', you: 'You marked it as a duplicate.',
  }[reason]);
  const nameOf = (e) => (['food', 'workout'].includes(e.metric) && e.meta.name ? e.meta.name : H.METRICS[e.metric].label) + ', ' + show(e.metric, e.value);

  function dupes() {
    const inView = new Set(shown), list = R.setAside.filter((x) => inView.has(x.entry.day)), flags = R.flags.filter((f) => inView.has(f.day)).sort((a, b) => (a.day < b.day ? 1 : -1));
    $('dupetitle').textContent = `${num(list.length)} duplicate entries filtered out`;
    const act = (text, fn) => { const b = el('button', { textContent: text }); b.onclick = fn; return b; };
    const calls = Object.keys(state.manual).length;
    fill($('twins'), (flags.length || calls) && el('div', { className: 'twin' }, el('h3', { textContent: flags.length ? `${flags.length} look alike but were both counted` : 'You have made changes' }),
      flags.length ? el('p', { className: 'small', textContent: 'One app logged the same thing twice in one export. That is usually real, like a second shake, so both count unless you say otherwise.' }) : null,
      ...flags.slice(0, 3).map((f) => el('div', { className: 'row' }, el('span', { textContent: `${date(f.day)}: ${nameOf(f.entries[0])}, ${f.entries.length} times` }), act('Count once', () => { for (const e of f.entries.slice(1)) state.manual[e.id] = 'drop'; update(); }))),
      flags.length > 3 ? el('p', { className: 'small soft', style: 'margin:8px 0 0', textContent: `And ${flags.length - 3} more like these on earlier days.` }) : null,
      calls ? act(`Undo my ${calls} ${calls === 1 ? 'change' : 'changes'}`, () => { state.manual = {}; update(); }) : null));
    const kinds = {}; for (const x of list) { const k = WHY[x.reason]; kinds[k] = (kinds[k] || 0) + 1; }
    if (state.why !== 'all' && !kinds[state.why]) state.why = 'all';
    fill($('why'), ...[['all', list.length], ...Object.entries(kinds)].map(([k, n]) => { const b = el('button', { textContent: `${k === 'all' ? 'All' : k} ${n}`, ariaPressed: String(state.why === k) }); b.onclick = () => { state.why = k; state.shown = 12; dupes(); }; return b; }));
    const rows = list.filter((x) => state.why === 'all' || WHY[x.reason] === state.why);
    fill($('log'), ...rows.slice(0, state.shown).map((x) => label(el('tr', {}, el('td', { textContent: date(x.entry.day) }), el('td', { textContent: nameOf(x.entry) }),
      el('td', { textContent: app(x.entry.app) + (x.entry.via === 'apple-health' && x.entry.app !== 'apple' ? ', through Apple Health' : '') }), el('td', { textContent: because(x) }),
      el('td', { textContent: x.winner ? `${nameOf(x.winner)} (${app(x.winner.app)})` : '' }),
      el('td', {}, x.reason === 'overlap' && x.entry.metric === 'workout' ? act('Count both', () => { state.manual[x.entry.id] = 'keep'; update(); }) : null)), ['Day', 'Entry', 'From', 'Why', 'Counted', ''])));
    $('more').hidden = rows.length <= state.shown;
  }
  $('more').onclick = () => { state.shown += 25; dupes(); };

  /* ---- the same numbers as a table ---- */
  function table() {
    const cols = [['Sleep', 'sleep', 'value', hm], ['Sleep score', 'sleepScore', 'value', num], ['Readiness', 'readiness', 'value', num], ['HRV', 'hrv', 'value', num], ['Calories', 'food', 'value', num], ['Protein', 'food', 'protein', num], ['Carbs', 'food', 'carbs', num], ['Fat', 'food', 'fat', num], ['Steps', 'steps', 'value', num], ['Active cal', 'activeCal', 'value', num], ['Workout min', 'workout', 'value', num], ['Weight', 'weight', 'value', (v) => num(v, 1)]];
    fill($('table'), el('thead', {}, el('tr', {}, el('th', { className: 'name', textContent: 'Day' }), ...cols.map((c) => el('th', { className: 'r', textContent: c[0] })))),
      el('tbody', {}, ...[...shown].reverse().map((d) => el('tr', {}, el('td', { className: 'name', textContent: date(d) }), ...cols.map(([, m, k, f]) => { const v = val(d, m, k); return el('td', { className: 'r', textContent: v === undefined ? '' : f(v) + (val(d, m, 'fallbackFrom') ? ' ◆' : '') }); })))));
  }

  const TNAMES = { kcal: 'Calories', protein: 'Protein, g', carbs: 'Carbs, g', fat: 'Fat, g', sleep: 'Sleep, hours', steps: 'Steps' };
  fill($('targets'), ...Object.entries(TNAMES).map(([k, name]) => { const i = el('input', { type: 'number', id: 't-' + k, min: '1', step: 'any', value: state.targets[k] }); i.onchange = () => { if (+i.value > 0) { state.targets[k] = +i.value; save(); update(); } else i.value = state.targets[k]; }; return el('label', {}, name, i); }));
  $('range').addEventListener('click', (e) => { const n = +e.target.dataset?.n; if (n) { state.n = n; state.shown = 12; save(); update(); } });

  /* ---- own files, read here and nowhere else ---- */
  $('files').onchange = async (e) => {
    const got = [], bad = [], say = (t) => { $('filemsg').textContent = t; };
    for (const f of e.target.files) {
      say(`Reading ${f.name}`);
      try {
        if (await H.isAppleExport(f)) {
          let last = -1;
          const payload = await H.readAppleExport(f, (p) => { const n = Math.floor(p * 100); if (n > last) say(`Reading ${f.name}, ${(last = n)}%`); });
          payload.data.metrics.length || payload.data.workouts.length ? got.push({ name: f.name, payload, syncedAt: f.lastModified }) : bad.push(f.name);
          continue;
        }
        const text = await f.text(), payload = /^\s*[{[]/.test(text) ? JSON.parse(text) : text; H.importFile(payload, f.name, { id: 'x', syncedAt: 0 }).entries.length ? got.push({ name: f.name, payload, syncedAt: f.lastModified }) : bad.push(f.name); } catch { bad.push(f.name); }
    }
    if (got.length) { entries = H.loadFiles(got); state.manual = {}; state.day = null; state.mine = true; update(); $('back').hidden = false; $('label').textContent = 'Your files, open in this page only'; }
    $('filemsg').textContent = [got.length && `Read ${got.length} ${got.length === 1 ? 'file' : 'files'}, ${num(entries.length)} entries.`, bad.length && `Could not use ${bad.join(', ')}.`].filter(Boolean).join(' ');
  };
  $('back').onclick = () => { entries = H.loadFiles(H.sampleFiles()); state.manual = {}; state.day = null; $('files').value = ''; $('back').hidden = true; $('filemsg').textContent = ''; $('label').textContent = "Made-up data, nobody's real numbers"; update(); };

  update();
  const ro = new ResizeObserver(() => { if (X && Math.abs($('chart').clientWidth - X.W) > 1) chart(); });
  ro.observe($('chart'));
}
