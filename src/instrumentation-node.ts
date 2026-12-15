// Boot tasks: create tables, then sync WHOOP hourly.
import { ready } from './lib/db';
import { syncWhoop, isConnected } from './lib/whoop';

async function tick() {
  try {
    if (await isConnected()) console.log('[life-os] whoop sync', await syncWhoop(3));
  } catch (e) {
    console.error('[life-os] whoop sync failed', e);
  }
}

if (process.env.DATABASE_URL) {
  ready().then(() => console.log('[life-os] database ready')).catch((e) => console.error('[life-os] database init failed', e));
  setTimeout(tick, 30_000);
  setInterval(tick, 60 * 60_000);
}
