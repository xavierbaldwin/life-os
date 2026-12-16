// Boot tasks: create tables, finish the WHOOP backfill if it never completed, sync hourly,
// and pre-compute past days in the background so Year / All-time views load fast.
import { ready, getKV, setKV } from './lib/db';
import { syncWhoop, isConnected } from './lib/whoop';
import { warmCache } from './lib/timeuse';
import { ensureTrackingStart } from './lib/tracking';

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

let warming = false;
async function warm() {
  if (warming) return;
  warming = true;
  try {
    const n = await warmCache(150);
    if (n) console.log(`[life-os] pre-computed ${n} days`);
  } catch (e) {
    console.error('[life-os] warm cache failed', e);
  } finally {
    warming = false;
  }
}

if (process.env.DATABASE_URL) {
  ready()
    .then(() => console.log('[life-os] database ready'))
    .then(() => ensureTrackingStart())
    .catch((e) => console.error('[life-os] database init failed', e));
  setTimeout(tick, 30_000);
  setInterval(tick, 60 * 60_000);
  setTimeout(warm, 60_000);
  setInterval(warm, 5 * 60_000);
}
