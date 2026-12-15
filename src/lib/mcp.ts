// Minimal stateless MCP server (Streamable HTTP, JSON responses) exposing food logging + read tools to Claude.
import { addFood, updateFood, deleteFood, foodBetween, totals, listPresets, findPreset, savePreset, MEALS, mealFromHour, type FoodEntry, type Meal } from './food';
import { getDay } from './day';
import { getTrends } from './trends';
import { dayBounds, localDate, parseLocalTime, fmtTime, isDateStr } from './time';
import { env } from './env';
import { one } from './db';
import { invalidateAll } from './cache';

const SERVER_INFO = { name: 'life-os', version: '1.0.0' };
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `Personal life tracker. Food, WHOOP, and GPS activity for one person (time zone ${process.env.TZ_LOCAL || 'America/Toronto'}).
- When the user says they ate or drank something, call log_food. One call per distinct item or meal they describe.
- If they don't give numbers, estimate calories, protein, carbs and fat from typical portions and set confidence "estimate". Numbers they give (labels, apps) are used exactly with confidence "label".
- "The usual", "my regular", or a saved name: call list_usuals first and pass preset.
- Leave eaten_at empty for "just now". Otherwise pass a local time like "12:30" or "2026-12-14T08:15".
- After logging, reply in one short line: what was logged and today's running total.`;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

const macroProps = {
  calories: { type: 'number', description: 'kcal' },
  protein_g: { type: 'number', description: 'grams of protein' },
  carbs_g: { type: 'number', description: 'grams of carbohydrate' },
  fat_g: { type: 'number', description: 'grams of fat' },
};

