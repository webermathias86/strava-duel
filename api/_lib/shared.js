// api/_lib/shared.js
// Gemeinsame Strava-/Redis-Helfer für activities.js und snapshot.js
import { Redis } from '@upstash/redis';

export function getRedis() {
  return new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
  });
}

export async function refreshTokenIfNeeded(redis, athleteId) {
  const athlete = await redis.hgetall(`athlete:${athleteId}`);
  if (!athlete) return null;

  const now = Math.floor(Date.now() / 1000);
  if (athlete.expires_at > now + 300) return athlete.access_token;

  const response = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: process.env.STRAVA_CLIENT_ID,
      client_secret: process.env.STRAVA_CLIENT_SECRET,
      refresh_token: athlete.refresh_token,
      grant_type: 'refresh_token',
    }),
  });

  const data = await response.json();
  if (data.access_token) {
    await redis.hset(`athlete:${athleteId}`, {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: data.expires_at,
    });
    return data.access_token;
  }
  return null;
}

// strict = true: bei jedem Strava-Fehler (z.B. Rate-Limit) abbrechen statt
// still "0 Aktivitäten" zu liefern. Für Snapshots zwingend, weil die
// eingefrorenen Werte nie wieder überschrieben werden.
export async function fetchActivities(accessToken, year, { strict = false } = {}) {
  const after = Math.floor(new Date(`${year}-01-01`).getTime() / 1000);
  const before = Math.floor(new Date(`${year}-12-31T23:59:59`).getTime() / 1000);
  let allActivities = [];
  let page = 1;

  while (true) {
    const response = await fetch(
      `https://www.strava.com/api/v3/athlete/activities?after=${after}&before=${before}&per_page=200&page=${page}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (strict && !response.ok) {
      throw new Error(`Strava API Fehler ${response.status} (Seite ${page})`);
    }
    const activities = await response.json();
    if (strict && !Array.isArray(activities)) {
      throw new Error('Strava lieferte kein Aktivitäten-Array');
    }
    if (!Array.isArray(activities) || activities.length === 0) break;
    const rides = activities.filter(
      (a) => a.type === 'Ride' || a.type === 'VirtualRide' || a.sport_type === 'Ride'
    );
    allActivities = allActivities.concat(rides);
    if (activities.length < 200) break;
    page++;
  }

  return allActivities.map((a) => ({
    date: a.start_date_local.split('T')[0],
    km: parseFloat((a.distance / 1000).toFixed(2)),
    name: a.name,
  }));
}

export function buildMonthlyData(activities) {
  const monthly = {};
  activities.forEach((a) => {
    const month = a.date.substring(0, 7);
    monthly[month] = (monthly[month] || 0) + a.km;
  });
  return Object.entries(monthly)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, km]) => ({ month, km: parseFloat(km.toFixed(2)) }));
}
