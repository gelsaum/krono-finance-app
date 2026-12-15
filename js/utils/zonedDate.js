export function getZonedDateTimeParts(date = new Date(), timeZone = 'America/Asuncion') {
  const safeDate = date instanceof Date ? date : new Date(date);
  let tz = timeZone || 'America/Asuncion';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(safeDate);
  } catch {
    tz = 'America/Asuncion';
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(safeDate);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : (map.hour || '00');
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${hour}:${map.minute || '00'}`,
    timezone: tz
  };
}
