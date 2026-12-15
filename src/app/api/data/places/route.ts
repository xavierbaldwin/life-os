import { q } from '@/lib/db';
import { getPlaces } from '@/lib/day';
import { invalidateAll } from '@/lib/cache';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await getPlaces());
}

export async function POST(req: Request) {
  const b = await req.json();
  const name = String(b.name || '').trim();
  const kind = ['home', 'work', 'other'].includes(b.kind) ? b.kind : 'other';
  const lat = Number(b.lat), lon = Number(b.lon);
  const radius = Math.min(2000, Math.max(30, Number(b.radius_m) || 120));
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return Response.json({ error: 'name, lat, lon required' }, { status: 400 });
  if (b.id) {
    await q('update place set name=$1, kind=$2, lat=$3, lon=$4, radius_m=$5 where id=$6', [name, kind, lat, lon, radius, Number(b.id)]);
  } else {
    await q('insert into place (name, kind, lat, lon, radius_m) values ($1,$2,$3,$4,$5)', [name, kind, lat, lon, radius]);
  }
  await invalidateAll();
  return Response.json(await getPlaces());
}

export async function DELETE(req: Request) {
  const id = Number(new URL(req.url).searchParams.get('id'));
  await q('delete from place where id = $1', [id]);
  await invalidateAll();
  return Response.json(await getPlaces());
}
