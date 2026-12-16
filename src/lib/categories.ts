import { q, one } from './db';
import { invalidateAll } from './cache';

export interface Category { id: number; key: string | null; name: string; color: string; sort: number; system: boolean }
export interface Place { id: number; name: string; lat: number; lon: number; radius_m: number; category_id: number | null }

/** Colours offered for new categories (validated categorical slots, dark mode). */
export const PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263', '#84b9f3', '#f2a77f', '#5fd4b8', '#f0c25a', '#f08fbf', '#6fd17d', '#c2b6f7', '#f4a0a1', '#1b64be', '#b4481a', '#00786a', '#9c6a00', '#b02f67', '#0a7d1c', '#6a4ce2', '#c03b3c', '#6ec4f2', '#2bc4c4', '#c7d93d', '#ff9f1c', '#d97be0', '#d9c9a3', '#8b6f5c', '#a6abb4'];

export async function getCategories(): Promise<Category[]> {
  return q<Category>('select id, key, name, color, sort, system from category order by sort, id');
}

export async function categoryByKey(key: string): Promise<Category> {
  return (await one<Category>('select id, key, name, color, sort, system from category where key = $1', [key]))!;
}

export async function findCategoryByName(name: string): Promise<Category | null> {
  return one<Category>('select id, key, name, color, sort, system from category where lower(name) = lower($1) or lower(key) = lower($1)', [name.trim()]);
}

export async function createCategory(name: string, color?: string): Promise<Category> {
  const used = new Set((await getCategories()).map((c) => c.color));
  const pick = color && /^#[0-9a-f]{6}$/i.test(color) ? color : PALETTE.find((c) => !used.has(c)) || PALETTE[PALETTE.length - 1];
  const r = await one<Category>(
    `insert into category (name, color, sort) values ($1, $2, (select coalesce(max(sort), 60) + 1 from category where not system))
     returning id, key, name, color, sort, system`,
    [name.trim().slice(0, 40), pick],
  );
  return r!;
}

export async function updateCategory(id: number, patch: { name?: string; color?: string }): Promise<void> {
  if (patch.name) await q('update category set name = $1 where id = $2', [patch.name.trim().slice(0, 40), id]);
  if (patch.color && /^#[0-9a-f]{6}$/i.test(patch.color)) await q('update category set color = $1 where id = $2', [patch.color, id]);
}

/** Deletes a user category; its places move to "Other places". */
export async function deleteCategory(id: number): Promise<void> {
  const c = await one<Category>('select * from category where id = $1', [id]);
  if (!c || c.system || c.key === 'other') throw new Error('That category can’t be deleted.');
  const other = await categoryByKey('other');
  await q('update place set category_id = $1 where category_id = $2', [other.id, id]);
  await q('delete from category where id = $1', [id]);
  await invalidateAll();
}

export async function getPlaces(): Promise<Place[]> {
  const rows = await q<Place>('select id, name, lat, lon, radius_m, category_id from place order by name');
  return rows.map((r) => ({ ...r, radius_m: Number(r.radius_m) }));
}

export async function savePlace(p: { id?: number; name: string; lat: number; lon: number; radius_m?: number; category_id: number }): Promise<Place[]> {
  const radius = Math.min(2000, Math.max(30, Number(p.radius_m) || 120));
  const cat = await one<Category>('select * from category where id = $1', [p.category_id]);
  if (!cat || cat.system) throw new Error('Pick a place category.');
  const kind = cat.key === 'home' || cat.key === 'work' ? cat.key : 'other';
  if (p.id) {
    await q('update place set name=$1, lat=$2, lon=$3, radius_m=$4, category_id=$5, kind=$6 where id=$7', [p.name.trim(), p.lat, p.lon, radius, cat.id, kind, p.id]);
  } else {
    await q('insert into place (name, lat, lon, radius_m, category_id, kind) values ($1,$2,$3,$4,$5,$6)', [p.name.trim(), p.lat, p.lon, radius, cat.id, kind]);
  }
  await invalidateAll();
  return getPlaces();
}

export async function deletePlace(id: number): Promise<Place[]> {
  await q('delete from place where id = $1', [id]);
  await invalidateAll();
  return getPlaces();
}
