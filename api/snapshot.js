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

const fmt = (n) => Number(n).toFixed(1).replace('.', ',');
const KURZ = ['Jan','Feb','Mär','Apr','Mai','Jun','Jul','Aug','Sep','Okt','Nov','Dez'];

// Jahresabschluss: wird genau einmal geschickt, wenn der Dezember eingefroren wird.
// Jahressieger = mehr km (Summe der eingefrorenen Monate), Kronensieger = mehr Monatssiege.
async function notifyYear(redis, year, loaded) {
  const goal = Number(year) >= 2027 ? 4500 : 4000;
  const snaps = (await redis.mget(...Array.from({ length: 12 }, (_, i) => `snapshot:${year}-${String(i + 1).padStart(2, '0')}`)));
  const ids = Object.keys(snaps.find(Boolean).km);
  const names = await Promise.all(ids.map(async (id) => ((await redis.hgetall(`athlete:${id}`))?.name || id).split(' ')[0]));
  const E = escapeHtml;

  const total = [0, 0], crowns = [0, 0], best = [null, null];
  const yearKm = snaps[11]?.yearKm;
  const lines = [];
  let tight = null, big = null;
  snaps.forEach((x, i) => {
    if (!x) return;
    const km = ids.map((id) => x.km[id] ?? 0);
    km.forEach((v, k) => { if (!yearKm) total[k] += v; if (!best[k] || v > best[k].km) best[k] = { km: v, m: KURZ[i] }; });
    const d = Math.abs(km[0] - km[1]);
    const w = km[0] > km[1] ? 0 : km[1] > km[0] ? 1 : -1;
    if (w >= 0) crowns[w]++;
    if (!tight || d < tight.d) tight = { d, m: KURZ[i], w };
    if (!big || d > big.d) big = { d, m: KURZ[i], w };
    lines.push(`${KURZ[i]}: ${w >= 0 ? `👑 ${E(names[w])} (+${fmt(d)})` : '🤝 Gleichstand'}`);
  });

  if (yearKm) ids.forEach((id, k) => { total[k] = yearKm[id] ?? 0; });
  const kmWinner = total[0] > total[1] ? 0 : total[1] > total[0] ? 1 : -1;
  const crownWinner = crowns[0] > crowns[1] ? 0 : crowns[1] > crowns[0] ? 1 : -1;
  let t = `🏆 <b>Jahresabschluss ${year}</b>\n\n` +
    `<b>Kilometer</b>\n${E(names[0])}: ${fmt(total[0])} km ${total[0] >= goal ? '✅' : '❌'}\n${E(names[1])}: ${fmt(total[1])} km ${total[1] >= goal ? '✅' : '❌'}\n` +
    `(Ziel ${goal} km)\n` +
    (kmWinner >= 0 ? `🥇 Jahressieger: <b>${E(names[kmWinner])}</b> (+${fmt(Math.abs(total[0] - total[1]))} km)\n` : '🤝 Gleich viele Kilometer\n') +
    `\n<b>Kronen</b>: ${E(names[0])} ${crowns[0]} : ${crowns[1]} ${E(names[1])}\n` +
    (crownWinner >= 0 ? `👑 Kronensieger: <b>${E(names[crownWinner])}</b>\n` : '🤝 Kronen gleich\n') +
    `\n<b>Monate</b>\n${lines.join('\n')}\n\n<b>Highlights</b>\n`;
  if (tight) t += `🔥 Knappster Monat: ${tight.m} (${fmt(tight.d)} km${tight.w >= 0 ? `, ${E(names[tight.w])}` : ''})\n`;
  if (big) t += `💥 Größter Vorsprung: ${big.m} (${fmt(big.d)} km, ${E(names[big.w])})\n`;
  ids.forEach((id, k) => { if (best[k]) t += `📅 Bester Monat ${E(names[k])}: ${best[k].m} mit ${fmt(best[k].km)} km\n`; });
  ids.forEach((id, k) => {
    const l = loaded?.longest?.[id];
    if (l) t += `🚴 Längste Fahrt ${E(names[k])}: ${fmt(l.km)} km (${E(l.name || '')}, ${l.date.slice(8)}.${l.date.slice(5, 7)}.)\n`;
  });
  if (kmWinner >= 0 && crownWinner >= 0 && kmWinner !== crownWinner) t += `\n⚔️ Geteilter Sieg: ${E(names[kmWinner])} gewinnt die Kilometer, ${E(names[crownWinner])} die Kronen.`;
  else if (kmWinner >= 0) t += `\n🎉 Glückwunsch, ${E(names[kmWinner])}!`;
  await sendTelegram(t.trim());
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
  const longest = {};
  ids.forEach((id, i) => {
    longest[id] = activities[i].reduce((m, a) => (!m || a.km > m.km ? a : m), null);
  });
  return { ids, monthly, longest };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const redis = getRedis();
    let lastLoad = null;
    const result = await captureSnapshots({
      redis,
      loadYear: async (year) => (lastLoad = await loadYear(redis, year)),
      backfill: req.query.backfill === '1',
      dry: req.query.dry === '1',
    });
    if (!result.dry && result.mode === 'latest') {
      result.telegram = [];
      for (const snap of result.written) {
        try { await notifyMonth(redis, snap); result.telegram.push({ month: snap.month, sent: true }); }
        catch (e) { result.telegram.push({ month: snap.month, sent: false, error: e.message }); }
        if (snap.month.endsWith('-12')) {
          try { await notifyYear(redis, snap.month.slice(0, 4), lastLoad); result.telegram.push({ year: snap.month.slice(0, 4), sent: true }); }
          catch (e) { result.telegram.push({ year: snap.month.slice(0, 4), sent: false, error: e.message }); }
        }
      }
    }
    res.json(result);
  } catch (err) {
    console.error('Snapshot error:', err);
    res.status(500).json({ error: err.message });
  }
}
