// Daily readiness rule (docs/01-coach-plan.md section 7.3). Pure; the same rule lives in garmin/daily_table.py.
//
// Personal range per metric = median +/- max(MAD, 10% of the median), over the available days (min 10 days
// with that metric, otherwise the metric is not used). A missing value counts neither for nor against.
// Signs for a day:
//   resting HR   : at least 5 bpm above the median on each of the last 3 days
//   HRV          : below the range on each of the last 3 days
//   sleep        : sleepMin below the range on each of the last 2 nights
//   body battery : bodyBatteryMax below the range today
// Status: 0 signs = ok; 1-2 = watch; 3+ signs, or resting HR high together with HRV low = rest.
// No value at all for the day = null (shown as "-").
export const MIN_DAYS = 10;
export const FIELDS = ['restingHr', 'hrvAvg', 'sleepMin', 'bodyBatteryMax'];
export const LABELS = { ok: 'טוב', watch: 'לשים לב', rest: 'מנוחה' };
const REASONS = { rhr: 'דופק מנוחה גבוה', hrv: 'HRV נמוך', sleep: 'שינה קצרה', bb: 'סוללת גוף נמוכה' };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function median(xs) {
  const a = [...xs].sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function baselineFrom(days) {
  const out = {};
  for (const f of FIELDS) {
    const xs = days.map((d) => d[f]).filter(isNum);
    const med = median(xs);
    out[f] = { median: med, mad: med === null ? null : median(xs.map((x) => Math.abs(x - med))), n: xs.length };
  }
  return out;
}

export function shiftDate(date, k) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + k));
  return t.toISOString().slice(0, 10);
}

// byDate: { 'YYYY-MM-DD': {restingHr, hrvAvg, sleepMin, bodyBatteryMax, ...} }
export function readiness(byDate, date, base) {
  const today = byDate[date];
  if (!today || !FIELDS.some((f) => isNum(today[f]))) return null;
  const usable = (f) => !!(base && base[f] && base[f].n >= MIN_DAYS && isNum(base[f].median));
  const tol = (f) => Math.max(base[f].mad || 0, 0.1 * base[f].median);
  const streak = (f, days, test) => {
    for (let i = 0; i < days; i++) {
      const rec = byDate[shiftDate(date, -i)];
      if (!rec || !isNum(rec[f]) || !test(rec[f])) return false;
    }
    return true;
  };
  const sign = {
    rhr: usable('restingHr') && streak('restingHr', 3, (v) => v >= base.restingHr.median + 5),
    hrv: usable('hrvAvg') && streak('hrvAvg', 3, (v) => v < base.hrvAvg.median - tol('hrvAvg')),
    sleep: usable('sleepMin') && streak('sleepMin', 2, (v) => v < base.sleepMin.median - tol('sleepMin')),
    bb: usable('bodyBatteryMax') && isNum(today.bodyBatteryMax) && today.bodyBatteryMax < base.bodyBatteryMax.median - tol('bodyBatteryMax'),
  };
  const keys = Object.keys(sign).filter((k) => sign[k]);
  const status = keys.length >= 3 || (sign.rhr && sign.hrv) ? 'rest' : keys.length ? 'watch' : 'ok';
  return { status, label: LABELS[status], reasons: keys.map((k) => REASONS[k]) };
}
