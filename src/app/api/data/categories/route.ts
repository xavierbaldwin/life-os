import { getCategories, createCategory, updateCategory, deleteCategory } from '@/lib/categories';
import { invalidateAll } from '@/lib/cache';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await getCategories());
}

export async function POST(req: Request) {
  const b = await req.json();
  const name = String(b.name || '').trim();
  if (!name) return Response.json({ error: 'name required' }, { status: 400 });
  const c = await createCategory(name, b.color);
  return Response.json({ created: c, categories: await getCategories() });
}

export async function PATCH(req: Request) {
  const b = await req.json();
  await updateCategory(Number(b.id), { name: b.name, color: b.color });
  await invalidateAll();
  return Response.json(await getCategories());
}

export async function DELETE(req: Request) {
  try {
    await deleteCategory(Number(new URL(req.url).searchParams.get('id')));
    return Response.json(await getCategories());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
