const test = require('node:test');
const assert = require('node:assert/strict');
for (const f of ['registry', 'adapter-oura', 'adapter-apple-health', 'adapter-myfitnesspal', 'apple-export', 'engine', 'sample']) require('../src/' + f + '.js');
const H = globalThis.HealthHub;

const D = '2026-12-05';
const load = (...files) => H.identify(files.flatMap(([payload, syncedAt = 1, id], i) => H.importFile(payload, '', { id: id || 'f' + i, syncedAt }).entries));
const S = (over = {}) => ({ order: ['oura', 'apple', 'mfp', 'whoop', 'hume'], perMetric: {}, ...over });
const hae = (metrics, workouts) => ({ data: { metrics: Object.entries(metrics).map(([name, [units, ...data]]) => ({ name, units, data })), workouts: workouts || [] } });
const t = (h, m = 0) => `${D} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00 -0500`;
const iso = (h, m = 0) => `${D}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00-05:00`;
const ouraSteps = (steps, day = D) => ({ daily_activity: { data: [{ id: 'a' + day, day, steps, active_calories: 400 }] } });
const phoneSteps = (...q) => hae({ step_count: ['count', ...q.map((qty, i) => ({ qty, date: t(9 + i), source: 'iPhone' }))] });
const meal = (h, kcal, p, source = 'MyFitnessPal', name = 'Snacks') => ({ e: { qty: kcal, date: t(h), source, foodType: name }, p: { qty: p, date: t(h), source } });
const foods = (...m) => hae({ dietary_energy: ['kcal', ...m.map((x) => x.e)], protein: ['g', ...m.map((x) => x.p)] });
const reasons = (r) => r.setAside.map((s) => s.reason);

/* ---- adapters ---- */
test('Oura: seconds become hours, scores and stages come through', () => {
  const [sleep, hrv, rhr, score] = load([{ sleep: { data: [{ id: 'x', day: D, type: 'long_sleep', bedtime_start: iso(0), bedtime_end: iso(7), total_sleep_duration: 23400, deep_sleep_duration: 3600, rem_sleep_duration: 5400, light_sleep_duration: 14400, awake_time: 1800, average_hrv: 44, lowest_heart_rate: 51 }] }, daily_sleep: { data: [{ id: 'y', day: D, score: 82 }] } }]);
  assert.equal(sleep.value, 6.5); assert.equal(sleep.meta.rem, 1.5); assert.equal(hrv.value, 44); assert.equal(rhr.value, 51); assert.equal(score.value, 82);
});
test('Oura: a missing score is skipped, not read as zero', () => {
  assert.equal(load([{ daily_readiness: { data: [{ id: 'z', day: D, score: null }] } }]).length, 0);
});
test('Apple Health: the day is the local one, even late in the evening', () => {
  assert.equal(load([hae({ step_count: ['count', { qty: 10, date: t(23, 50), source: 'iPhone' }] })])[0].day, D);
});
test('Apple Health: units convert (kJ, kg)', () => {
  const e = load([hae({ active_energy: ['kJ', { qty: 418.4, date: t(9), source: 'iPhone' }], weight_body_mass: ['kg', { qty: 80, date: t(7), source: 'Scale' }] })]);
  assert.equal(Math.round(e[0].value), 100); assert.equal(Math.round(e[1].value * 10) / 10, 176.4);
});
test('Apple Health: sleep segments join into one night on the wake-up day; in bed is not sleep', () => {
  const seg = (a, b, value) => ({ startDate: a, endDate: b, value, source: 'Oura' });
  const e = load([hae({ sleep_analysis: ['hr', seg('2026-12-04 23:00:00 -0500', t(7), 'In Bed'), seg('2026-12-04 23:00:00 -0500', t(2), 'Core'), seg(t(2), t(3), 'Deep'), seg(t(3), t(3, 30), 'Awake'), seg(t(3, 30), t(6), 'REM')] })]);
  assert.equal(e.length, 1); assert.equal(e[0].day, D); assert.equal(e[0].value, 6.5); assert.equal(e[0].meta.awake, 0.5);
});
test('Apple Health: the summarized form of sleep works too', () => {
  const e = load([hae({ sleep_analysis: ['hr', { date: D, totalSleep: 7, core: 4, deep: 1, rem: 2, awake: 0.4, sleepStart: '2026-12-04 23:10:00 -0500', sleepEnd: t(6, 40), source: 'Oura' }] })]);
  assert.equal(e[0].value, 7); assert.equal(e[0].app, 'oura'); assert.equal(e[0].day, D);
});
test('Apple Health: a number Apple already merged is not credited to one app', () => {
  assert.equal(load([hae({ step_count: ['count', { qty: 9000, date: D, source: 'Oura|iPhone' }] })])[0].app, 'apple');
});
test('MyFitnessPal: the Nutrition file reads by column name, with quotes and commas', () => {
  const e = load(['Date,Meal,Calories,Fat (g),Saturated Fat,Carbohydrates (g),Protein (g),Note\n' + D + ',Lunch,"1,020",30,5,90,60,"rice, beans"\n'])[0];
  assert.deepEqual([e.value, e.meta.fat, e.meta.carbs, e.meta.protein], [1020, 30, 90, 60]);
});
test('MyFitnessPal: its Exercise file is refused, so tracker steps and calories cannot come in again', () => {
  assert.equal(load(['Date,Exercise,Type,Exercise Calories,Exercise Minutes,Steps\n' + D + ',Calorie adjustment,Cardio,300,1,9000\n']).length, 0);
});

