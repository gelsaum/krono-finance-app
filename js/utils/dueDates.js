import {addMonthsToDateOnly} from '../finance.js';
export function normalizeIsoDate(raw) {
  if (!raw) return new Date().toISOString().slice(0, 10);
  const s = String(raw).trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = new Date(s);
  if (!Number.isFinite(d.getTime())) throw new Error('Data inválida.');
  const iso = d.toISOString().slice(0, 10);
  if (dateOnly && iso !== s) throw new Error('Data inválida.');
  return iso;
}

export function cycleKeyForDate(dateStr, frequency = 'monthly') {
  const iso = normalizeIsoDate(dateStr);
  if (frequency === 'yearly') return iso.slice(0, 4);
  if (frequency === 'weekly') {
    const d = new Date(`${iso}T00:00:00Z`);
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(d);
    yearStart.setUTCMonth(0, 1);
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }
  return iso.slice(0, 7);
}

export function advanceDueDate(dateStr, frequency = 'monthly') {
  const iso = normalizeIsoDate(dateStr);
  if (frequency === 'weekly') {
    const base = new Date(`${iso}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() + 7);
    return base.toISOString().slice(0, 10);
  }
  return addMonthsToDateOnly(iso, frequency === 'yearly' ? 12 : 1);
}

