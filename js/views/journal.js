// Journal feed: workout cards per day, sleep on every day, rest days folded together.
import { store } from '../store.js';
import { h, icon, bdi, fmtDate } from '../ui.js';
import { buildJournal, localDate } from '../journal.js';
import { shiftDate } from '../readiness.js';

const CHIP_ICON = { ok: 'check', watch: 'warn', rest: 'hourglass' };
const KIND_ICON = { run: 'run', strength: 'dumbbell', other: 'ring' };

const toDate = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d); };
const weekday = (date, style) => toDate(date).toLocaleDateString('he-IL', { weekday: style });
const hm = (min) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`;

function dayName(date, today) {
  if (date === today) return 'היום';
  if (date === shiftDate(today, -1)) return 'אתמול';
  return `${weekday(date, 'short')} ${fmtDate(toDate(date))}`;
}

const readyChip = (r) => (r ? h('span', { class: 'jchip ' + r.status }, icon(CHIP_ICON[r.status]), r.label) : null);

function sleepChip(day) {
  if (day.sleepMin == null) return null;
  return h('span', { class: 'jchip sleep', 'aria-label': 'שינה' }, icon('moon'), bdi(hm(day.sleepMin)),
    day.sleepScore != null ? `· ציון ${day.sleepScore}` : null);
}

function workoutCard(w) {
  const app = w.app;
  const chips = w.parts.slice(1);
  if (app && app.rpe != null) chips.push(`קושי ${app.rpe}`);
  return h('div', { class: 'jcard' },
    h('div', { class: 'jhead' },
      h('span', { class: 'jtile ' + w.kind }, icon(KIND_ICON[w.kind])),
      h('div', { class: 'jname' },
        h('b', {}, (app && app.dayTitle) || w.label),
        app ? h('div', { class: 'sub' }, `${w.label} · ${app.status}`) : null),
      h('div', { class: 'jmins' }, String(parseInt(w.parts[0], 10)), h('small', {}, " דק'"))),
    chips.length || (app && app.pain) ? h('div', { class: 'jchips' },
      chips.map((c) => h('span', { class: 'jchip' }, c)),
      app && app.pain ? h('span', { class: 'jchip watch' }, icon('warn'), 'סומן כאב') : null) : null);
}

function dayBlock(day, today) {
  const r = day.readiness;
  return [
    h('div', { class: 'jday' }, h('h2', {}, dayName(day.date, today)), h('div', { class: 'jchips' }, sleepChip(day), readyChip(r))),
    r && r.status !== 'ok' && r.reasons.length ? h('div', { class: 'sub' }, r.reasons.join(', ')) : null,
    ...day.workouts.map(workoutCard),
  ];
}

function restBlock(days, today) {
  if (!days.length) return null;
  return h('div', { class: 'jrest' },
    h('div', {}, days.length === 1 ? 'יום מנוחה' : `${days.length} ימי מנוחה`),
    days.map((d) => h('div', { class: 'jrest-line' }, h('span', {}, dayName(d.date, today)),
      h('span', { class: 'jchips' }, sleepChip(d), readyChip(d.readiness)))));
}

// Last 7 nights, oldest first (rightmost in RTL).
function sleepChart(days) {
  const week = days.slice(0, 7).reverse();
  if (week.every((d) => d.sleepMin == null)) return null;
  return h('div', { class: 'jbars' }, week.map((d, i) => {
    const bar = h('i', {});
    bar.style.height = `${d.sleepMin == null ? 0 : Math.min(100, d.sleepMin / 6)}%`; // full height = 10 hours
    return h('div', { class: i === week.length - 1 ? 'now' : '' },
      h('span', {}, d.sleepMin == null ? '-' : hm(d.sleepMin)),
      h('div', { class: 'jbar' }, bar),
      h('span', {}, weekday(d.date, 'narrow')));
  }));
}

function summary(week, days) {
  const total = week.days.reduce((n, d) => n + d.workouts.length, 0);
  const chart = sleepChart(days);
  return h('div', { class: 'jcard' },
    h('div', { class: 'row between' }, h('b', {}, 'השבוע'), h('span', { class: 'sub' }, `כוח ${week.strength} · ריצה ${week.runs} · סה"כ ${total}`)),
    chart ? h('div', { class: 'row between' }, h('span', { class: 'jchips' }, icon('moon'), 'שינה'),
      week.avgSleep != null ? h('span', { class: 'sub' }, 'ממוצע השבוע ', bdi(hm(week.avgSleep))) : null) : null,
    chart);
}

function weekTitle(week, index) {
  const range = index === 1 ? 'שבוע שעבר' : `${fmtDate(toDate(week.days.at(-1).date))} - ${fmtDate(toDate(week.days[0].date))}`;
  const total = week.days.reduce((n, d) => n + d.workouts.length, 0);
  return h('div', { class: 'jweek' }, h('b', {}, range),
    h('span', {}, `${total} אימונים`),
    week.load ? h('span', {}, `עומס ${week.load}`) : null,
    week.avgSleep != null ? h('span', {}, 'שינה ', bdi(hm(week.avgSleep))) : null);
}

export function journalView() {
  const now = Date.now();
  const today = localDate(now);
  const { items, hasGarmin } = buildJournal({ log: store.log, plan: store.plan, garmin: store.garmin, now });
  const weeks = [];
  for (const it of items) {
    if (it.type === 'week') weeks.push({ ...it, days: [] });
    else weeks.at(-1).days.push(it);
  }
  const days = weeks.flatMap((w) => w.days);
  const hasData = (d) => d.workouts.length || d.sleepMin != null || d.readiness;

  const list = h('div', { class: 'jlist' }, summary(weeks[0], days));
  weeks.forEach((week, i) => {
    if (!week.days.some(hasData)) return;
    if (i > 0) list.append(weekTitle(week, i));
    let rest = [];
    const flush = () => { const block = restBlock(rest, today); if (block) list.append(block); rest = []; };
    for (const d of week.days) {
      if (!d.workouts.length && d.date !== today) { rest.push(d); continue; }
      flush();
      list.append(...dayBlock(d, today).filter(Boolean));
    }
    flush();
  });

  return h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, h('a', { class: 'icon-btn', href: '#/', 'aria-label': 'חזרה' }, icon('back')), h('h1', { class: 'title grow' }, 'יומן')),
    h('div', { class: 'content' },
      hasGarmin ? null : h('div', { class: 'card empty' },
        h('p', {}, 'אין נתוני Garmin. מוצגים רק אימוני האפליקציה.'),
        h('a', { class: 'btn secondary inline', href: '#/import' }, 'ייבוא סיכום Garmin')),
      list,
      hasGarmin ? h('p', { class: 'sub jnote' }, 'המוכנות מחושבת מול הטווח הרגיל שלך.') : null));
}
