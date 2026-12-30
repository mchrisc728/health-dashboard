/* MADE-UP DATA. A month for nobody in particular, written in each app's own file format so it goes
   through the real adapters. The awkward cases a real month brings are put in on purpose. */
(function (root) {
  const H = root.HealthHub;
  H.TARGETS = { kcal: 2250, protein: 180, carbs: 240, fat: 75, sleep: 7.5, steps: 8000 };   // made up too

  H.sampleFiles = () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const between = (a, b) => a + (b - a) * rnd();
    const TZ = '-0500', pad = (n) => String(n).padStart(2, '0');
    const first = '2026-12-01', N = 30;
    const at = (day, h) => { const d = Math.floor(h / 24), m = Math.round((h - d * 24) * 60); return { day: H.addDays(day, d), hh: pad(Math.floor(m / 60)), mm: pad(m % 60) }; };
    const hae = (day, h) => { const t = at(day, h); return `${t.day} ${t.hh}:${t.mm}:00 ${TZ}`; };
    const iso = (day, h) => { const t = at(day, h); return `${t.day}T${t.hh}:${t.mm}:00-05:00`; };

    const oura = { sleep: { data: [] }, daily_sleep: { data: [] }, daily_readiness: { data: [] }, daily_activity: { data: [] }, workout: { data: [] } };
    const M = {}, metric = (name, units, row) => (M[name] ||= { name, units, data: [] }).data.push(row);
    const workouts = [];
    const csv = ['Date,Meal,Calories,Fat (g),Carbohydrates (g),Protein (g),Note'];
    const ringOff = new Set([9, 21]);                       // the ring was on its charger
    const food = (day, h, name, p, c, f) => {
      const kcal = Math.round(p * 4 + c * 4 + f * 9), row = { date: hae(day, h), start: hae(day, h), end: hae(day, h), source: 'MyFitnessPal', foodType: name };
      metric('dietary_energy', 'kcal', { qty: kcal, ...row }); metric('protein', 'g', { qty: p, ...row });
      metric('carbohydrates', 'g', { qty: c, ...row }); metric('total_fat', 'g', { qty: f, ...row });
      return `${day},${name},${kcal},${f},${c},${p},`;
    };

    let weight = 186.4;
    for (let i = 0; i < N; i++) {
      const day = H.addDays(first, i), dow = new Date(day + 'T12:00:00Z').getUTCDay();
      const weekend = dow === 0 || dow === 6, lift = [1, 2, 4, 5].includes(dow), run = dow === 6;

      // sleep: bedtime the evening before, in hours after that midnight (negative = before midnight)
      const asleep = between(6.1, 7.7) + (weekend ? 0.5 : 0) - (i === 14 || i === 15 ? 1.3 : 0);
      const awake = between(0.3, 0.8), bed = between(-1.4, -0.3) + (weekend ? 0.8 : 0), up = bed + asleep + awake;
      const deep = asleep * between(0.15, 0.22), rem = asleep * between(0.2, 0.26), light = asleep - deep - rem;
      const eve = H.addDays(day, -1), b = bed + 24, u = up + 24;
      if (!ringOff.has(i)) {
        const score = Math.round(Math.min(95, 38 + asleep * 6.4 + between(-4, 4)));
        const hrv = Math.round(between(38, 52) + (score - 80) / 3), id = 'made-up-' + i;
        oura.sleep.data.push({ id, day, type: 'long_sleep', bedtime_start: iso(eve, b), bedtime_end: iso(eve, u), total_sleep_duration: Math.round(asleep * 3600),
          deep_sleep_duration: Math.round(deep * 3600), rem_sleep_duration: Math.round(rem * 3600), light_sleep_duration: Math.round(light * 3600), awake_time: Math.round(awake * 3600), average_hrv: hrv, lowest_heart_rate: Math.round(between(49, 56)) });
        oura.daily_sleep.data.push({ id: id + 's', day, score });
        oura.daily_readiness.data.push({ id: id + 'r', day, score: Math.round(Math.min(96, score * 0.7 + hrv * 0.35 + between(4, 11))) });
        // the same night again, the way Oura writes it to Apple Health
        let t = b;
        for (const [v, h] of [['Core', light * 0.4], ['Deep', deep], ['Awake', awake], ['Core', light * 0.6], ['REM', rem]]) {
          metric('sleep_analysis', 'hr', { startDate: hae(eve, t), endDate: hae(eve, t + h), qty: h, value: v, source: 'Oura' }); t += h;
        }
      }
      // the iPhone's own rough guess at the night, longer and with no stages
      metric('sleep_analysis', 'hr', { startDate: hae(eve, b - 0.2), endDate: hae(eve, u + 0.1), qty: u - b + 0.3, value: 'Asleep', source: 'iPhone' });

      // movement: the ring and the phone both count
      const steps = Math.round(between(5200, 9800) + (run ? 4200 : 0) - (dow === 0 ? 1500 : 0)), cal = Math.round(steps * 0.045 + (lift ? 240 : 60) + between(0, 60));
      if (!ringOff.has(i)) {
        oura.daily_activity.data.push({ id: 'made-up-a' + i, day, steps, active_calories: cal });
        metric('step_count', 'count', { qty: steps, date: hae(day, 0), source: 'Oura' });
        metric('active_energy', 'kcal', { qty: cal, date: hae(day, 0), source: 'Oura' });
      }
      for (const [h, share] of [[8, 0.2], [12, 0.3], [15, 0.2], [19, 0.3]]) metric('step_count', 'count', { qty: Math.round(steps * share * between(0.68, 0.92)), date: hae(day, h), start: hae(day, h), end: hae(day, h + 1), source: 'iPhone' });
      if (ringOff.has(i)) metric('active_energy', 'kcal', { qty: Math.round(cal * 0.7), date: hae(day, 12), source: 'iPhone' });

      // workouts: started by hand on the phone, and spotted by the ring a few minutes late
      if (lift || run) {
        const s = lift ? 17.5 : 9.5, len = lift ? between(0.95, 1.25) : between(0.6, 0.9), name = lift ? 'Strength training' : 'Outdoor run';
        workouts.push({ id: 'made-up-w' + i, name, start: hae(day, s), end: hae(day, s + len), source: 'iPhone', activeEnergyBurned: { qty: Math.round(len * (lift ? 330 : 620)), units: 'kcal' } });
        if (!ringOff.has(i)) oura.workout.data.push({ id: 'made-up-ow' + i, day, activity: lift ? 'strength_training' : 'running', start_datetime: iso(day, s + 0.1), end_datetime: iso(day, s + len + 0.05), calories: Math.round(len * 300) });
      }
      if (i === 12) {   // two real walks, same length, back to back: both must count
        workouts.push({ id: 'made-up-walk1', name: 'Outdoor walk', start: hae(day, 12), end: hae(day, 12.5), source: 'iPhone' });
        workouts.push({ id: 'made-up-walk2', name: 'Outdoor walk', start: hae(day, 12.5), end: hae(day, 13), source: 'iPhone' });
      }

      // food
      const k = weekend ? 1.16 : 1, g = (x) => Math.round(x * k * between(0.88, 1.12)), lines = [];
      lines.push(food(day, 8, 'Breakfast', g(38), g(52), g(15)), food(day, 12.5, 'Lunch', g(46), g(64), g(20)), food(day, 19, 'Dinner', g(48), g(74), g(26)));
      lines.push(food(day, 15.5, 'Snacks', 27, 12, 3));
      if (lift) lines.push(food(day, 15.5, 'Snacks', 27, 12, 3));      // a second identical shake, on purpose
      if (i < 7) csv.push(...lines);                                    // the first week also came from MyFitnessPal's own export

      // weight: the scale writes to Health, MyFitnessPal echoes the same weigh-in back
      weight -= between(-0.35, 0.55);
      if (i % 2 === 0) {
        const lb = Math.round(weight * 10) / 10;
        metric('weight_body_mass', 'lb', { qty: lb, date: hae(day, 7.25), source: 'Smart scale' });
        metric('weight_body_mass', 'lb', { qty: lb, date: hae(day, 7.25), source: 'MyFitnessPal' });
      }
    }

    // the last day was also exported at lunchtime, before the day was finished
    const last = H.addDays(first, N - 1), early = { data: { metrics: [], workouts: [] } };
    for (const m of Object.values(M)) {
      const data = m.data.filter((r) => String(r.date || '').startsWith(last) && Number(String(r.date).slice(11, 13)) <= 12 && r.source !== 'Oura');
      if (data.length) early.data.metrics.push({ name: m.name, units: m.units, data });
    }
    return [
      { name: 'Oura, from Oura', payload: oura, syncedAt: Date.parse(last + 'T21:00:00-05:00') },
      { name: 'Apple Health, lunchtime', payload: early, syncedAt: Date.parse(last + 'T12:45:00-05:00') },
      { name: 'Apple Health, evening', payload: { data: { metrics: Object.values(M), workouts } }, syncedAt: Date.parse(last + 'T21:05:00-05:00') },
      { name: 'MyFitnessPal export', payload: csv.join('\n'), syncedAt: Date.parse('2026-12-08T09:00:00-05:00') },
    ];
  };

  H.loadFiles = (files) => H.identify(files.flatMap((f, i) => H.importFile(f.payload, f.name, { id: 'b' + i + ':' + f.name, syncedAt: f.syncedAt }).entries));
  if (typeof module !== 'undefined') module.exports = H;
})(globalThis);
