// api/strava-webhook.js – Strava Webhook Events → Telegram alerts
//
// GET  ?hub.mode=subscribe&hub.challenge=…&hub.verify_token=…  → Strava subscription handshake
// GET  ?test=1&key=<STRAVA_WEBHOOK_VERIFY_TOKEN>                 → sends a Telegram test message
// GET  ?test=1&key=…&activity_id=<id>&owner_id=<athleteId>       → runs the full alert pipeline for an existing activity
// POST (from Strava)                                             → new activity → Telegram notification
import { waitUntil } from '@vercel/functions';
import { getRedis, getAccessToken, getActivity, isRide } from '../lib/strava.js';
import { sendTelegram, escapeHtml } from '../lib/telegram.js';

const DEDUPE_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

export default async function handler(req, res) {
  if (req.method === 'GET') return handleGet(req, res);
  if (req.method === 'POST') return handlePost(req, res);
  res.setHeader('Allow', 'GET, POST');
  return res.status(405).end();
}

// ---------- GET: handshake + manual tests ----------

async function handleGet(req, res) {
  const q = req.query;
  const verifyToken = process.env.STRAVA_WEBHOOK_VERIFY_TOKEN;

  // Strava subscription validation
  if (q['hub.mode'] === 'subscribe') {
    if (!verifyToken || q['hub.verify_token'] !== verifyToken) {
      return res.status(403).json({ error: 'verify_token mismatch' });
    }
    return res.status(200).json({ 'hub.challenge': q['hub.challenge'] });
  }

  // Manual test trigger (protected by the same verify token)
  if (q.test) {
    if (!verifyToken || q.key !== verifyToken) {
      return res.status(403).json({ error: 'invalid key' });
    }
    try {
      if (q.activity_id && q.owner_id) {
        const result = await processActivity(q.owner_id, q.activity_id, { force: true });
        return res.status(200).json({ ok: true, result });
      }
      await sendTelegram('✅ <b>Strava Duel</b>: Telegram-Verbindung steht.');
      return res.status(200).json({ ok: true, result: 'test message sent' });
    } catch (err) {
      console.error('Webhook test error:', err);
      return res.status(500).json({ ok: false, error: err.message });
    }
  }

  return res.status(400).json({ error: 'unsupported request' });
}

// ---------- POST: events from Strava ----------

async function handlePost(req, res) {
  const event = typeof req.body === 'string' ? safeJson(req.body) : req.body;

  // Strava expects a 200 within 2 seconds – acknowledge first, work afterwards.
  res.status(200).json({ received: true });

  if (!event) return;
  waitUntil(
    handleEvent(event).catch(err => console.error('Webhook event error:', err, event))
  );
}

async function handleEvent(event) {
  const ownerId = String(event.owner_id);

  // Athlete revoked access to the app → worth knowing, the duel stops working.
  if (event.object_type === 'athlete' && event.updates?.authorized === 'false') {
    const redis = getRedis();
    const athlete = await redis.hgetall(`athlete:${ownerId}`);
    const name = athlete?.name || `Athlet ${ownerId}`;
    await sendTelegram(
      `⚠️ <b>${escapeHtml(name)}</b> hat der Strava-Duel-App den Zugriff entzogen.`
    );
    return;
  }

  if (event.object_type !== 'activity' || event.aspect_type !== 'create') return;

  const watched = await getWatchedAthleteIds();
  if (!watched.has(ownerId)) return;

  const result = await processActivity(ownerId, event.object_id);
  console.log('Webhook processed', { ownerId, activityId: event.object_id, result });
}

// ---------- Core ----------

async function processActivity(ownerId, activityId, { force = false } = {}) {
  const redis = getRedis();
  const dedupeKey = `notified:${activityId}`;

  if (!force) {
    // Strava may deliver the same event more than once.
    const firstTime = await redis.set(dedupeKey, '1', { nx: true, ex: DEDUPE_TTL_SECONDS });
    if (!firstTime) return 'duplicate – skipped';
  }

  try {
    const token = await getAccessToken(redis, ownerId);
    if (!token) throw new Error(`No valid token for athlete ${ownerId}`);

    const activity = await getActivity(token, activityId);
    if (!isRide(activity)) return `not a ride (${activity.sport_type}) – skipped`;

    const athlete = await redis.hgetall(`athlete:${ownerId}`);
    const name = athlete?.name || 'Dein Duel-Gegner';

    await sendTelegram(formatMessage(name, activity), {
      buttonText: 'Auf Strava ansehen',
      buttonUrl: `https://www.strava.com/activities/${activityId}`,
    });
    return 'notification sent';
  } catch (err) {
    // Allow a retry by Strava (or a manual test) if something failed.
    if (!force) await redis.del(dedupeKey);
    throw err;
  }
}

async function getWatchedAthleteIds() {
  const fromEnv = (process.env.ALERT_ATHLETE_IDS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (fromEnv.length) return new Set(fromEnv);

  // Fallback: all duel players
  const redis = getRedis();
  const ids = await Promise.all([redis.get('player1_id'), redis.get('player2_id')]);
  return new Set(ids.filter(Boolean).map(String));
}

// ---------- Formatting ----------

const fmt1 = n => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt0 = n => n.toLocaleString('de-DE', { maximumFractionDigits: 0 });

function formatDuration(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')} h` : `${m} min`;
}

export function formatMessage(name, a) {
  const km = (a.distance || 0) / 1000;
  const elev = a.total_elevation_gain || 0;
  const speed = (a.average_speed || 0) * 3.6;
  const virtual = a.sport_type === 'VirtualRide' || a.type === 'VirtualRide';
  const icon = virtual ? '🖥️' : '🚴';

  const lines = [
    `${icon} <b>${escapeHtml(name)}</b> hat eine neue Fahrt hochgeladen`,
    `<i>${escapeHtml(a.name || 'Ride')}</i>`,
    '',
    `📏 ${fmt1(km)} km   ⛰️ ${fmt0(elev)} hm`,
    `⏱️ ${formatDuration(a.moving_time || 0)}   ⚡ ${fmt1(speed)} km/h`,
  ];
  if (a.average_watts) {
    lines.push(`🔋 Ø ${fmt0(a.average_watts)} W${a.device_watts ? '' : ' (geschätzt)'}`);
  }
  // Fahrtdatum zeigen; liegt es vor dem Upload-Tag, deutlich als nachträglich markieren.
  try {
    const rideDate = String(a.start_date_local || '').slice(0, 10); // YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(rideDate)) {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const pretty = `${rideDate.slice(8)}.${rideDate.slice(5, 7)}.`;
      lines.push(rideDate === today ? `📅 Fahrt von heute (${pretty})` : `⚠️ <b>Nachträglich hochgeladen:</b> Fahrt vom ${pretty}`);
    }
  } catch { /* Datum ist nur Zusatzinfo */ }
  return lines.join('\n');
}

function safeJson(str) {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}
