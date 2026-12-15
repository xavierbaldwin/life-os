import { one, getKV } from '@/lib/db';
import { isConnected, redirectUri } from '@/lib/whoop';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [whoop, whoopSync, overland, counts, presets] = await Promise.all([
    isConnected(),
    getKV('whoop_last_sync'),
    getKV('overland_last'),
    one<{ points: string; first: string | null; food: string }>(
      `select (select count(*) from location_point)::text points, (select min(ts) from location_point)::text first,
              (select count(*) from food_entry)::text food`,
    ),
    one<{ n: string }>('select count(*)::text n from food_preset'),
  ]);
  const overlandEndpoint = `${env.appUrl}/api/overland`;
  return Response.json({
    appUrl: env.appUrl,
    tz: env.tz,
    whoop: { connected: whoop, lastSync: whoopSync, redirectUri: redirectUri(), webhookUrl: `${env.appUrl}/api/whoop/webhook`, configured: !!(env.whoopClientId && env.whoopClientSecret) },
    overland: {
      last: overland,
      endpoint: overlandEndpoint,
      setupUrl: `overland://setup?url=${encodeURIComponent(overlandEndpoint)}&token=${encodeURIComponent(env.ingestToken)}&device_id=iphone`,
    },
    mcpUrl: `${env.appUrl}/api/mcp/${env.mcpSecret}`,
    counts: { points: Number(counts?.points || 0), firstPoint: counts?.first ?? null, food: Number(counts?.food || 0), usuals: Number(presets?.n || 0) },
  });
}
