import { q, one } from './db';

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'drink';
export const MEALS: Meal[] = ['breakfast', 'lunch', 'dinner', 'snack', 'drink'];

export interface FoodEntry {
  id: number;
  eaten_at: Date;
  description: string;
  meal: Meal | null;
  calories: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  source: string;
  confidence: 'label' | 'estimate' | null;
  notes: string | null;
}

export interface FoodInput {
  description: string;
  eaten_at: Date;
  meal?: Meal | null;
  calories?: number | null;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
  source?: string;
  confidence?: 'label' | 'estimate' | null;
  notes?: string | null;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : null;
};

/** Guess the meal slot from local hour if none given. */
export function mealFromHour(hour: number): Meal {
  if (hour >= 4 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 15) return 'lunch';
  if (hour >= 17 && hour < 22) return 'dinner';
  return 'snack';
}

export async function addFood(input: FoodInput): Promise<FoodEntry> {
  let calories = num(input.calories);
  const p = num(input.protein_g), c = num(input.carbs_g), f = num(input.fat_g);
  if (calories === null && (p !== null || c !== null || f !== null)) {
    calories = Math.round((p ?? 0) * 4 + (c ?? 0) * 4 + (f ?? 0) * 9);
  }
  const row = await one<FoodEntry>(
    `insert into food_entry (eaten_at, description, meal, calories, protein_g, carbs_g, fat_g, source, confidence, notes)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
    [input.eaten_at, input.description.trim(), input.meal ?? null, calories, p, c, f, input.source ?? 'claude', input.confidence ?? null, input.notes ?? null],
  );
  return row!;
}

export async function updateFood(id: number, patch: Partial<FoodInput>): Promise<FoodEntry | null> {
  const fields: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown) => { vals.push(v); fields.push(`${col} = $${vals.length}`); };
  if (patch.description !== undefined) set('description', patch.description);
  if (patch.eaten_at !== undefined) set('eaten_at', patch.eaten_at);
  if (patch.meal !== undefined) set('meal', patch.meal);
  if (patch.calories !== undefined) set('calories', num(patch.calories));
  if (patch.protein_g !== undefined) set('protein_g', num(patch.protein_g));
  if (patch.carbs_g !== undefined) set('carbs_g', num(patch.carbs_g));
  if (patch.fat_g !== undefined) set('fat_g', num(patch.fat_g));
  if (patch.confidence !== undefined) set('confidence', patch.confidence);
  if (patch.notes !== undefined) set('notes', patch.notes);
  if (!fields.length) return one<FoodEntry>('select * from food_entry where id = $1', [id]);
  vals.push(id);
  return one<FoodEntry>(`update food_entry set ${fields.join(', ')} where id = $${vals.length} returning *`, vals);
}

export async function deleteFood(id: number): Promise<boolean> {
  const r = await q('delete from food_entry where id = $1 returning id', [id]);
  return r.length > 0;
}

export async function foodBetween(start: Date, end: Date): Promise<FoodEntry[]> {
  return q<FoodEntry>('select * from food_entry where eaten_at >= $1 and eaten_at < $2 order by eaten_at', [start, end]);
}

export function totals(entries: FoodEntry[]) {
  const t = { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, count: entries.length };
  for (const e of entries) {
    t.calories += e.calories ?? 0;
    t.protein_g += e.protein_g ?? 0;
    t.carbs_g += e.carbs_g ?? 0;
    t.fat_g += e.fat_g ?? 0;
  }
  return { calories: Math.round(t.calories), protein_g: Math.round(t.protein_g), carbs_g: Math.round(t.carbs_g), fat_g: Math.round(t.fat_g), count: t.count };
}

// ---- presets ("the usual") ----
export interface Preset { id: number; name: string; description: string; calories: number | null; protein_g: number | null; carbs_g: number | null; fat_g: number | null; meal: Meal | null }

export async function listPresets(): Promise<Preset[]> {
  return q<Preset>('select * from food_preset order by name');
}

export async function findPreset(name: string): Promise<Preset | null> {
  return one<Preset>('select * from food_preset where lower(name) = lower($1)', [name.trim()]);
}

export async function savePreset(p: Omit<Preset, 'id'>): Promise<Preset> {
  const row = await one<Preset>(
    `insert into food_preset (name, description, calories, protein_g, carbs_g, fat_g, meal) values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (name) do update set description = excluded.description, calories = excluded.calories, protein_g = excluded.protein_g,
       carbs_g = excluded.carbs_g, fat_g = excluded.fat_g, meal = excluded.meal
     returning *`,
    [p.name.trim(), p.description, num(p.calories), num(p.protein_g), num(p.carbs_g), num(p.fat_g), p.meal ?? null],
  );
  return row!;
}

export async function deletePreset(name: string): Promise<boolean> {
  return (await q('delete from food_preset where lower(name) = lower($1) returning id', [name])).length > 0;
}
