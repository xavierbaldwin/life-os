import { one, getKV } from '@/lib/db';
import { isConnected, redirectUri } from '@/lib/whoop';
import { env } from '@/lib/env';
import { getTrackingStart } from '@/lib/tracking';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [whoop, whoopSync, overland, counts] = await Promise.all([
    isConnected(),
    getKV('whoop_last_sync'),
    getKV('overland_last'),
    one<{ points: string; first: string | null; places: string }>(
      `select (select count(*) from location_point)::text points, (select min(ts) from location_point)::text first,
              (select count(*) from place)::text places`,
    ),
  ]);
  const ts = await getTrackingStart();
  const overlandEndpoint = `${env.appUrl}/api/overland`;
  return Response.json({
    appUrl: env.appUrl,
    tz: env.tz,
    trackingStart: ts ? new Date(ts).toISOString() : null,
    whoop: { connected: whoop, lastSync: whoopSync, redirectUri: redirectUri(), webhookUrl: `${env.appUrl}/api/whoop/webhook`, configured: !!(env.whoopClientId && env.whoopClientSecret) },
    overland: {
      last: overland,
      endpoint: overlandEndpoint,
      setupUrl: `overland://setup?url=${encodeURIComponent(overlandEndpoint)}&token=${encodeURIComponent(env.ingestToken)}&device_id=iphone`,
    },
    mcpUrl: `${env.appUrl}/api/mcp/${env.mcpSecret}`,
    counts: { points: Number(counts?.points || 0), firstPoint: counts?.first ?? null, places: Number(counts?.places || 0) },
  });
}
