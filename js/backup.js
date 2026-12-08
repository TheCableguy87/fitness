// Backup build / parse / merge (pure) and the reminder rule.
import { validatePlan, validateGarmin } from './validate.js';
import { SCHEMA_VERSION, DEFAULTS } from './storage.js';

export const BACKUP_APP = 'home-fitness';
const DAY_MS = 86400000;

// backupVersion 2 adds the optional `garmin` summary; version 1 files (no garmin) still import.
export const BACKUP_VERSION = 2;
export function buildBackup({ plan, log, settings, garmin }, now) {
  return { app: BACKUP_APP, backupVersion: BACKUP_VERSION, schemaVersion: SCHEMA_VERSION, exportedAt: now, plan: plan || null, log: log || [], settings: settings || DEFAULTS.settings(), garmin: garmin || null };
}

export function backupFileName(now) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return `fitness-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

export function parseBackup(text) {
  let b;
  try { b = JSON.parse(text); } catch { return { ok: false, errors: ['זה לא JSON תקין'] }; }
  const errors = [];
  if (!b || typeof b !== 'object' || Array.isArray(b) || b.app !== BACKUP_APP) return { ok: false, errors: ['זה לא קובץ גיבוי של האפליקציה'] };
  if (!(Number(b.schemaVersion) <= SCHEMA_VERSION)) errors.push('הגיבוי מגרסה חדשה יותר של האפליקציה');
  if (b.plan != null) {
    const r = validatePlan(b.plan);
    if (!r.ok) errors.push('התוכנית בגיבוי לא תקינה: ' + r.errors[0].path + ': ' + r.errors[0].message);
  }
  if (!Array.isArray(b.log)) errors.push('חסר log');
  else if (b.log.some((l) => !l || typeof l.id !== 'string' || !Array.isArray(l.exercises) || typeof l.endedAt !== 'number')) errors.push('רשומה לא תקינה ב-log');
  if (b.settings != null && (typeof b.settings !== 'object' || Array.isArray(b.settings))) errors.push('settings לא תקין');
  if (!(b.backupVersion === undefined || (Number.isInteger(b.backupVersion) && b.backupVersion >= 1 && b.backupVersion <= BACKUP_VERSION))) errors.push('גרסת גיבוי לא נתמכת');
  if (b.garmin != null) {
    const g = validateGarmin(b.garmin);
    if (!g.ok) errors.push('נתוני Garmin בגיבוי לא תקינים: ' + g.errors[0].path + ': ' + g.errors[0].message);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [], backup: b };
}

// Merge: the log is a union by id; the current plan and settings are kept (backup fills gaps).
export function mergeBackup(current, backup) {
  const known = new Set(current.log.map((l) => l.id));
  const added = backup.log.filter((l) => !known.has(l.id));
  const log = [...current.log, ...added].sort((a, b) => a.startedAt - b.startedAt);
  // Garmin: keep the newer summary (by generatedAt).
  const cg = current.garmin;
  const bg = backup.garmin;
  const garmin = !bg ? cg || null : !cg ? bg : Date.parse(bg.generatedAt) > Date.parse(cg.generatedAt) ? bg : cg;
  return { plan: current.plan || backup.plan || null, log, settings: current.settings, garmin, added: added.length };
}

export function replaceWithBackup(backup) {
  // garmin stays undefined for old (v1) backups so the current Garmin data is kept.
  return { plan: backup.plan || null, log: backup.log, settings: { ...DEFAULTS.settings(), ...(backup.settings || {}) }, garmin: backup.garmin === undefined ? undefined : backup.garmin };
}

// Reminder every 7 days or after 5 workouts since the last backup. Silent for a day after "later".
export function backupReminder(meta, log, now) {
  if (!log.length) return { show: false };
  if (meta.snoozeUntil && now < meta.snoozeUntil) return { show: false };
  const since = meta.lastBackupAt || Math.min(...log.map((l) => l.startedAt));
  const days = Math.floor((now - since) / DAY_MS);
  const count = log.filter((l) => l.endedAt > (meta.lastBackupAt || 0)).length;
  if (days >= 7 || count >= 5) return { show: true, days, count };
  return { show: false, days, count };
}

export function reminderText(days) {
  return days >= 1
    ? `לא גיבית ${days} ימים. אם האפליקציה תימחק, ההיסטוריה תאבד.`
    : 'לא גיבית את האימונים האחרונים. אם האפליקציה תימחק, ההיסטוריה תאבד.';
}