/* ---- duplicates ---- */
test('same app, two routes: Oura steps direct and through Apple Health count once', () => {
  const r = H.resolve(load([ouraSteps(8000)], [hae({ step_count: ['count', { qty: 8000, date: t(0), source: 'Oura' }] })]), S());
  assert.equal(r.days[D].steps.value, 8000); assert.deepEqual(reasons(r), ['route']);
  assert.equal(r.setAside[0].winner.via, 'oura-api');
});
test('different apps: ring and phone steps are not added together', () => {
  const r = H.resolve(load([ouraSteps(8000)], [phoneSteps(3000, 3500)]), S());
  assert.equal(r.days[D].steps.value, 8000); assert.equal(r.setAside.length, 2);
  assert.deepEqual(H.othersSaid(r, D, 'steps'), [{ app: 'apple', value: 6500 }]);
});
test('MyFitnessPal food through Apple Health and through its own export counts once', () => {
  const r = H.resolve(load([foods(meal(12, 600, 40, 'MyFitnessPal', 'Lunch'))], ['Date,Meal,Calories,Protein (g)\n' + D + ',Lunch,600,40\n']), S());
  assert.equal(r.days[D].food.value, 600); assert.equal(r.days[D].food.protein, 40);
});
test('synced twice: the same file loaded again changes nothing', () => {
  const f = foods(meal(12, 600, 40), meal(15, 183, 27), meal(15, 183, 27));
  const once = H.resolve(load([f, 1]), S()), twice = H.resolve(load([f, 1], [f, 2]), S());
  assert.equal(twice.days[D].food.value, once.days[D].food.value); assert.equal(twice.days[D].food.value, 966);
  assert.deepEqual(reasons(twice), ['resync', 'resync', 'resync']);
});
test('synced again later: a fuller day replaces the half-finished one, whatever order they load in', () => {
  for (const files of [[[phoneSteps(2000), 1], [phoneSteps(2000, 4000), 2]], [[phoneSteps(2000, 4000), 2], [phoneSteps(2000), 1]]])
    assert.equal(H.resolve(load(...files), S()).days[D].steps.value, 6000);
});
test('synced again later: a meal corrected in the app is not counted beside its old version', () => {
  assert.equal(H.resolve(load([foods(meal(12, 600, 40)), 1], [foods(meal(12, 750, 50)), 2]), S()).days[D].food.value, 750);
});
test('the same record twice in one export, same id, counts once', () => {
  const w = { id: 'w1', name: 'Run', start: t(9), end: t(9, 40), source: 'iPhone' };
  const r = H.resolve(load([hae({}, [w, w])]), S());
  assert.equal(r.days[D].workout.value, 40); assert.deepEqual(reasons(r), ['resync']);
});
test('overlapping workout: hand-started and auto-detected are one session', () => {
  const r = H.resolve(load([hae({}, [{ id: 'w', name: 'Strength', start: t(17, 30), end: t(18, 30), source: 'iPhone' }])],
    [{ daily_sleep: { data: [] }, workout: { data: [{ id: 'o', day: D, activity: 'strength_training', start_datetime: iso(17, 36), end_datetime: iso(18, 33) }] } }]), S({ perMetric: { workout: ['apple'] } }));
  assert.equal(r.days[D].workout.entries.length, 1); assert.equal(r.days[D].workout.app, 'apple'); assert.deepEqual(reasons(r), ['overlap']);
});
test('two sources, workouts at different times: both count', () => {
  const r = H.resolve(load([hae({}, [{ id: 'w', name: 'Strength', start: t(17), end: t(18), source: 'iPhone' }])],
    [{ daily_sleep: { data: [] }, workout: { data: [{ id: 'o', day: D, activity: 'walking', start_datetime: iso(12), end_datetime: iso(12, 30) }] } }]), S());
  assert.equal(r.days[D].workout.value, 90); assert.equal(r.setAside.length, 0);
});
test('workout calories are never added to active calories', () => {
  const r = H.resolve(load([hae({ active_energy: ['kcal', { qty: 500, date: t(9), source: 'iPhone' }] }, [{ id: 'w', name: 'Run', start: t(9), end: t(10), source: 'iPhone', activeEnergyBurned: { qty: 400, units: 'kcal' } }])]), S());
  assert.equal(r.days[D].activeCal.value, 500);
});
test('overlapping sleep counts once; a separate nap still counts', () => {
  const seg = (a, b, source) => ({ startDate: a, endDate: b, value: 'Core', source });
  const r = H.resolve(load([hae({ sleep_analysis: ['hr', seg(t(0), t(7), 'Oura'), seg(t(0), t(8), 'iPhone'), seg(t(14), t(14, 30), 'iPhone')] })]), S());
  assert.equal(r.days[D].sleep.value, 7.5); assert.equal(r.days[D].sleep.app, 'oura'); assert.equal(r.days[D].sleep.fallbackFrom, null);
});
test('sleep without times from two apps on one day still counts once', () => {
  const row = (totalSleep, source) => ({ date: D, totalSleep, source });
  assert.equal(H.resolve(load([hae({ sleep_analysis: ['hr', row(7, 'Oura'), row(8, 'iPhone')] })]), S()).days[D].sleep.value, 7);
});
test('one weigh-in echoed by another app is one weight', () => {
  const r = H.resolve(load([hae({ weight_body_mass: ['lb', { qty: 180, date: t(7), source: 'Scale' }, { qty: 180, date: t(7), source: 'MyFitnessPal' }] })]), S({ perMetric: { weight: ['apple'] } }));
  assert.equal(r.days[D].weight.value, 180); assert.equal(r.days[D].weight.app, 'apple');
});

