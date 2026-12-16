// Minimal stateless MCP server (Streamable HTTP, JSON responses): lets Claude read your time use and tag places.
import { getDay } from './day';
import { getLastDays, getPeriod, getBodyPeriod } from './timeuse';
import { localDate, fmtTime, isDateStr } from './time';
import { one } from './db';
import { getCategories, findCategoryByName, createCategory, savePlace, getPlaces } from './categories';

const SERVER_INFO = { name: 'life-os', version: '2.0.0' };
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `Personal time-use tracker for one person (time zone ${process.env.TZ_LOCAL || 'America/Toronto'}).
Every minute of the day is bucketed into a category: Sleep (from WHOOP), tagged places (Home, Work, Gym, Social, custom ones),
Driving, Walking, Unlabelled stops, or No data. WHOOP recovery/sleep/strain is available too.
- "Where did my time go", "how much did I work this week": get_time.
- A specific day: get_day.
- "Tag where I am as X" or "that coffee shop is Social": tag_place (uses the latest GPS point unless lat/lon given).
Answer briefly with hours (e.g. 7h 40m), not raw minutes.`;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

const TOOLS = [
  {
    name: 'get_day',
    title: 'Day summary',
    description: 'One day: hours per category (sleep, work, home, driving…), each place visited with times, km driven/walked, and WHOOP recovery, sleep, strain and workouts.',
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, default today' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_time',
    title: 'Where the hours went',
    description: 'Hours per category for the last N days or a calendar period (this week, a month, a year, all time): totals, average day, work days vs days off, top places, and untagged stops worth tagging.',
    inputSchema: { type: 'object', properties: {
      days: { type: 'integer', minimum: 1, maximum: 400, description: 'last N days (default 7) — ignored if period is set' },
      period: { type: 'string', enum: ['week', 'month', 'year', 'all'], description: 'calendar period containing anchor' },
      anchor: { type: 'string', description: 'YYYY-MM-DD inside the period, default today' },
    } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_body',
    title: 'WHOOP trends',
    description: 'WHOOP for a period: daily recovery, HRV, resting HR, sleep, strain and steps, plus averages on work days vs days off (and the night/morning after).',
    inputSchema: { type: 'object', properties: {
      period: { type: 'string', enum: ['week', 'month', 'year', 'all'], description: 'default month' },
      anchor: { type: 'string', description: 'YYYY-MM-DD inside the period, default today' },
    } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_places',
    title: 'Places and categories',
    description: 'Tagged places with their categories, and the list of categories.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'tag_place',
    title: 'Tag a place',
    description: 'Save a named place under a category so time there is counted. Creates the category if it does not exist. Uses the latest GPS point unless lat/lon are given.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'e.g. "Goodlife Yonge & Eg"' },
        category: { type: 'string', description: 'e.g. Home, Work, Gym, Social, Food & drink, Other places, or a new one like "Studying"' },
        lat: { type: 'number' }, lon: { type: 'number' },
        radius_m: { type: 'number', description: 'default 120; use 200–300 for big sites' },
      },
      required: ['name', 'category'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
];

const hm = (min: number) => { const m = Math.round(min); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };

async function callTool(name: string, a: Json): Promise<{ text: string; data?: Json }> {
  switch (name) {
    case 'get_day': {
      const date = isDateStr(a.date) ? a.date : localDate();
      const d = await getDay(date);
      const cat = new Map(d.categories.map((c) => [String(c.id), c.name]));
      const w = d.whoop;
      const r0 = (n: number | null) => (n == null ? '–' : String(Math.round(n)));
      const buckets = Object.entries(d.activity.totals).filter(([, m]) => m > 0).sort((x, y) => y[1] - x[1]).map(([id, m]) => `${cat.get(id)} ${hm(m)}`);
      const lines = [
        `${date}${d.isToday ? ' (today, so far)' : ''}`,
        `Time: ${buckets.join(' · ')}`,
        `Moved: ${(d.activity.driving_m / 1000).toFixed(1)} km driving, ${(d.activity.walking_m / 1000).toFixed(1)} km walking`,
        `Timeline: ${d.activity.segments.filter((s) => s.end - s.start >= 10 * 60_000).map((s) => `${fmtTime(s.start)} ${s.label === 'sleep' ? 'Sleep' : s.placeName || cat.get(String(s.categoryId))} (${hm((s.end - s.start) / 60_000)})`).join('; ')}`,
        `WHOOP: recovery ${r0(w.recovery)}% · HRV ${w.hrv_ms ?? '–'} ms · RHR ${r0(w.resting_hr)} · strain ${w.strain ?? '–'}${w.sleep ? ` · slept ${w.sleep.asleep_h}h (${r0(w.sleep.performance_pct)}% perf)` : ''}`,
        ...w.workouts.map((x) => `Workout: ${x.sport} ${fmtTime(new Date(x.start))}, strain ${x.strain ?? '–'}`),
      ];
      return { text: lines.join('\n'), data: { date, totals_minutes: Object.fromEntries(Object.entries(d.activity.totals).map(([id, m]) => [cat.get(id), m])), stops: d.activity.stops, whoop: w } };
    }
    case 'get_time': {
      const t = ['week', 'month', 'year', 'all'].includes(a.period)
        ? await getPeriod(a.period, isDateStr(a.anchor) ? a.anchor : undefined)
        : await getLastDays(Math.max(1, Math.min(400, Number(a.days) || 7)));
      const cats = new Map(t.categories.map((c) => [String(c.id), c.name]));
      const tracked = t.days.filter((d) => d.tracked >= 360);
      const base = tracked.length ? tracked : t.days;
      const sum: Record<string, number> = {}, wk: Record<string, number> = {}, we: Record<string, number> = {};
      let nWk = 0, nWe = 0;
      for (const d of base) {
        const weekend = !d.workday;
        weekend ? nWe++ : nWk++;
        for (const [id, m] of Object.entries(d.totals)) {
          sum[id] = (sum[id] || 0) + m;
          if (weekend) we[id] = (we[id] || 0) + m; else wk[id] = (wk[id] || 0) + m;
        }
      }
      const rows = Object.entries(sum).sort((x, y) => y[1] - x[1])
        .map(([id, m]) => `${cats.get(id)}: ${hm(m)} total · ${hm(m / base.length)}/day · work days ${nWk ? hm((wk[id] || 0) / nWk) : '–'} · days off ${nWe ? hm((we[id] || 0) / nWe) : '–'}`);
      const top = t.placeUse.slice(0, 8).map((p) => `${p.name} ${hm(p.minutes)} (${p.visits} visits)`);
      const sugg = t.suggestions.slice(0, 5).map((s) => `${s.name || `${s.lat},${s.lon}`} ${hm(s.minutes)} over ${s.days} days (lat ${s.lat}, lon ${s.lon})`);
      return {
        text: [`${t.label}: ${base.length} days with enough data (${nWk} work days, ${nWe} days off; work day = 2h+ at Work)`, ...rows, `Top places: ${top.join('; ') || 'none'}`, `Untagged stops worth tagging: ${sugg.join('; ') || 'none'}`].join('\n'),
        data: { label: t.label, days: t.days.map((d) => ({ date: d.date, workday: d.workday, minutes: Object.fromEntries(Object.entries(d.totals).map(([id, m]) => [cats.get(id), m])) })), placeUse: t.placeUse, suggestions: t.suggestions },
      };
    }
    case 'get_body': {
      const p = ['week', 'month', 'year', 'all'].includes(a.period) ? a.period : 'month';
      const b = await getBodyPeriod(p, isDateStr(a.anchor) ? a.anchor : undefined);
      const rows = b.days.map((r) => [r.date, r.workday == null ? '?' : r.workday ? 'work' : 'off', r.recovery ?? '–', r.hrv_ms ?? '–', r.resting_hr ?? '–', r.sleep_h ?? '–', r.strain ?? '–', r.steps ?? '–'].join(' | '));
      const c = (x: typeof b.compare.work) => `${x.days} days · strain ${x.strain ?? '–'} · steps ${x.steps ?? '–'} · sleep that night ${x.sleepAfter ?? '–'}h · next-morning recovery ${x.recoveryAfter ?? '–'}% · HRV ${x.hrvAfter ?? '–'} · RHR ${x.rhrAfter ?? '–'}`;
      return {
        text: [b.label, `Work days: ${c(b.compare.work)}`, `Days off: ${c(b.compare.off)}`, 'date | day | recovery | hrv | rhr | sleep_h | strain | steps', ...rows].join('\n'),
        data: b,
      };
    }
    case 'list_places': {
      const [places, cats] = await Promise.all([getPlaces(), getCategories()]);
      const cn = new Map(cats.map((c) => [c.id, c.name]));
      return {
        text: [`Categories: ${cats.filter((c) => !c.system).map((c) => c.name).join(', ')}`, ...places.map((p) => `${p.name} — ${cn.get(p.category_id ?? -1) ?? 'Other places'} (${Math.round(p.radius_m)} m)`)].join('\n'),
        data: { places, categories: cats },
      };
    }
    case 'tag_place': {
      let lat = Number(a.lat), lon = Number(a.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        const p = await one<{ lat: number; lon: number }>('select lat, lon from location_point order by ts desc limit 1');
        if (!p) throw new Error('No GPS data yet; pass lat/lon.');
        lat = p.lat; lon = p.lon;
      }
      let cat = await findCategoryByName(String(a.category || 'Other places'));
      if (cat?.system) throw new Error(`"${cat.name}" is automatic; pick a place category.`);
      if (!cat) cat = await createCategory(String(a.category));
      await savePlace({ name: String(a.name), lat, lon, radius_m: Number(a.radius_m) || 120, category_id: cat.id });
      return { text: `Tagged "${a.name}" as ${cat.name} at ${lat.toFixed(5)}, ${lon.toFixed(5)}. Past days are recalculated.` };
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
        try {
          const out = await callTool(params?.name, params?.arguments || {});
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

export async function handleMcp(body: Json): Promise<[number, Json | null]> {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(handleOne))).filter((x) => x !== null);
    return out.length ? [200, out] : [202, null];
  }
  const out = await handleOne(body);
  return out ? [200, out] : [202, null];
}
