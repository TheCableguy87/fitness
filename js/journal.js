// Daily journal rows: app workouts + optional Garmin data, newest first, with weekly subtotals.
import { baselineFrom, readiness, shiftDate } from './readiness.js';

const pad = (n) => String(n).padStart(2, '0');
export function localDate(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ISO week (Monday start) as "YYYY-Www"
export function isoWeek(date) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const jan1 = Date.UTC(t.getUTCFullYear(), 0, 1);
  return `${t.getUTCFullYear()}-W${pad(Math.ceil(((t - jan1) / 86400000 + 1) / 7))}`;
}

export function kindOf(type) {
  const t = String(type || '');
  if (t.includes('running')) return 'run';
  if (t.includes('strength')) return 'strength';
  return 'other';
}
const OTHER_NAMES = { walking: 'הליכה', cycling: 'רכיבה', hiking: 'טיול', swimming: 'שחייה' };
export const kindLabel = (kind, type) => (kind === 'run' ? 'ריצה' : kind === 'strength' ? 'כוח' : OTHER_NAMES[type] || String(type || 'פעילות'));

// 1-based index of the zone with the most time, or null
export function dominantZone(zones) {
  if (!Array.isArray(zones) || !zones.length || zones.every((z) => !z)) return null;
  return zones.indexOf(Math.max(...zones)) + 1;
}

const mins = (sec) => Math.round(sec / 60);
const mean = (xs) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

function garminWorkout(a) {
  const kind = kindOf(a.type);
  const parts = [`${mins(a.durationSec)} דק'`];
  if (typeof a.avgHr === 'number') parts.push(`דופק ${Math.round(a.avgHr)}`); // maxHr is ignored: unreliable in strength work
  if (kind === 'run') {
    const z = dominantZone(a.hrZonesSec);
    if (z) parts.push(`אזור ${z}`);
    if (typeof a.trainingLoad === 'number') parts.push(`עומס ${Math.round(a.trainingLoad)}`);
  }
  return { kind, label: kindLabel(kind, a.type), parts, start: Date.parse(a.startTime), end: Date.parse(a.endTime) || Date.parse(a.startTime) + a.durationSec * 1000, load: typeof a.trainingLoad === 'number' ? a.trainingLoad : 0, app: null };
}

function appDetails(entry, plan) {
  const day = plan && plan.days.find((d) => d.id === entry.dayId);
  return {
    dayTitle: entry.dayTitleSnapshot || (day && day.title) || '',
    status: entry.status === 'done' ? 'הושלם' : 'חלקי',
    rpe: typeof entry.rpe === 'number' ? entry.rpe : null,
    pain: entry.pain === true,
  };
}

function appWorkout(entry, plan) {
  return {
    kind: 'strength', label: 'כוח', parts: [`${mins((entry.endedAt - entry.startedAt) / 1000)} דק'`],
    start: entry.startedAt, end: entry.endedAt, load: 0, app: appDetails(entry, plan),
  };
}

// Pair an app workout with a Garmin strength activity: time overlap (15 min tolerance), or the only pair that day.
function mergeApp(workouts, entries, plan) {
  const strengths = workouts.filter((w) => w.kind === 'strength' && !w.app);
  const free = [];
  for (const e of entries) {
    const tol = 15 * 60000;
    const hit = strengths.find((w) => !w.app && e.startedAt <= w.end + tol && e.endedAt >= w.start - tol);
    const only = !hit && strengths.length === 1 && entries.length === 1 && !strengths[0].app ? strengths[0] : null;
    const target = hit || only;
    if (target) target.app = appDetails(e, plan);
    else free.push(appWorkout(e, plan));
  }
  return [...workouts, ...free].sort((a, b) => a.start - b.start);
}

export function buildJournal({ log = [], plan = null, garmin = null, now = Date.now(), days = 28 }) {
  const gDays = (garmin && garmin.days) || [];
  const byDate = Object.fromEntries(gDays.map((d) => [d.date, d]));
  const base = baselineFrom(gDays);
  const acts = {};
  ((garmin && garmin.activities) || []).forEach((a) => { (acts[localDate(a.startTime)] ||= []).push(a); });
  const apps = {};
  log.forEach((e) => { (apps[localDate(e.startedAt)] ||= []).push(e); });

  const today = localDate(now);
  const rows = [];
  for (let i = 0; i < days; i++) {
    const date = shiftDate(today, -i);
    const g = byDate[date] || null;
    const base1 = (acts[date] || []).map(garminWorkout);
    rows.push({
      type: 'day', date, sleepMin: g && g.sleepMin != null ? g.sleepMin : null, sleepScore: g && g.sleepScore != null ? g.sleepScore : null,
      readiness: readiness(byDate, date, base), workouts: mergeApp(base1, apps[date] || [], plan),
    });
  }
  const items = [];
  let cur = null;
  for (const r of rows) {
    const w = isoWeek(shiftDate(r.date, 1)); // weeks run Sunday to Saturday
    if (!cur || cur.week !== w) {
      cur = { type: 'week', week: w, runs: 0, strength: 0, load: 0, sleep: [] };
      items.push(cur);
    }
    cur.runs += r.workouts.filter((x) => x.kind === 'run').length;
    cur.strength += r.workouts.filter((x) => x.kind === 'strength').length;
    cur.load += r.workouts.reduce((s, x) => s + x.load, 0);
    if (r.sleepMin != null) cur.sleep.push(r.sleepMin);
    items.push(r);
  }
  items.filter((x) => x.type === 'week').forEach((w) => { w.load = Math.round(w.load); w.avgSleep = mean(w.sleep); delete w.sleep; });
  return { items, hasGarmin: gDays.length > 0 };
}