/* ---- real entries that only look alike ---- */
test('the same meal logged twice on purpose counts twice, and is flagged', () => {
  const r = H.resolve(load([foods(meal(15, 183, 27), meal(15, 183, 27))]), S());
  assert.equal(r.days[D].food.value, 366); assert.equal(r.days[D].food.protein, 54); assert.equal(r.flags.length, 1); assert.equal(r.setAside.length, 0);
});
test('you can call the second one a duplicate, and take that back', () => {
  const e = load([foods(meal(15, 183, 27), meal(15, 183, 27))]), id = H.resolve(e, S()).flags[0].entries[1].id;
  const r = H.resolve(e, S(), { [id]: 'drop' });
  assert.equal(r.days[D].food.value, 183); assert.deepEqual(reasons(r), ['you']); assert.equal(H.resolve(e, S(), {}).days[D].food.value, 366);
});
test('two equal walks back to back both count', () => {
  const w = (id, a, b) => ({ id, name: 'Walk', start: a, end: b, source: 'iPhone' });
  assert.equal(H.resolve(load([hae({}, [w('1', t(12), t(12, 30)), w('2', t(12, 30), t(13))])]), S()).days[D].workout.value, 60);
});

/* ---- which app wins ---- */
const both = () => load([ouraSteps(8000)], [phoneSteps(6000)]);
test('default order decides', () => assert.equal(H.resolve(both(), S()).days[D].steps.app, 'oura'));
test('changing the default order changes the numbers, from the same raw entries', () => {
  const e = both(), before = JSON.stringify(e);
  assert.equal(H.resolve(e, S()).days[D].steps.value, 8000);
  assert.equal(H.resolve(e, S({ order: ['apple', 'oura', 'mfp'] })).days[D].steps.value, 6000);
  assert.equal(H.resolve(e, S()).days[D].steps.value, 8000);
  assert.equal(JSON.stringify(e), before);
});
test('an override touches its own metric and nothing else', () => {
  const e = load([ouraSteps(8000)], [hae({ step_count: ['count', { qty: 6000, date: t(9), source: 'iPhone' }], active_energy: ['kcal', { qty: 300, date: t(9), source: 'iPhone' }] })]);
  const d = H.resolve(e, S({ perMetric: { steps: ['apple'] } })).days[D];
  assert.equal(d.steps.app, 'apple'); assert.equal(d.activeCal.app, 'oura');
});
test('first choice has nothing that day: the next app is used, and the day says so', () => {
  const e = load([ouraSteps(8000, '2026-12-04')], [phoneSteps(6000)]), r = H.resolve(e, S());
  assert.equal(r.days[D].steps.value, 6000); assert.equal(r.days[D].steps.fallbackFrom, 'oura'); assert.equal(r.days['2026-12-04'].steps.fallbackFrom, null);
});
test('an app that never measures something is not reported missing for it', () => {
  assert.equal(H.resolve(both(), S({ order: ['mfp', 'apple', 'oura'] })).days[D].steps.fallbackFrom, null);
});
test('no app has data: the day is blank, not zero', () => assert.equal(H.resolve(both(), S()).days[D].weight, undefined));

