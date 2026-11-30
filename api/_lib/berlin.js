// api/_lib/berlin.js
// Datums-Helfer in Berliner Zeit (inkl. Sommer-/Winterzeit).
// Monatsgrenzen sind IMMER Mitternacht Berliner Zeit, nicht UTC.

const TZ = 'Europe/Berlin';

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export function berlinParts(date = new Date()) {
  const p = {};
  for (const { type, value } of fmt.formatToParts(date)) p[type] = value;
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour),
    minute: Number(p.minute),
    second: Number(p.second),
  };
}

const pad = (n) => String(n).padStart(2, '0');

// 'YYYY-MM' des aktuellen Monats in Berlin
export function berlinYearMonth(date = new Date()) {
  const { year, month } = berlinParts(date);
  return `${year}-${pad(month)}`;
}

export function previousMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
}

export function nextMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
}

// Alle Monate eines Jahres, die in Berlin bereits komplett vorbei sind
export function closedMonthsOfYear(year, now = new Date()) {
  const current = berlinYearMonth(now);
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const ym = `${year}-${pad(m)}`;
    if (ym < current) out.push(ym);
  }
  return out;
}

// Der exakte Zeitpunkt (UTC) von 00:00 Uhr Berliner Zeit am 1. des Monats `ym`
export function berlinMonthStartUTC(ym) {
  const [y, m] = ym.split('-').map(Number);
  for (const offsetHours of [1, 2]) {
    const candidate = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0) - offsetHours * 3600 * 1000);
    const p = berlinParts(candidate);
    if (p.year === y && p.month === m && p.day === 1 && p.hour === 0 && p.minute === 0) {
      return candidate;
    }
  }
  throw new Error(`Kein Berliner Mitternachts-Zeitpunkt gefunden für ${ym}`);
}
