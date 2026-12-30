/* What the dashboard knows about: metrics, apps, and the starting priorities.
   Everything hangs off one global, HealthHub, so the same files run in a page, in Node tests,
   and later inside a React Native app. No browser features are used outside ui.js. */
(function (root) {
  const H = (root.HealthHub = root.HealthHub || {});

  /* kind: how entries of this metric combine into a day
     sum      = many small readings add up; two apps measured the same thing, so ONE app counts per day
     last     = the latest reading of the day; one app per day
     day      = one score a day; one app per day
     interval = things with a start and an end; overlapping ones are the same event
     food     = items eaten; every item counts, but from one app per day */
  H.METRICS = {
    sleep:      { label: 'Sleep',           kind: 'interval', unit: 'h' },
    sleepScore: { label: 'Sleep score',     kind: 'day',      unit: '' },
    readiness:  { label: 'Readiness',       kind: 'day',      unit: '' },
    hrv:        { label: 'Overnight HRV',   kind: 'day',      unit: 'ms' },
    restingHr:  { label: 'Lowest heart rate asleep', kind: 'day', unit: 'bpm' },
    food:       { label: 'Food and macros', kind: 'food',     unit: 'kcal' },
    steps:      { label: 'Steps',           kind: 'sum',      unit: '' },
    activeCal:  { label: 'Active calories', kind: 'sum',      unit: 'kcal' },
    workout:    { label: 'Workouts',        kind: 'interval', unit: 'min' },
    weight:     { label: 'Weight',          kind: 'last',     unit: 'lb' },
  };

  /* To swap in Whoop or Hume: add an adapter file, and the app is already listed here. */
  H.APPS = {
    oura:  { label: 'Oura' },
    apple: { label: 'Apple Health' },      // the iPhone, a Watch, a scale, or anything typed into Health
    mfp:   { label: 'MyFitnessPal' },
    whoop: { label: 'Whoop' },
    hume:  { label: 'Hume' },
  };

  /* Starting picks, meant to be changed in the dashboard. */
  H.DEFAULT_SETTINGS = {
    order: ['oura', 'apple', 'mfp', 'whoop', 'hume'],
    perMetric: { food: ['mfp'], weight: ['apple'], workout: ['apple'] },
  };

  H.adapters = {};
  /* An adapter turns one app's own file into shared entries:
       detect(payload, name) -> true if the file is this app's
       parse(payload, batch) -> [entry]
     A batch is one export: { id, syncedAt }. */
  H.registerAdapter = (name, adapter) => { H.adapters[name] = adapter; };

  /* The shared entry. Adapters call this, so every source comes out in one shape. */
  H.entry = (batch, e) => ({
    metric: e.metric,
    app: e.app,                 // who measured it
    via: e.via,                 // the way it got here, e.g. 'oura-api' or 'apple-health'
    day: e.day,                 // YYYY-MM-DD, local to the person
    start: e.start ?? null,     // epoch ms, or null for a whole-day figure
    end: e.end ?? null,
    value: e.value,
    nativeId: e.nativeId ?? null,
    meta: e.meta || {},
    batch: batch.id,
    syncedAt: batch.syncedAt,
  });

  H.importFile = (payload, name, batch) => {
    for (const [key, a] of Object.entries(H.adapters)) {
      if (a.detect(payload, name)) return { adapter: key, entries: a.parse(payload, batch) };
    }
    return { adapter: null, entries: [] };
  };

  /* Any app Apple Health names as the writer of a reading, mapped to ours. */
  H.appFromName = (name) => {
    const s = String(name || '');
    if (s.includes('|')) return 'apple';           // Apple already merged several apps into one number
    if (/oura/i.test(s)) return 'oura';
    if (/my\s*fitness\s*pal|mfp/i.test(s)) return 'mfp';
    if (/whoop/i.test(s)) return 'whoop';
    if (/hume|fittrack/i.test(s)) return 'hume';
    return 'apple';
  };

  H.addDays = (day, n) => {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  };

  if (typeof module !== 'undefined') module.exports = H;
})(globalThis);
