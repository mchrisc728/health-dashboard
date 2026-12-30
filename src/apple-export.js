/* The iPhone's own free export: Health app, profile picture, Export All Health Data (export.zip).
   Reads the zip or the export.xml inside it as a stream, keeps only recent days, and hands them on
   in the same shape as the Health Auto Export adapter reads. Nothing leaves the page. */
(function (root) {
  const H = root.HealthHub;
  const Q = 'HKQuantityTypeIdentifier';
  const TYPES = {
    [Q + 'StepCount']: 'step_count', [Q + 'ActiveEnergyBurned']: 'active_energy', [Q + 'BodyMass']: 'weight_body_mass',
    [Q + 'DietaryEnergyConsumed']: 'dietary_energy', [Q + 'DietaryProtein']: 'protein',
    [Q + 'DietaryCarbohydrates']: 'carbohydrates', [Q + 'DietaryFatTotal']: 'total_fat',
    HKCategoryTypeIdentifierSleepAnalysis: 'sleep_analysis',
  };
  const plain = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/\u00a0/g, ' ');
  const attrs = (tag) => { const o = {}; for (const m of tag.matchAll(/([\w:]+)="([^"]*)"/g)) o[m[1]] ??= plain(m[2]); return o; };
  const words = (s) => s.replace('HKWorkoutActivityType', '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (c) => c.toUpperCase());

  /* Feed it text in pieces of any size. */
  H.appleXmlReader = (keepDays = 120) => {
    let rest = '', inCorrelation = false, workout = null, newest = '', unread = 0;
    const metrics = {}, workouts = [];
    const cutoff = () => (newest ? H.addDays(newest, -keepDays) : '');
    const fresh = (day) => { if (day > newest) newest = day; return day >= cutoff(); };
    const tag = (t) => {
      if (t.startsWith('<Correlation')) { inCorrelation = !t.endsWith('/>'); return; }
      if (t.startsWith('</Correlation')) { inCorrelation = false; return; }
      if (t.startsWith('</Workout>')) { workout = null; return; }
      if (t.startsWith('<Record ')) {
        if (inCorrelation) return;                       // a meal's parts are listed again on their own
        const a = attrs(t), name = TYPES[a.type];
        if (!name || !a.startDate || !fresh(a.startDate.slice(0, 10))) return;
        const row = { source: a.sourceName, date: a.startDate, start: a.startDate, end: a.endDate };
        if (name === 'sleep_analysis') Object.assign(row, { startDate: a.startDate, endDate: a.endDate, value: a.value });
        else { row.qty = parseFloat(a.value); if (!Number.isFinite(row.qty)) { unread++; return; } }
        const key = name + '|' + (a.unit || '');
        (metrics[key] ||= { name, units: a.unit || '', data: [] }).data.push(row);
      } else if (t.startsWith('<Workout ')) {
        const a = attrs(t);
        workout = a.startDate && a.endDate && fresh(a.startDate.slice(0, 10)) ? { name: words(a.workoutActivityType || 'Workout'), start: a.startDate, end: a.endDate, source: a.sourceName } : null;
        if (workout) { if (a.totalEnergyBurned) workout.activeEnergyBurned = { qty: +a.totalEnergyBurned, units: a.totalEnergyBurnedUnit }; workouts.push(workout); }
        if (t.endsWith('/>')) workout = null;
      } else if (workout && t.startsWith('<WorkoutStatistics ')) {
        const a = attrs(t);
        if (a.type === Q + 'ActiveEnergyBurned' && a.sum) workout.activeEnergyBurned = { qty: +a.sum, units: a.unit };
      }
    };
    return {
      push(text) {
        rest += text;
        let from = 0;
        for (;;) {
          const a = rest.indexOf('<', from); if (a < 0) { from = rest.length; break; }
          let b = a, quoted = false;                     // a > inside a quoted value doesn't end the tag
          while (++b < rest.length) { const c = rest.charCodeAt(b); if (c === 34) quoted = !quoted; else if (c === 62 && !quoted) break; }
          if (b >= rest.length) { from = a; break; }
          tag(rest.slice(a, b + 1)); from = b + 1;
        }
        rest = rest.slice(from);
      },
      done() {
        const min = cutoff(), late = (r) => (r.start || r.date).slice(0, 10) >= min;
        return { data: { metrics: Object.values(metrics).map((m) => ({ ...m, data: m.data.filter(late) })), workouts: workouts.filter(late) }, unread };
      },
    };
  };

  const isXml = (name) => /(^|\/)[^/]*\.xml$/i.test(name) && !/cda/i.test(name);

  /* Finds the export inside a zip without reading the whole zip into memory. */
  async function zipEntry(file) {
    const tailAt = Math.max(0, file.size - 66000), tail = new DataView(await file.slice(tailAt).arrayBuffer());
    let p = tail.byteLength - 22;
    while (p >= 0 && tail.getUint32(p, true) !== 0x06054b50) p--;
    if (p < 0) throw new Error('not a zip');
    let count = tail.getUint16(p + 10, true), at = tail.getUint32(p + 16, true), size = tail.getUint32(p + 12, true);
    const big = (v, o) => Number(v.getBigUint64(o, true));
    if (at === 0xffffffff || count === 0xffff || size === 0xffffffff) {          // a zip over 4 GB
      const loc = p - 20; if (loc < 0 || tail.getUint32(loc, true) !== 0x07064b50) throw new Error('unreadable zip');
      const e64 = big(tail, loc + 8), v = new DataView(await file.slice(e64, e64 + 56).arrayBuffer());
      count = big(v, 32); size = big(v, 40); at = big(v, 48);
    }
    const dir = new DataView(await file.slice(at, at + size).arrayBuffer()), text = new TextDecoder();
    let best = null;
    for (let i = 0, o = 0; i < count && o + 46 <= dir.byteLength; i++) {
      const nameLen = dir.getUint16(o + 28, true), extraLen = dir.getUint16(o + 30, true), commentLen = dir.getUint16(o + 32, true);
      const e = { method: dir.getUint16(o + 10, true), packed: dir.getUint32(o + 20, true), full: dir.getUint32(o + 24, true), at: dir.getUint32(o + 42, true), name: text.decode(new Uint8Array(dir.buffer, o + 46, nameLen)) };
      for (let x = o + 46 + nameLen, end = x + extraLen; x + 4 <= end; x += 4 + dir.getUint16(x + 2, true)) {
        if (dir.getUint16(x, true) !== 1) continue;
        let y = x + 4;
        if (e.full === 0xffffffff) { e.full = big(dir, y); y += 8; }
        if (e.packed === 0xffffffff) { e.packed = big(dir, y); y += 8; }
        if (e.at === 0xffffffff) e.at = big(dir, y);
      }
      if (isXml(e.name) && (!best || e.full > best.full)) best = e;          // the phone's language can rename it, so take the biggest
      o += 46 + nameLen + extraLen + commentLen;
    }
    if (!best) throw new Error('no export inside');
    const head = new DataView(await file.slice(best.at, best.at + 30).arrayBuffer());
    const start = best.at + 30 + head.getUint16(26, true) + head.getUint16(28, true), body = file.slice(start, start + best.packed);
    return { stream: best.method === 8 ? body.stream().pipeThrough(new DecompressionStream('deflate-raw')) : body.stream(), size: best.full };
  }

  H.isAppleExport = async (file) => {
    const head = new TextDecoder().decode(await file.slice(0, 4000).arrayBuffer());
    return head.startsWith('PK') || (/^\s*(\uFEFF)?<\?xml/.test(head) && /HealthData/.test(head));
  };
  H.readAppleExport = async (file, onProgress = () => {}, keepDays) => {
    const zipped = new TextDecoder().decode(await file.slice(0, 2).arrayBuffer()) === 'PK';
    const { stream, size } = zipped ? await zipEntry(file) : { stream: file.stream(), size: file.size };
    const reader = stream.getReader(), decode = new TextDecoder(), xml = H.appleXmlReader(keepDays);
    let read = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      xml.push(decode.decode(value, { stream: true })); read += value.byteLength; onProgress(size ? read / size : 0);
    }
    xml.push(decode.decode());
    return xml.done();
  };
  if (typeof module !== 'undefined') module.exports = H;
})(globalThis);
