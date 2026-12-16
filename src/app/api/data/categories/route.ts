import { getCategories, createCategory, updateCategory, deleteCategory } from '@/lib/categories';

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
  // names and colours are resolved at display time, so cached days stay valid
  await updateCategory(Number(b.id), { name: b.name, color: b.color });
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
