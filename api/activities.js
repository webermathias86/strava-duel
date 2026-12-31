// api/activities.js
import { getRedis, refreshTokenIfNeeded, fetchActivities, buildMonthlyData } from './_lib/shared.js';

function buildCumulativeData(activities, year) {
  const dailyKm = {};
  activities.forEach(a => { dailyKm[a.date] = (dailyKm[a.date] || 0) + a.km; });

  const startDate = new Date(`${year}-01-01`);
  const today = new Date();
  const endDate = today.getFullYear() === year ? today : new Date(`${year}-12-31`);

  const cumulative = [];
  let running = 0;
  for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
    const dateStr = d.toISOString().split('T')[0];
    running += dailyKm[dateStr] || 0;
    cumulative.push({ date: dateStr, km: parseFloat(running.toFixed(2)) });
  }
  return cumulative;
}

// Eingefrorene Monatsstände (siehe api/snapshot.js) für das angefragte Jahr
async function loadSnapshots(redis, year) {
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const values = await redis.mget(...months.map((m) => `snapshot:${m}`));
  const snapshots = {};
  months.forEach((m, i) => { if (values[i]) snapshots[m] = values[i]; });
  return snapshots;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=1800');

  try {
    const year = parseInt(req.query.year) || new Date().getFullYear();
    const redis = getRedis();

    const player1Id = await redis.get('player1_id');
    const player2Id = await redis.get('player2_id');

    if (!player1Id || !player2Id) {
      return res.json({
        status: 'incomplete',
        connectedCount: player1Id ? 1 : 0,
        players: [],
      });
    }

    const [p1Info, p2Info] = await Promise.all([
      redis.hgetall(`athlete:${player1Id}`),
      redis.hgetall(`athlete:${player2Id}`),
    ]);

    const [p1Token, p2Token] = await Promise.all([
      refreshTokenIfNeeded(redis, player1Id),
      refreshTokenIfNeeded(redis, player2Id),
    ]);

    const [p1Activities, p2Activities, snapshots] = await Promise.all([
      fetchActivities(p1Token, year),
      fetchActivities(p2Token, year),
      loadSnapshots(redis, year),
    ]);

    // Nach Jahresabschluss (Dezember eingefroren) gelten die festgehaltenen Jahres-km.
    const frozenYear = snapshots[`${year}-12`]?.yearKm;
    const frozenTotal = (id, live) => (frozenYear && frozenYear[String(id)] != null ? frozenYear[String(id)] : live);

    res.json({
      status: 'ready',
      year,
      snapshots,
      players: [
        {
          id: player1Id,
          name: p1Info.name,
          profile: p1Info.profile,
          totalKm: frozenTotal(player1Id, parseFloat(p1Activities.reduce((s, a) => s + a.km, 0).toFixed(2))),
          cumulative: buildCumulativeData(p1Activities, year),
          monthly: buildMonthlyData(p1Activities),
          activities: p1Activities,
        },
        {
          id: player2Id,
          name: p2Info.name,
          profile: p2Info.profile,
          totalKm: frozenTotal(player2Id, parseFloat(p2Activities.reduce((s, a) => s + a.km, 0).toFixed(2))),
          cumulative: buildCumulativeData(p2Activities, year),
          monthly: buildMonthlyData(p2Activities),
          activities: p2Activities,
        },
      ],
    });
  } catch (err) {
    console.error('Activities error:', err);
    res.status(500).json({ error: 'Failed to fetch activities', details: err.message });
  }
}
