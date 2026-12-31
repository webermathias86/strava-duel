// api/_lib/snapshot-core.js
// Friert die Monats-km beider Fahrer ein (für die Monatskrone).
//
// Regeln:
//  - Es werden nur Monate eingefroren, die in Berlin bereits komplett vorbei sind.
//  - Ein Snapshot wird nie überschrieben (SET NX). Wer zuerst kommt, gewinnt.
//  - Der Snapshot enthält die km, die zum Zeitpunkt des Abrufs bei Strava standen.
//    Später synchronisierte Fahrten zählen fürs Jahr, aber nicht mehr für die Krone.
import { berlinYearMonth, previousMonth, nextMonth, closedMonthsOfYear, berlinMonthStartUTC } from './berlin.js';

export const snapshotKey = (ym) => `snapshot:${ym}`;

const round2 = (n) => parseFloat(Number(n).toFixed(2));

/**
 * @param redis       Upstash-Client (mget, set mit { nx: true })
 * @param loadYear    async (year) => ({ ids: [id1, id2], monthly: { [id]: { 'YYYY-MM': km } } })
 * @param clock       () => Date  (für Tests austauschbar)
 * @param backfill    true = alle fehlenden, abgeschlossenen Monate des aktuellen Jahres
 *                    false = nur der zuletzt abgeschlossene Monat
 * @param dry         true = nichts schreiben, nur zeigen was passieren würde
 */
export async function captureSnapshots({ redis, loadYear, clock = () => new Date(), backfill = false, dry = false }) {
  const now = clock();
  const current = berlinYearMonth(now);
  const targets = backfill
    ? closedMonthsOfYear(Number(current.slice(0, 4)), now)
    : [previousMonth(current)];

  const result = {
    mode: backfill ? 'backfill' : 'latest',
    dry,
    currentMonthBerlin: current,
    targets,
    written: [],
    wouldWrite: [],
    alreadyFrozen: [],
  };
  if (targets.length === 0) return result;

  const existing = await redis.mget(...targets.map(snapshotKey));
  const missing = [];
  targets.forEach((ym, i) => {
    if (existing[i]) {
      result.alreadyFrozen.push({
        month: ym,
        capturedAt: existing[i].capturedAt,
        lateMinutes: existing[i].lateMinutes,
        km: existing[i].km,
      });
    } else {
      missing.push(ym);
    }
  });
  if (missing.length === 0) return result;

  const byYear = {};
  missing.forEach((ym) => {
    const y = ym.slice(0, 4);
    (byYear[y] = byYear[y] || []).push(ym);
  });

  for (const [year, months] of Object.entries(byYear)) {
    // Erst alles laden, dann schreiben: bei einem Fehler wird nichts halb eingefroren.
    const data = await loadYear(Number(year));
    const fetchedAt = clock();

    const total = data.ids.reduce(
      (sum, id) => sum + Object.values(data.monthly[id] || {}).reduce((s, v) => s + v, 0),
      0
    );
    if (total === 0) {
      throw new Error(`Abbruch: Strava lieferte für ${year} keine Kilometer – nichts eingefroren.`);
    }

    for (const ym of months) {
      const km = {};
      for (const id of data.ids) km[String(id)] = round2(data.monthly[id]?.[ym] ?? 0);

      const monthEnd = berlinMonthStartUTC(nextMonth(ym));
      const lateMinutes = Math.max(0, Math.round((fetchedAt.getTime() - monthEnd.getTime()) / 60000));
      const snapshot = { month: ym, km, capturedAt: fetchedAt.toISOString(), lateMinutes };
      // Dezember schließt Monat UND Jahr: Jahres-km werden hier endgültig festgehalten.
      // (Nachträglich synchronisierte Fahrten früherer Monate zählen fürs Jahr, bis zu diesem Moment.)
      if (ym.endsWith('-12')) {
        snapshot.yearKm = {};
        for (const id of data.ids) {
          snapshot.yearKm[String(id)] = round2(Object.values(data.monthly[id] || {}).reduce((s, v) => s + v, 0));
        }
      }

      if (dry) {
        result.wouldWrite.push(snapshot);
        continue;
      }
      const ok = await redis.set(snapshotKey(ym), snapshot, { nx: true });
      if (ok) {
        result.written.push(snapshot);
      } else {
        // Jemand war zeitgleich schneller – dessen Snapshot gilt.
        result.alreadyFrozen.push({ month: ym, note: 'parallel eingefroren' });
      }
    }
  }
  return result;
}
