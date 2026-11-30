// lib/strava.js – shared Strava helpers (not an API route)
import { Redis } from '@upstash/redis';

export function getRedis() {
  return new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
  });
}

// Returns a valid access token for an athlete stored in Redis, refreshing it if needed.
export async function getAccessToken(redis, athleteId) {
  const athlete = await redis.hgetall(`athlete:${athleteId}`);
  if (!athlete || !athlete.refresh_token) return null;

  const now = Math.floor(Date.now() / 1000);
  if (Number(athlete.expires_at) > now + 300) return athlete.access_token;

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
  if (!data.access_token) return null;

  await redis.hset(`athlete:${athleteId}`, {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at,
  });
  return data.access_token;
}

export async function getActivity(accessToken, activityId) {
  const response = await fetch(
    `https://www.strava.com/api/v3/activities/${activityId}?include_all_efforts=false`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!response.ok) {
    throw new Error(`Strava activity ${activityId}: HTTP ${response.status}`);
  }
  return response.json();
}

export const RIDE_TYPES = new Set([
  'Ride',
  'VirtualRide',
  'GravelRide',
  'MountainBikeRide',
  'EBikeRide',
  'EMountainBikeRide',
  'Velomobile',
  'Handcycle',
]);

export function isRide(activity) {
  return RIDE_TYPES.has(activity.sport_type) || RIDE_TYPES.has(activity.type);
}