/* ---- swapping an app in, and the made-up month ---- */
test('a new app needs only an adapter', () => {
  H.registerAdapter('test-whoop', { detect: (p) => p && p.whoop, parse: (p, b) => [H.entry(b, { metric: 'readiness', app: 'whoop', via: 'whoop-api', day: D, value: 66 })] });
  const e = load([{ daily_readiness: { data: [{ id: 'r', day: D, score: 80 }] } }], [{ whoop: true }]);
  assert.equal(H.resolve(e, S()).days[D].readiness.value, 80);
  assert.equal(H.resolve(e, S({ order: ['whoop', 'oura'] })).days[D].readiness.value, 66);
  delete H.adapters['test-whoop'];
});
test('every raw entry ends up counted or set aside, exactly once', () => {
  const e = H.loadFiles(H.sampleFiles());
  for (const s of [H.DEFAULT_SETTINGS, S({ order: ['apple', 'mfp', 'oura'] })]) {
    const r = H.resolve(e, s), counted = Object.values(r.days).flatMap((d) => Object.values(d)).flatMap((c) => c.entries.map((x) => x.id));
    const ids = [...counted, ...r.setAside.map((x) => x.entry.id)];
    assert.equal(ids.length, e.length); assert.equal(new Set(ids).size, e.length);
  }
});
test('the made-up month: 30 days, ring-off days fall back, food matches what was logged', () => {
  const r = H.resolve(H.loadFiles(H.sampleFiles()), H.DEFAULT_SETTINGS), days = Object.keys(r.days);
  assert.equal(days.length, 30);
  assert.deepEqual(days.filter((d) => r.days[d].sleep.fallbackFrom).sort(), ['2026-12-10', '2026-12-22']);
  for (const d of days) { const f = r.days[d].food; assert.ok(f.value > 1500 && f.value < 3300, d + ' ' + f.value); assert.ok(r.days[d].sleep.value < 10); assert.ok(r.days[d].steps.value < 16000); }
});
test('phone sleep with no stages is not passed off as light sleep', () => {
  const e = load([hae({ sleep_analysis: ['hr', { startDate: t(0), endDate: t(7), value: 'Asleep', source: 'iPhone' }] })])[0];
  assert.equal(e.value, 7); assert.equal(e.meta.light, 0); assert.equal(e.meta.unstaged, 7);
});

/* ---- a Watch and a phone inside Apple Health ---- */
test('Watch and phone steps in the same hour are not added; hours only one saw still count', () => {
  const row = (h, qty, source) => ({ qty, date: t(h), source });
  const r = H.resolve(load([hae({ step_count: ['count', row(9, 1000, 'Watch'), row(9, 900, 'iPhone'), row(10, 500, 'iPhone')] })]), S());
  assert.equal(r.days[D].steps.value, 1500); assert.deepEqual(reasons(r), ['device']);
});
test('Watch and phone sleep: the one with stages is used, once', () => {
  const seg = (b, value, source) => ({ startDate: t(0), endDate: t(b), value, source });
  const r = H.resolve(load([hae({ sleep_analysis: ['hr', seg(7, 'Core', 'Watch'), seg(8, 'Asleep', 'iPhone')] })]), S());
  assert.equal(r.days[D].sleep.value, 7); assert.equal(r.days[D].sleep.unstaged, 0);
});

