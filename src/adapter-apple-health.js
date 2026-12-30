/* Apple Health, as the iPhone app Health Auto Export writes it (JSON).
   Best with "Summarize data" OFF, so each reading keeps the name of the app that wrote it.
   Summarized files work too, but a total Apple already merged can't be split by app again. */
(function (root) {
  const H = root.HealthHub;
  const via = 'apple-health';
  const HOUR = 3600000, GAP = 1.5 * HOUR;

  // "2026-12-05 07:10:00 -0500" -> { day, t }. The day is the person's own, read before any conversion.
  const when = (s) => {
    const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d)?)\s*([+-]\d\d):?(\d\d)$/.exec(String(s || '').trim());
    if (m) return { day: m[1], t: Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`) };
    const d = /^(\d{4}-\d\d-\d\d)/.exec(String(s || ''));
    return d ? { day: d[1], t: Number.isNaN(Date.parse(s)) ? null : Date.parse(s) } : { day: null, t: null };
  };
  const kcal = (q, unit) => (/kj/i.test(unit || '') ? q / 4.184 : q);
  const lb = (q, unit) => (/kg/i.test(unit || '') ? q * 2.2046226 : q);
  const FOOD = { dietary_energy: 'kcal', dietary_energy_consumed: 'kcal', protein: 'protein', carbohydrates: 'carbs', total_fat: 'fat' };

  function sleepSegments(rows, add) {
    const byWriter = {};                                     // a Watch and a phone each keep their own night
    for (const r of rows) (byWriter[r.source || ''] ||= []).push({ a: when(r.startDate || r.start), b: when(r.endDate || r.end), v: String(r.value || '') });
    for (const [writer, segs] of Object.entries(byWriter)) {
      const app = H.appFromName(writer);
      segs.sort((x, y) => x.a.t - y.a.t);
      let cur = null;
      const flush = () => {
        if (!cur) return;
        const { deep, rem, light, unstaged, awake } = cur;
        const value = deep + rem + light + unstaged;
        if (value > 0) add({ metric: 'sleep', app, day: cur.day, start: cur.start, end: cur.end, value, meta: { deep, rem, light, unstaged, awake, writer } });
        cur = null;
      };
      for (const s of segs) {
        if (/in ?bed/i.test(s.v)) continue;                 // lying in bed isn't sleep
        if (!cur || s.a.t - cur.end > GAP) { flush(); cur = { start: s.a.t, end: s.b.t, day: s.b.day, deep: 0, rem: 0, light: 0, unstaged: 0, awake: 0 }; }
        const from = Math.max(s.a.t, cur.reach || 0);        // the same minutes written twice count once
        const h = Math.max(0, s.b.t - from) / HOUR;
        cur.reach = Math.max(cur.reach || 0, s.b.t);
        cur.end = Math.max(cur.end, s.b.t); cur.day = s.b.day;
        const k = /deep/i.test(s.v) ? 'deep' : /rem/i.test(s.v) ? 'rem' : /awake/i.test(s.v) ? 'awake' : /core|light/i.test(s.v) ? 'light' : 'unstaged';   // a phone knows you slept, not how deeply
        cur[k] += h;
      }
      flush();
    }
  }

  H.registerAdapter('apple-health', {
    detect: (p) => !!p && !!p.data && (Array.isArray(p.data.metrics) || Array.isArray(p.data.workouts)),
    parse(p, batch) {
      const out = [];
      const add = (e) => out.push(H.entry(batch, { via, ...e }));
      const foods = new Map();

      for (const m of p.data.metrics || []) {
        const rows = m.data || [];
        if (m.name === 'sleep_analysis') {
          sleepSegments(rows.filter((r) => r.value !== undefined && (r.startDate || r.start)), add);
          for (const r of rows) {
            if (r.value !== undefined || (r.totalSleep === undefined && r.asleep === undefined)) continue;
            const light = r.core || 0, a = when(r.sleepStart), b = when(r.sleepEnd);
            add({ metric: 'sleep', app: H.appFromName(r.source), day: b.day || when(r.date).day, start: a.t, end: b.t,
                  value: r.totalSleep ?? (r.deep || 0) + (r.rem || 0) + light + (r.asleep || 0),
                  meta: { deep: r.deep || 0, rem: r.rem || 0, light, unstaged: r.asleep || 0, awake: r.awake || 0 } });
          }
        } else if (FOOD[m.name]) {
          // Calories and each macro arrive as separate lists. Rejoin them into meals; the nth calorie
          // reading at one moment goes with the nth protein reading, so two equal meals stay two.
          const seen = {};
          for (const r of rows) {
            const at = when(r.start || r.date), app = H.appFromName(r.source);
            const base = `${app}|${r.start || r.date}`, n = (seen[base] = (seen[base] || 0) + 1);
            const f = foods.get(`${base}|${n}`) || { app, day: at.day, start: at.t, kcal: 0, protein: 0, carbs: 0, fat: 0 };
            f[FOOD[m.name]] = FOOD[m.name] === 'kcal' ? kcal(r.qty, m.units) : r.qty;
            if (r.foodType) f.name = r.foodType;
            foods.set(`${base}|${n}`, f);
          }
        } else {
          const metric = { step_count: 'steps', active_energy: 'activeCal', weight_body_mass: 'weight', body_mass: 'weight' }[m.name];
          if (!metric) continue;
          for (const r of rows) {
            const a = when(r.start || r.date), b = when(r.end || r.date);
            const value = metric === 'activeCal' ? kcal(r.qty, m.units) : metric === 'weight' ? lb(r.qty, m.units) : r.qty;
            add({ metric, app: H.appFromName(r.source), day: a.day, start: a.t, end: b.t, value,
                  meta: { writer: r.source || '', merged: String(r.source || '').includes('|') } });
          }
        }
      }
      for (const f of foods.values()) {
        const { app, day, start, kcal: k, protein, carbs, fat, name } = f;
        add({ metric: 'food', app, day, start, end: start, value: k, meta: { protein, carbs, fat, name: name || 'Meal' } });
      }
      for (const w of p.data.workouts || []) {
        const a = when(w.start), b = when(w.end), e = w.activeEnergyBurned || w.activeEnergy;
        add({ metric: 'workout', app: H.appFromName(w.source), day: a.day, nativeId: w.id || null, start: a.t, end: b.t,
              value: (b.t - a.t) / 60000, meta: { name: w.name || 'Workout', kcal: e && !Array.isArray(e) ? Math.round(kcal(e.qty, e.units)) : null } });
      }
      return out;
    },
  });
  if (typeof module !== 'undefined') module.exports = H;
})(globalThis);
