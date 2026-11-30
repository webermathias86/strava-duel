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
import { sendTelegram, escapeHtml } from '../lib/telegram.js';

const MONATE = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];

// Schickt das Monatsergebnis nach Telegram. Fehler hier dürfen den Snapshot nie gefährden.
async function notifyMonth(redis, snap) {
  const ids = Object.keys(snap.km);
  const names = await Promise.all(ids.map(async (id) => ((await redis.hgetall(`athlete:${id}`))?.name || id).split(' ')[0]));
  const [a, b] = ids.map((id) => snap.km[id]);
  const year = snap.month.slice(0, 4);
  const months = Array.from({ length: 12 }, (_, i) => `snapshot:${year}-${String(i + 1).padStart(2, '0')}`);
  const all = (await redis.mget(...months)).filter(Boolean);
  const crowns = [0, 0];
  all.forEach((x) => { const p = x.km[ids[0]] ?? 0, q = x.km[ids[1]] ?? 0; if (p > q) crowns[0]++; else if (q > p) crowns[1]++; });
  const winner = a > b ? 0 : b > a ? 1 : -1;
  const mname = MONATE[Number(snap.month.slice(5)) - 1];
  let text = `🏁 <b>${mname} ist eingefroren</b>\n` +
    `${escapeHtml(names[0])}: ${a.toFixed(1)} km\n${escapeHtml(names[1])}: ${b.toFixed(1)} km\n` +
    (winner >= 0 ? `👑 Monatssieger: <b>${escapeHtml(names[winner])}</b> (+${Math.abs(a - b).toFixed(1)} km)\n` : '🤝 Unentschieden\n') +
    `Kronen ${year}: ${escapeHtml(names[0])} ${crowns[0]} : ${crowns[1]} ${escapeHtml(names[1])}`;
  if (snap.lateMinutes > 5) text += `\n⚠️ Stand erst ${snap.lateMinutes} Min nach Mitternacht erfasst`;
  await sendTelegram(text);
}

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
    if (!result.dry && result.mode === 'latest') {
      result.telegram = [];
      for (const snap of result.written) {
        try { await notifyMonth(redis, snap); result.telegram.push({ month: snap.month, sent: true }); }
        catch (e) { result.telegram.push({ month: snap.month, sent: false, error: e.message }); }
      }
    }
    res.json(result);
  } catch (err) {
    console.error('Snapshot error:', err);
    res.status(500).json({ error: err.message });
  }
}
