// Readiness rule, Garmin summary import, backup compatibility and journal rows. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baselineFrom, readiness, shiftDate, median } from '../js/readiness.js';
import { validateGarmin, checkImportText } from '../js/validate.js';
import { buildBackup, parseBackup, mergeBackup, replaceWithBackup } from '../js/backup.js';
import { buildJournal } from '../js/journal.js';

const END = '2026-03-20'; // a Friday
const NORMAL = { restingHr: 50, hrvAvg: 50, sleepMin: 420, bodyBatteryMax: 80 };

// 20 normal days ending at END; overrides[k] patches the day k days before END.
const makeDays = (overrides = {}, n = 20) => Array.from({ length: n }, (_, k) => ({ date: shiftDate(END, -k), ...NORMAL, ...overrides[k] }));
const check = (days, base = baselineFrom(days)) => readiness(Object.fromEntries(days.map((d) => [d.date, d])), END, base);
const summary = (patch = {}) => ({ generatedAt: '2026-03-20T10:00:00Z', days: makeDays(), activities: [], baseline: {}, ...patch });

test('median and shiftDate across a month edge', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
  assert.equal(shiftDate('2026-03-01', -1), '2026-02-28');
});

test('normal day is ok, day without data is null', () => {
  assert.equal(check(makeDays()).status, 'ok');
  assert.equal(readiness({}, END, baselineFrom([])), null);
  const empty = makeDays({ 0: { restingHr: null, hrvAvg: null, sleepMin: null, bodyBatteryMax: null } });
  assert.equal(check(empty), null);
});

test('short sleep counts only after two nights in a row', () => {
  assert.equal(check(makeDays({ 0: { sleepMin: 300 } })).status, 'ok');
  const r = check(makeDays({ 0: { sleepMin: 300 }, 1: { sleepMin: 300 } }));
  assert.equal(r.status, 'watch');
  assert.deepEqual(r.reasons, ['שינה קצרה']);
});

test('high resting HR with low HRV for three days means rest', () => {
  const bad = { restingHr: 56, hrvAvg: 40 };
  assert.equal(check(makeDays({ 0: bad, 1: bad, 2: bad })).status, 'rest');
  assert.equal(check(makeDays({ 0: bad, 1: bad })).status, 'ok');
});

test('a metric with fewer than 10 days is not used', () => {
  const low = { 0: { bodyBatteryMax: 20 } };
  assert.equal(check(makeDays(low, 9)).status, 'ok');
  assert.equal(check(makeDays(low, 10)).status, 'watch');
});

test('Garmin summary is accepted and extra fields are dropped', () => {
  const r = validateGarmin(summary({ extra: 1 }));
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.garmin.extra, undefined);
});

test('bad Garmin data is rejected', () => {
  assert.equal(validateGarmin({ days: [] }).ok, false);
  const day = makeDays()[0];
  assert.match(validateGarmin(summary({ days: [day, day] })).errors[0].message, /תאריך כפול/);
  assert.equal(validateGarmin(summary({ days: [{ ...day, sleepMin: '400' }] })).ok, false);
  assert.equal(validateGarmin(summary({ activities: [{ type: 'running', startTime: 'x', durationSec: 60 }] })).ok, false);
});

test('import screen tells a Garmin summary from a plan', () => {
  assert.equal(checkImportText(JSON.stringify(summary())).kind, 'garmin');
  assert.equal(checkImportText('{"days":[]}').kind, 'plan');
  assert.equal(checkImportText('{oops').jsonError, true);
});

test('backups: old files import, newer Garmin wins, unknown version fails', () => {
  const old = parseBackup(JSON.stringify({ ...buildBackup({}, 1), backupVersion: 1, garmin: undefined }));
  assert.equal(old.ok, true, JSON.stringify(old.errors));
  assert.equal(replaceWithBackup(old.backup).garmin, undefined);

  const newer = summary({ generatedAt: '2026-03-21T10:00:00Z' });
  assert.equal(mergeBackup({ log: [], garmin: summary() }, { log: [], garmin: newer }).garmin, newer);
  assert.equal(mergeBackup({ log: [], garmin: newer }, { log: [], garmin: summary() }).garmin, newer);

  assert.equal(parseBackup(JSON.stringify({ ...buildBackup({}, 1), backupVersion: 99 })).ok, false);
});

test('journal weeks run Sunday to Saturday', () => {
  const { items } = buildJournal({ now: new Date(2026, 2, 20, 12).getTime(), days: 8 });
  const sizes = [];
  for (const it of items) { if (it.type === 'week') sizes.push(0); else sizes[sizes.length - 1]++; }
  assert.deepEqual(sizes, [6, 2]); // Sun 15 - Fri 20, then Fri 13 - Sat 14
});

test('journal merges an app workout into the matching Garmin strength activity', () => {
  const start = new Date(2026, 2, 20, 18).getTime();
  const log = [{ id: 'a', dayId: 'd1', startedAt: start, endedAt: start + 1800000, status: 'done', rpe: 7, exercises: [] }];
  const activities = [{ type: 'strength_training', startTime: new Date(start).toISOString(), durationSec: 1800 }];
  const now = start + 3600000;

  const merged = buildJournal({ log, garmin: summary({ activities }), now }).items[1];
  assert.equal(merged.workouts.length, 1);
  assert.equal(merged.workouts[0].app.rpe, 7);

  const appOnly = buildJournal({ log, now });
  assert.equal(appOnly.hasGarmin, false);
  assert.equal(appOnly.items[1].workouts.length, 1);
});
