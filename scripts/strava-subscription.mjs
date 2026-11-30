#!/usr/bin/env node
// Manage the Strava webhook subscription (one per Strava API app).
//
// Usage:
//   STRAVA_CLIENT_ID=… STRAVA_CLIENT_SECRET=… node scripts/strava-subscription.mjs view
//   STRAVA_CLIENT_ID=… STRAVA_CLIENT_SECRET=… STRAVA_WEBHOOK_VERIFY_TOKEN=… \
//     node scripts/strava-subscription.mjs create https://<deine-app>.vercel.app/api/strava-webhook
//   STRAVA_CLIENT_ID=… STRAVA_CLIENT_SECRET=… node scripts/strava-subscription.mjs delete <subscription_id>

const API = 'https://www.strava.com/api/v3/push_subscriptions';
const { STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET, STRAVA_WEBHOOK_VERIFY_TOKEN } = process.env;
const [command, arg] = process.argv.slice(2);

if (!STRAVA_CLIENT_ID || !STRAVA_CLIENT_SECRET) {
  console.error('STRAVA_CLIENT_ID und STRAVA_CLIENT_SECRET müssen gesetzt sein.');
  process.exit(1);
}

const auth = new URLSearchParams({
  client_id: STRAVA_CLIENT_ID,
  client_secret: STRAVA_CLIENT_SECRET,
});

async function main() {
  switch (command) {
    case 'view': {
      const res = await fetch(`${API}?${auth}`);
      console.log(JSON.stringify(await res.json(), null, 2));
      break;
    }
    case 'create': {
      if (!arg) throw new Error('Callback-URL fehlt, z. B. https://strava-duel.vercel.app/api/strava-webhook');
      if (!STRAVA_WEBHOOK_VERIFY_TOKEN) throw new Error('STRAVA_WEBHOOK_VERIFY_TOKEN muss gesetzt sein.');
      const body = new URLSearchParams(auth);
      body.set('callback_url', arg);
      body.set('verify_token', STRAVA_WEBHOOK_VERIFY_TOKEN);
      const res = await fetch(API, { method: 'POST', body });
      const data = await res.json();
      console.log(JSON.stringify(data, null, 2));
      if (!res.ok) process.exit(1);
      console.log(`\n✅ Subscription aktiv (id ${data.id}).`);
      break;
    }
    case 'delete': {
      if (!arg) throw new Error('Subscription-ID fehlt (siehe "view").');
      const res = await fetch(`${API}/${arg}?${auth}`, { method: 'DELETE' });
      console.log(res.status === 204 ? '🗑️ Subscription gelöscht.' : await res.text());
      break;
    }
    default:
      console.log('Befehle: view | create <callback_url> | delete <subscription_id>');
  }
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
