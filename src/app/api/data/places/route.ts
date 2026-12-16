import { getPlaces, savePlace, deletePlace } from '@/lib/categories';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await getPlaces());
}

export async function POST(req: Request) {
  const b = await req.json();
  const name = String(b.name || '').trim();
  const lat = Number(b.lat), lon = Number(b.lon);
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon) || !b.category_id) return Response.json({ error: 'name, category, lat, lon required' }, { status: 400 });
  try {
    return Response.json(await savePlace({ id: b.id ? Number(b.id) : undefined, name, lat, lon, radius_m: Number(b.radius_m), category_id: Number(b.category_id) }));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  return Response.json(await deletePlace(Number(new URL(req.url).searchParams.get('id'))));
}
