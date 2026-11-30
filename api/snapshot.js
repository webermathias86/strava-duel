// api/snapshot.js
// Friert die Monats-km ein, sobald ein Monat (Berliner Zeit) vorbei ist.
//
//   /api/snapshot                  -> letzten abgeschlossenen Monat einfrieren (falls noch nicht geschehen)
//   /api/snapshot?backfill=1       -> alle fehlenden, abgeschlossenen Monate dieses Jahres einfrieren
//   /api/snapshot?dry=1            -> nur anzeigen, nichts schreiben (auch mit backfill=1 kombinierbar)
//
// Sicher ohne Passwort: Es werden nur abgeschlossene Monate geschrieben, nie überschrieben,
// und jeder Aufruf kann den Snapshot nur früher (also strenger) auslösen, nie später.
import { getRedis, refreshTokenIfNeeded, fetchActivities, buildMonthlyData } from './_lib/shared.js';
import { captureSnapshots } from './_lib/snapshot-core.js';

async function loadYear(redis, year) {
  const p1 = await redis.get('player1_id');
  const p2 = await redis.get('player2_id');
  if (!p1 || !p2) throw new Error('Beide Fahrer müssen verbunden sein.');

  const ids = [String(p1), String(p2)];
  const tokens = await Promise.all(ids.map((id) => refreshTokenIfNeeded(redis, id)));
  if (tokens.some((t) => !t)) throw new Error('Token-Refresh bei Strava fehlgeschlagen.');

  const activities = await Promise.all(tokens.map((t) => fetchActivities(t, year, { strict: true })));

  const monthly = {};
  ids.forEach((id, i) => {
    monthly[id] = Object.fromEntries(buildMonthlyData(activities[i]).map((m) => [m.month, m.km]));
  });
  return { ids, monthly };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const redis = getRedis();
    const result = await captureSnapshots({
      redis,
      loadYear: (year) => loadYear(redis, year),
      backfill: req.query.backfill === '1',
      dry: req.query.dry === '1',
    });
    res.json(result);
  } catch (err) {
    console.error('Snapshot error:', err);
    res.status(500).json({ error: err.message });
  }
}