const TOOLS = [
  {
    name: 'log_food',
    title: 'Log food or drink',
    description: 'Log something the user ate or drank, with calories and macros (estimate them if not given).',
    inputSchema: {
      type: 'object',
      properties: {
        description: { type: 'string', description: 'What was eaten, with portion, e.g. "Chicken burrito bowl, large" or "Large double-double". Omit when using preset.' },
        ...macroProps,
        meal: { type: 'string', enum: MEALS, description: 'Optional; inferred from time if omitted' },
        eaten_at: { type: 'string', description: 'Local time ("12:30", "7:45pm", "2026-12-14T08:15") or ISO with offset. Omit for now.' },
        confidence: { type: 'string', enum: ['label', 'estimate'], description: '"label" if the user gave the numbers, otherwise "estimate"' },
        preset: { type: 'string', description: 'Name of a saved usual to use for description/macros' },
        servings: { type: 'number', description: 'Multiplier for a preset, default 1' },
        notes: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: 'update_food',
    title: 'Fix a food entry',
    description: 'Correct a logged entry (portion, macros, time). Get ids from list_food.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'integer' }, description: { type: 'string' }, ...macroProps, meal: { type: 'string', enum: MEALS }, eaten_at: { type: 'string' }, notes: { type: 'string' } },
      required: ['id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'delete_food',
    title: 'Delete a food entry',
    description: 'Remove a logged entry by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  },
  {
    name: 'list_food',
    title: 'List food for a day',
    description: 'Everything logged on a day with ids, times and macro totals.',
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, default today' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'save_usual',
    title: 'Save a usual',
    description: 'Save a named go-to item ("usual breakfast", "tims order") so it can be logged by name later.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, description: { type: 'string' }, ...macroProps, meal: { type: 'string', enum: MEALS } },
      required: ['name', 'description'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'list_usuals',
    title: 'List usuals',
    description: 'Saved go-to items with their macros.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_day',
    title: 'Day summary',
    description: 'One day: WHOOP recovery/sleep/strain/workouts, time at home/work/driving/walking/elsewhere, places visited, food totals.',
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, default today' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_trends',
    title: 'Trends',
    description: 'Daily rows for the last N days: recovery, HRV, RHR, sleep, strain, calories, macros, activity minutes, km driven/walked.',
    inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 120, description: 'default 14' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'tag_place',
    title: 'Tag a place',
    description: 'Save a named place (e.g. gym) so time there is labelled. Uses the latest GPS point unless lat/lon given.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' }, kind: { type: 'string', enum: ['home', 'work', 'other'] },
        lat: { type: 'number' }, lon: { type: 'number' }, radius_m: { type: 'number', description: 'default 120' },
      },
      required: ['name'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
];

const r0 = (n: number | null | undefined) => (n == null ? '–' : String(Math.round(n)));
const fmtEntry = (e: FoodEntry) =>
  `#${e.id} ${fmtTime(new Date(e.eaten_at))} ${e.meal ?? ''} — ${e.description}: ${r0(e.calories)} kcal · P ${r0(e.protein_g)} · C ${r0(e.carbs_g)} · F ${r0(e.fat_g)}${e.confidence === 'estimate' ? ' (est.)' : ''}`.replace(/\s+/g, ' ');
const fmtTotals = (t: ReturnType<typeof totals>) => `${t.calories} kcal · P ${t.protein_g}g · C ${t.carbs_g}g · F ${t.fat_g}g (${t.count} items)`;
const hm = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`;

async function dayTotals(date = localDate()) {
  const { start, end } = await dayBounds(date);
  const entries = await foodBetween(start, end);
  return { entries, totals: totals(entries) };
}

function localHour(d: Date): number {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: env.tz, hour: 'numeric', hour12: false }).format(d)) % 24;
}

async function callTool(name: string, a: Json): Promise<{ text: string; data?: Json }> {
  switch (name) {
    case 'log_food': {
      let input = { ...a };
      if (a.preset) {
        const p = await findPreset(a.preset);
        if (!p) {
          const all = await listPresets();
          throw new Error(`No usual named "${a.preset}". Saved: ${all.map((x) => x.name).join(', ') || 'none'}`);
        }
        const k = Number(a.servings) > 0 ? Number(a.servings) : 1;
        const scale = (v: number | null) => (v == null ? null : v * k);
        input = {
          ...input,
          description: k === 1 ? p.description : `${p.description} ×${k}`,
          calories: a.calories ?? scale(p.calories), protein_g: a.protein_g ?? scale(p.protein_g),
          carbs_g: a.carbs_g ?? scale(p.carbs_g), fat_g: a.fat_g ?? scale(p.fat_g), meal: a.meal ?? p.meal,
          confidence: a.confidence ?? 'label',
        };
      }
      if (!input.description && !a.preset) throw new Error('Give a description or a preset name.');
      const eaten_at = await parseLocalTime(input.eaten_at);
      const meal: Meal = MEALS.includes(input.meal) ? input.meal : mealFromHour(localHour(eaten_at));
      const e = await addFood({
        description: String(input.description || '').slice(0, 300) || 'Food',
        eaten_at, meal, calories: input.calories, protein_g: input.protein_g, carbs_g: input.carbs_g, fat_g: input.fat_g,
        confidence: input.confidence === 'label' ? 'label' : 'estimate', notes: input.notes ?? null, source: 'claude',
      });
      const day = await dayTotals(localDate(eaten_at));
      return { text: `Logged ${fmtEntry(e)}\nDay total: ${fmtTotals(day.totals)}`, data: { entry: e, day_totals: day.totals } };
    }
    case 'update_food': {
      const patch: Json = { ...a };
      delete patch.id;
      if (a.eaten_at) patch.eaten_at = await parseLocalTime(a.eaten_at);
      const e = await updateFood(Number(a.id), patch);
      if (!e) throw new Error(`No entry #${a.id}`);
      return { text: `Updated ${fmtEntry(e)}`, data: { entry: e } };
    }
    case 'delete_food': {
      const ok = await deleteFood(Number(a.id));
      if (!ok) throw new Error(`No entry #${a.id}`);
      return { text: `Deleted entry #${a.id}.` };
    }
    case 'list_food': {
      const date = isDateStr(a.date) ? a.date : localDate();
      const d = await dayTotals(date);
      const lines = d.entries.map(fmtEntry);
      return { text: `${date}\n${lines.join('\n') || 'Nothing logged.'}\nTotal: ${fmtTotals(d.totals)}`, data: { date, ...d } };
    }
    case 'save_usual': {
      const p = await savePreset({ name: a.name, description: a.description, calories: a.calories ?? null, protein_g: a.protein_g ?? null, carbs_g: a.carbs_g ?? null, fat_g: a.fat_g ?? null, meal: a.meal ?? null });
      return { text: `Saved usual "${p.name}": ${p.description} — ${r0(p.calories)} kcal · P ${r0(p.protein_g)} · C ${r0(p.carbs_g)} · F ${r0(p.fat_g)}`, data: p };
    }
    case 'list_usuals': {
      const all = await listPresets();
      return { text: all.map((p) => `${p.name}: ${p.description} — ${r0(p.calories)} kcal · P ${r0(p.protein_g)} · C ${r0(p.carbs_g)} · F ${r0(p.fat_g)}`).join('\n') || 'No usuals saved yet.', data: all };
    }
    case 'get_day': {
      const date = isDateStr(a.date) ? a.date : localDate();
      const d = await getDay(date);
      const w = d.whoop;
      const t = d.activity.totals;
      const lines = [
        `${date}${d.isToday ? ' (today, so far)' : ''}`,
        `WHOOP: recovery ${r0(w.recovery)}% · HRV ${w.hrv_ms ?? '–'} ms · RHR ${r0(w.resting_hr)} · strain ${w.strain ?? '–'}` +
          (w.sleep ? ` · slept ${w.sleep.asleep_h}h (${r0(w.sleep.performance_pct)}% perf)` : ''),
        ...w.workouts.map((x) => `Workout: ${x.sport} ${fmtTime(new Date(x.start))}, strain ${x.strain ?? '–'}, ${x.kcal ?? '–'} kcal`),
        `Time: work ${hm(t.work)} · home ${hm(t.home)} · driving ${hm(t.driving)} (${(d.activity.driving_m / 1000).toFixed(1)} km) · walking ${hm(t.walking)} (${(d.activity.walking_m / 1000).toFixed(1)} km) · elsewhere ${hm(t.elsewhere)}${t.unknown ? ` · no data ${hm(t.unknown)}` : ''}`,
        `Stops: ${d.activity.stops.map((s) => `${s.name || 'unnamed'} ${fmtTime(s.start)}–${fmtTime(s.end)}`).join('; ') || 'none'}`,
        `Food: ${fmtTotals(d.food.totals)}`,
        ...d.food.entries.map(fmtEntry),
      ];
      return { text: lines.join('\n'), data: { date, whoop: w, activity_minutes: t, driving_m: d.activity.driving_m, walking_m: d.activity.walking_m, stops: d.activity.stops, food: d.food } };
    }
    case 'get_trends': {
      const days = Math.max(1, Math.min(120, Number(a.days) || 14));
      const rows = await getTrends(days);
      const header = 'date | rec | hrv | rhr | sleep_h | strain | kcal | P | C | F | work_h | drive_km';
      const body = rows.map((r) => [r.date, r0(r.recovery), r.hrv_ms ?? '–', r0(r.resting_hr), r.sleep_h ?? '–', r.strain ?? '–', r.calories ?? '–', r.protein_g ?? '–', r.carbs_g ?? '–', r.fat_g ?? '–', r.activity ? (r.activity.work / 60).toFixed(1) : '–', r.driving_km ?? '–'].join(' | '));
      return { text: [header, ...body].join('\n'), data: rows };
    }
    case 'tag_place': {
      let lat = Number(a.lat), lon = Number(a.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        const p = await one<{ lat: number; lon: number }>('select lat, lon from location_point order by ts desc limit 1');
        if (!p) throw new Error('No GPS data yet; pass lat/lon.');
        lat = p.lat; lon = p.lon;
      }
      const kind = ['home', 'work', 'other'].includes(a.kind) ? a.kind : 'other';
      const r = await one<{ id: number }>('insert into place (name, kind, lat, lon, radius_m) values ($1,$2,$3,$4,$5) returning id', [a.name, kind, lat, lon, Number(a.radius_m) || 120]);
      await invalidateAll();
      return { text: `Tagged "${a.name}" (${kind}) at ${lat.toFixed(5)}, ${lon.toFixed(5)}.`, data: { id: r!.id } };
    }
  }
  throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
}

function rpcResult(id: Json, result: Json) { return { jsonrpc: '2.0', id, result }; }
function rpcError(id: Json, code: number, message: string) { return { jsonrpc: '2.0', id, error: { code, message } }; }

async function handleOne(msg: Json): Promise<Json | null> {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id ?? null, -32600, 'Invalid Request');
  const isNotification = msg.id === undefined || msg.id === null;
  const { method, params } = msg;
  try {
    switch (method) {
      case 'initialize': {
        const requested = params?.protocolVersion;
        return rpcResult(msg.id, {
          protocolVersion: SUPPORTED.includes(requested) ? requested : SUPPORTED[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping':
        return isNotification ? null : rpcResult(msg.id, {});
      case 'tools/list':
        return rpcResult(msg.id, { tools: TOOLS });
      case 'tools/call': {
        const name = params?.name;
        try {
          const out = await callTool(name, params?.arguments || {});
          return rpcResult(msg.id, {
            content: [{ type: 'text', text: out.text }],
            ...(out.data !== undefined ? { structuredContent: { result: JSON.parse(JSON.stringify(out.data)) } } : {}),
            isError: false,
          });
        } catch (e: Json) {
          if (e?.code === -32602) return rpcError(msg.id, -32602, e.message);
          return rpcResult(msg.id, { content: [{ type: 'text', text: `Error: ${e?.message || e}` }], isError: true });
        }
      }
      case 'resources/list': return rpcResult(msg.id, { resources: [] });
      case 'prompts/list': return rpcResult(msg.id, { prompts: [] });
      default:
        if (method.startsWith('notifications/')) return null;
        return isNotification ? null : rpcError(msg.id, -32601, `Method not found: ${method}`);
    }
  } catch (e: Json) {
    return isNotification ? null : rpcError(msg.id, -32603, e?.message || 'Internal error');
  }
}

/** Returns [httpStatus, body|null]. */
export async function handleMcp(body: Json): Promise<[number, Json | null]> {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(handleOne))).filter((x) => x !== null);
    return out.length ? [200, out] : [202, null];
  }
  const out = await handleOne(body);
  return out ? [200, out] : [202, null];
}

export { TOOLS };
