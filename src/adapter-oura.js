/* Oura's own API, version 2. Reads the JSON its endpoints return, saved together as
   { sleep:{data}, daily_sleep:{data}, daily_readiness:{data}, daily_activity:{data}, workout:{data} }.
   Durations arrive in seconds. */
(function (root) {
  const H = root.HealthHub;
  const via = 'oura-api';
  const ms = (s) => (s ? Date.parse(s) : null);
  const has = (v) => v !== null && v !== undefined;

  H.registerAdapter('oura', {
    detect: (p) => !!p && typeof p === 'object' && ['daily_sleep', 'daily_readiness', 'daily_activity'].some((k) => p[k] && Array.isArray(p[k].data)),
    parse(p, batch) {
      const out = [];
      const add = (e) => out.push(H.entry(batch, { app: 'oura', via, ...e }));
      const rows = (k) => (p[k] && p[k].data) || [];

      for (const s of rows('sleep')) {
        if (s.type === 'deleted' || s.type === 'rest' || !has(s.total_sleep_duration)) continue;
        add({
          metric: 'sleep', day: s.day, nativeId: s.id, start: ms(s.bedtime_start), end: ms(s.bedtime_end),
          value: s.total_sleep_duration / 3600,
          meta: { deep: (s.deep_sleep_duration || 0) / 3600, rem: (s.rem_sleep_duration || 0) / 3600,
                  light: (s.light_sleep_duration || 0) / 3600, awake: (s.awake_time || 0) / 3600 },
        });
        if (s.type === 'long_sleep') {
          if (has(s.average_hrv)) add({ metric: 'hrv', day: s.day, nativeId: s.id + ':hrv', value: s.average_hrv });
          if (has(s.lowest_heart_rate)) add({ metric: 'restingHr', day: s.day, nativeId: s.id + ':rhr', value: s.lowest_heart_rate });
        }
      }
      for (const d of rows('daily_sleep')) if (has(d.score)) add({ metric: 'sleepScore', day: d.day, nativeId: d.id, value: d.score });
      for (const d of rows('daily_readiness')) if (has(d.score)) add({ metric: 'readiness', day: d.day, nativeId: d.id, value: d.score });
      for (const d of rows('daily_activity')) {
        if (d.steps > 0) add({ metric: 'steps', day: d.day, nativeId: d.id + ':steps', value: d.steps });
        if (d.active_calories > 0) add({ metric: 'activeCal', day: d.day, nativeId: d.id + ':cal', value: d.active_calories });
      }
      for (const w of rows('workout')) {
        const start = ms(w.start_datetime), end = ms(w.end_datetime);
        add({ metric: 'workout', day: w.day, nativeId: w.id, start, end, value: (end - start) / 60000,
              meta: { name: String(w.activity || 'Workout').replace(/_/g, ' '), kcal: w.calories ?? null } });
      }
      return out;
    },
  });
  if (typeof module !== 'undefined') module.exports = H;
})(globalThis);
