/* Turns raw entries into one clean day at a time, and says why each entry did or didn't count.
   Raw entries are never changed or deleted. Change a setting, call resolve again, get new numbers.

   Order of the rules, for each metric:
   1. Same export twice   The newest export of a day replaces older ones from the same app and route.
                          A record that repeats inside one export with the same id counts once.
   2. Same app, two ways  Oura straight from Oura AND through Apple Health is one measurement.
                          The app's own route wins.
   3. Different apps      Whole-day figures: the highest app in your order that has data that day.
                          If your first choice has nothing, the next one is used and the day says so.
                          Workouts and sleep: only ones that overlap in time compete.
   4. Same app, two devices  A Watch and a phone both feed Apple Health and both count your steps. For each
                          clock hour the device with the higher count is used, never both.
   5. Lookalikes          Two matching items in ONE export are both kept, because people do eat the
                          same thing twice. They are flagged, and one press sets the second aside. */
(function (root) {
  const H = root.HealthHub;
  const DIRECT = (e) => (e.via === 'apple-health' ? 1 : 0);
  const OVERLAP = 0.5;

  H.orderFor = (metric, settings) => {
    const own = (settings.perMetric && settings.perMetric[metric]) || [];
    return [...new Set([...own, ...settings.order, ...Object.keys(H.APPS)])];
  };

  /* A stable name for each entry, so a choice about one survives a recompute. */
  H.identify = (entries) => {
    const n = {};
    return entries.map((e) => {
      const k = [e.batch, e.metric, e.app, e.via, e.nativeId ?? '', e.day, e.start ?? '', Math.round(e.value * 1000), e.meta.name || ''].join('~');
      n[k] = (n[k] || 0) + 1;
      return { ...e, id: `${k}~${n[k]}` };
    });
  };

  const groupBy = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); (m.get(k) || m.set(k, []).get(k)).push(x); } return m; };
  const overlap = (a, b) => {
    if (a.start === null || b.start === null) return 1;      // no times given: same day is all we know
    const shared = Math.min(a.end, b.end) - Math.max(a.start, b.start);
    const shorter = Math.min(a.end - a.start, b.end - b.start);
    return shared <= 0 || shorter <= 0 ? 0 : shared / shorter;
  };
  const sameEvent = (metric, a, b) => (metric === 'sleep' ? overlap(a, b) > 0 : overlap(a, b) >= OVERLAP);

  H.resolve = (raw, settings, manual = {}) => {
    const entries = raw.length && raw[0].id ? raw : H.identify(raw);
    const days = {}, setAside = [], flags = [];
    const drop = (e, reason, winner) => setAside.push({ entry: e, reason, winner: winner || null });

    for (const [metric, all] of groupBy(entries, (e) => e.metric)) {
      const M = H.METRICS[metric];
      if (!M) continue;
      const order = H.orderFor(metric, settings);
      const rank = (e) => order.indexOf(e.app);
      const providers = order.filter((a) => all.some((e) => e.app === a));

      for (const [day, dayAll] of groupBy(all, (e) => e.day)) {
        let live = [];

        // 1. the same export, or the same record, arriving again
        for (const group of groupBy(dayAll, (e) => e.app + '|' + e.via).values()) {
          const newest = group.reduce((a, e) => (e.syncedAt > a.syncedAt ? e : a)).batch;
          const kept = group.filter((e) => e.batch === newest), ids = new Map();
          for (const e of group) {
            if (e.batch !== newest) drop(e, 'resync', kept.find((k) => k.start === e.start && (k.meta.name || '') === (e.meta.name || '')) || kept[0]);
            else if (e.nativeId && ids.has(e.nativeId)) drop(e, 'resync', ids.get(e.nativeId));
            else { if (e.nativeId) ids.set(e.nativeId, e); live.push(e); }
          }
        }

        // the person's own call on one entry
        live = live.filter((e) => (manual[e.id] === 'drop' ? (drop(e, 'you', live.find((x) => x !== e && x.app === e.app && x.value === e.value)), false) : true));

        // 2. one app arriving by two routes
        for (const group of groupBy(live, (e) => e.app).values()) {
          const own = group.filter((e) => !DIRECT(e));
          if (!own.length) continue;
          for (const e of group) {
            if (!DIRECT(e)) continue;
            const w = M.kind === 'interval' ? own.find((o) => sameEvent(metric, o, e)) : own[0];
            if (w) { drop(e, 'route', w); live = live.filter((x) => x !== e); }
          }
        }

        // 3. different apps measuring the same thing
        let counted;
        if (M.kind === 'interval') {
          counted = [];
          const sorted = [...live].sort((a, b) => rank(a) - rank(b) || DIRECT(a) - DIRECT(b) || (a.meta.unstaged ? 1 : 0) - (b.meta.unstaged ? 1 : 0) || b.value - a.value || a.start - b.start);
          for (const e of sorted) {
            const w = manual[e.id] === 'keep' ? null : counted.find((c) => sameEvent(metric, c, e));
            if (w) drop(e, w.app === e.app ? 'overlap-same' : 'overlap', w); else counted.push(e);
          }
          counted.sort((a, b) => a.start - b.start);
        } else {
          const app = order.find((a) => live.some((e) => e.app === a));
          counted = live.filter((e) => e.app === app);
          if (M.kind === 'last' || M.kind === 'day') {
            const latest = counted.reduce((a, e) => (a && (a.start ?? 0) >= (e.start ?? 0) ? a : e), null);
            for (const e of counted) if (e !== latest) drop(e, 'earlier', latest);
            counted = latest ? [latest] : [];
          }
          for (const e of live) if (e.app !== app) drop(e, 'priority', counted[0]);
          if (M.kind === 'sum' && new Set(counted.map((e) => e.meta.writer || '')).size > 1) {
            const kept = [];
            for (const hour of groupBy(counted, (e) => Math.floor((e.start ?? 0) / 3600000)).values()) {
              const byDevice = [...groupBy(hour, (e) => e.meta.writer || '').values()].sort((a, b) => b.reduce((t, e) => t + e.value, 0) - a.reduce((t, e) => t + e.value, 0));
              kept.push(...byDevice[0]);
              for (const e of byDevice.slice(1).flat()) drop(e, 'device', byDevice[0][0]);
            }
            counted = kept;
          }
        }
        if (!counted.length) continue;

        // 5. twins inside one export: count both, but ask
        if (M.kind === 'food' || metric === 'workout') {
          for (const twins of groupBy(counted, (e) => [e.start ?? '', e.end ?? '', e.value, e.meta.name, e.meta.protein].join('|')).values()) {
            if (twins.length > 1) flags.push({ metric, day, entries: twins });
          }
        }

        const lead = counted.reduce((a, e) => (e.value > a.value ? e : a));
        const total = (k) => counted.reduce((t, e) => t + (k ? e.meta[k] || 0 : e.value), 0);
        const cell = { value: total(), app: lead.app, apps: [...new Set(counted.map((e) => e.app))], entries: counted, fallbackFrom: null };
        if (metric !== 'workout' && providers[0] !== lead.app && !counted.some((e) => e.app === providers[0])) cell.fallbackFrom = providers[0];
        if (metric === 'sleep') for (const k of ['deep', 'rem', 'light', 'unstaged', 'awake']) cell[k] = total(k);
        if (metric === 'food') for (const k of ['protein', 'carbs', 'fat']) cell[k] = total(k);
        (days[day] ||= {})[metric] = cell;
      }
    }
    setAside.sort((a, b) => (a.entry.day < b.entry.day ? 1 : a.entry.day > b.entry.day ? -1 : 0));
    return { days, setAside, flags, entries };
  };

  /* What each app said for one day and metric before any choosing, for the "others said" note. */
  H.othersSaid = (result, day, metric) => {
    const by = {};
    for (const s of result.setAside) {
      const e = s.entry;
      if (e.metric === metric && e.day === day && (s.reason === 'priority' || s.reason === 'overlap')) by[e.app] = (by[e.app] || 0) + e.value;
    }
    if (H.METRICS[metric].kind === 'last') for (const s of result.setAside) if (s.entry.metric === metric && s.entry.day === day && s.reason === 'priority') by[s.entry.app] = s.entry.value;
    return Object.entries(by).map(([app, value]) => ({ app, value }));
  };

  if (typeof module !== 'undefined') module.exports = H;
})(globalThis);
