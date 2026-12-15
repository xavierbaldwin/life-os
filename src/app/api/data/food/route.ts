import { addFood, updateFood, deleteFood, MEALS, mealFromHour } from '@/lib/food';
import { parseLocalTime } from '@/lib/time';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const b = await req.json();
  if (!String(b.description || '').trim()) return Response.json({ error: 'description required' }, { status: 400 });
  const eaten_at = await parseLocalTime(b.eaten_at);
  const hour = Number(new Intl.DateTimeFormat('en-CA', { timeZone: env.tz, hour: 'numeric', hour12: false }).format(eaten_at)) % 24;
  const e = await addFood({
    description: b.description, eaten_at, meal: MEALS.includes(b.meal) ? b.meal : mealFromHour(hour),
    calories: b.calories, protein_g: b.protein_g, carbs_g: b.carbs_g, fat_g: b.fat_g,
    confidence: b.calories != null && b.calories !== '' ? 'label' : null, source: 'viewer',
  });
  return Response.json(e);
}

export async function PATCH(req: Request) {
  const b = await req.json();
  const patch = { ...b };
  delete patch.id;
  if (b.eaten_at) patch.eaten_at = await parseLocalTime(b.eaten_at);
  const e = await updateFood(Number(b.id), patch);
  return e ? Response.json(e) : Response.json({ error: 'not found' }, { status: 404 });
}

export async function DELETE(req: Request) {
  const id = Number(new URL(req.url).searchParams.get('id'));
  return Response.json({ ok: await deleteFood(id) });
}
