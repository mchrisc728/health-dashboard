/* MyFitnessPal's own export (a Premium feature): the Nutrition file, and weight from the Progress file.
   The Exercise file is refused on purpose. It holds steps and calories that MyFitnessPal copied from
   a tracker, so reading it would count the ring or the phone a second time. */
(function (root) {
  const H = root.HealthHub;
  const via = 'mfp-export';

  const parseCsv = (text) => {
    const rows = [[]]; let cell = '', q = false;
    const t = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
      else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
      else if (c !== '\r') cell += c;
    }
    rows.at(-1).push(cell);
    return rows.filter((r) => r.some((x) => x.trim() !== ''));
  };
  const head = (text) => (typeof text === 'string' ? (parseCsv(text.split('\n')[0])[0] || []).map((s) => s.trim().toLowerCase()) : []);
  const num = (s) => { const n = parseFloat(String(s ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };

  H.registerAdapter('myfitnesspal', {
    detect: (p) => { const h = head(p); return h.includes('date') && ((h.includes('meal') && h.includes('calories')) || h.some((c) => c.startsWith('weight'))); },
    parse(text, batch) {
      const rows = parseCsv(text), h = rows[0].map((s) => s.trim().toLowerCase());
      const col = (name) => h.findIndex((c) => c === name || c.startsWith(name + ' ('));
      const out = [], add = (e) => out.push(H.entry(batch, { app: 'mfp', via, ...e }));
      const iD = col('date'), iM = col('meal'), iC = col('calories'), iP = col('protein'), iK = col('carbohydrates'), iF = col('fat'), iW = col('weight');
      const kg = iW >= 0 && /kg/.test(h[iW]);
      for (const r of rows.slice(1)) {
        const day = (/^\d{4}-\d\d-\d\d/.exec(r[iD]) || [])[0];
        if (!day) continue;
        if (iM >= 0) add({ metric: 'food', day, value: num(r[iC]), meta: { name: r[iM], protein: num(r[iP]), carbs: num(r[iK]), fat: num(r[iF]) } });
        else if (num(r[iW]) > 0) add({ metric: 'weight', day, value: num(r[iW]) * (kg ? 2.2046226 : 1) });
      }
      return out;
    },
  });
  if (typeof module !== 'undefined') module.exports = H;
})(globalThis);