/* ---- the iPhone's own export ---- */
const Q = 'HKQuantityTypeIdentifier';
const rec = (type, value, a, b, source = 'iPhone', unit = 'count') => `<Record type="${type}" sourceName="${source}" device="&lt;&lt;HKDevice: 0x1&gt;, name:x>" unit="${unit}" startDate="${a}" endDate="${b}" value="${value}"/>\n`;
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE HealthData [\n<!ELEMENT HealthData (Record)>\n]>\n<HealthData locale="en_US">\n' +
  rec(Q + 'StepCount', 999, '2024-01-01 09:00:00 -0500', '2024-01-01 09:10:00 -0500') +
  rec(Q + 'StepCount', 1200, t(9), t(10), 'Sam&#8217;s\u00a0iPhone') + rec(Q + 'DietaryEnergyConsumed', 600, t(12), t(12), 'MyFitnessPal', 'Cal') + rec(Q + 'DietaryProtein', 40, t(12), t(12), 'MyFitnessPal', 'g') +
  `<Correlation type="HKCorrelationTypeIdentifierFood" sourceName="MyFitnessPal" startDate="${t(12)}" endDate="${t(12)}">\n` + rec(Q + 'DietaryEnergyConsumed', 600, t(12), t(12), 'MyFitnessPal', 'Cal') + '</Correlation>\n' +
  rec('HKCategoryTypeIdentifierSleepAnalysis', 'HKCategoryValueSleepAnalysisAsleepCore', t(0), t(5), 'Oura') + rec('HKCategoryTypeIdentifierSleepAnalysis', 'HKCategoryValueSleepAnalysisAsleepDeep', t(5), t(7), 'Oura') + rec('HKCategoryTypeIdentifierSleepAnalysis', 'HKCategoryValueSleepAnalysisInBed', t(0), t(8), 'iPhone') +
  `<Workout workoutActivityType="HKWorkoutActivityTypeTraditionalStrengthTraining" duration="60" sourceName="iPhone" startDate="${t(17)}" endDate="${t(18)}">\n<WorkoutStatistics type="${Q}ActiveEnergyBurned" startDate="x" startDate="y" sum="320" unit="Cal"/>\n</Workout>\n</HealthData>\n`;
const checkExport = (payload) => {
  const d = H.resolve(load([payload]), S()).days;
  assert.deepEqual(Object.keys(d), [D]);                         // 2024 is past the window
  assert.equal(d[D].steps.value, 1200); assert.equal(d[D].food.value, 600); assert.equal(d[D].food.protein, 40); assert.equal(d[D].food.app, 'mfp');
  assert.equal(d[D].sleep.value, 7); assert.equal(d[D].sleep.deep, 2); assert.equal(d[D].workout.entries[0].meta.kcal, 320); assert.equal(d[D].workout.entries[0].meta.name, 'Traditional strength training');
};
test('Apple export: reads the same however the text is cut up', () => {
  for (const size of [1, 7, 100, 1e6]) { const r = H.appleXmlReader(); for (let i = 0; i < XML.length; i += size) r.push(XML.slice(i, i + size)); checkExport(r.done()); }
});
test('Apple export: opens the zip straight from the phone', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-'));
  fs.writeFileSync(path.join(dir, 'in.xml'), XML);
  require('node:child_process').execFileSync('python3', ['-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[2],"w",zipfile.ZIP_DEFLATED)\nz.writestr("apple_health_export/export_cda.xml","<x/>"*9000)\nz.write(sys.argv[1],"apple_health_export/export.xml")\nz.close()', path.join(dir, 'in.xml'), path.join(dir, 'e.zip')]);
  const file = new Blob([fs.readFileSync(path.join(dir, 'e.zip'))]);
  assert.equal(await H.isAppleExport(file), true); checkExport(await H.readAppleExport(file)); checkExport(await H.readAppleExport(new Blob([XML])));
  assert.equal(await H.isAppleExport(new Blob(['Date,Meal,Calories\n'])), false);
  fs.rmSync(dir, { recursive: true });
});
