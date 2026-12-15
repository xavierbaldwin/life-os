// Boot tasks: create tables, finish the WHOOP backfill if it never completed, then sync hourly.
import { ready, getKV, setKV } from './lib/db';
import { syncWhoop, isConnected } from './lib/whoop';

async function tick() {
  try {
    if (!(await isConnected())) return;
    if (!(await getKV('whoop_backfilled'))) {
      const r = await syncWhoop(90);
      await setKV('whoop_backfilled', r.at);
      console.log('[life-os] whoop 90-day backfill', r);
    } else {
      console.log('[life-os] whoop sync', await syncWhoop(3));
    }
  } catch (e) {
    console.error('[life-os] whoop sync failed', e);
  }
}

if (process.env.DATABASE_URL) {
  ready().then(() => console.log('[life-os] database ready')).catch((e) => console.error('[life-os] database init failed', e));
  setTimeout(tick, 30_000);
  setInterval(tick, 60 * 60_000);
}
