// Minimal stateless MCP server (Streamable HTTP, JSON responses): lets Claude read your time use and tag places.
import { getDay } from './day';
import { getLastDays, getPeriod, getBodyPeriod } from './timeuse';
import { localDate, fmtTime, isDateStr } from './time';
import { one, q, getKV } from './db';
import { dayBounds } from './time';
import { getCategories, findCategoryByName, createCategory, savePlace, getPlaces } from './categories';
import { getState, logWeek, addDaysOff, removeDayOff, setSchool, siteHours } from './apprentice';
import { summarize, STEPS, TOTAL_HRS, mondayOf, clockOf } from './apprentice-core';

const SERVER_INFO = { name: 'life-os', version: '2.0.0' };
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `Personal time-use tracker for one person (time zone ${process.env.TZ_LOCAL || 'America/Toronto'}).
Every minute of the day is bucketed into a category: Sleep (from WHOOP), tagged places (Home, Work, Gym, Social, custom ones),
Driving, Walking, Unlabelled stops, or No data. WHOOP recovery/sleep/strain is available too.
- "Where did my time go", "how much did I work this week": get_time.
- A specific day: get_day.
- "Tag where I am as X" or "that coffee shop is Social": tag_place (uses the latest GPS point unless lat/lon given).
- IBEW apprenticeship hours: get_hours (progress, countdown, projected dates); log_hours ("39.5 for Dec 14–18", "add an hour to last week"); day_off (vacation, sick days, shutdowns); set_school (booked trade school dates).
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
    name: 'gps_trace',
    title: 'GPS trace (troubleshooting)',
    description: 'Raw GPS points for a time window on one day, for troubleshooting missing or odd data: every point with time, accuracy, speed, motion and battery, how late it reached the server, which points the classifier ignores (accuracy worse than 150 m), gaps of 2+ minutes, and the GPS app\'s latest reported settings.',
    inputSchema: { type: 'object', properties: {
      date: { type: 'string', description: 'YYYY-MM-DD, default today' },
      from: { type: 'string', description: 'HH:MM local, default 00:00' },
      to: { type: 'string', description: 'HH:MM local, default 24:00' },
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
        radius_m: { type: 'number', description: 'default 120; 250–400 for a big site, 1,500–2,500 for an airport; max 5,000' },
      },
      required: ['name', 'category'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: 'get_hours',
    title: 'Apprenticeship hours',
    description: 'IBEW 353 apprenticeship hours: total logged plus live standard hours for unlogged weeks, current step to the next term, projected dates for every term to the 309A C of Q exam, trade school levels, next day off, recent weekly log with GPS time on site, and the current work-month log card.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'log_hours',
    title: 'Log apprenticeship hours',
    description: 'Set the actual hours worked in a Mon–Fri week (replaces that week; use add to add to it). Pass any date in the week. hours null removes the entry so the week falls back to the standard schedule.',
    inputSchema: { type: 'object', properties: {
      date: { type: 'string', description: 'YYYY-MM-DD, any day in the week' },
      hours: { type: ['number', 'null'], description: 'total hours for that week' },
      add: { type: 'number', description: 'hours to add to the week instead (e.g. 1 for an extra hour); a week not logged yet starts from its scheduled hours' },
      note: { type: 'string', description: 'e.g. "Payroll: 37.5 reg + 8.5 DT"' },
    }, required: ['date'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: 'day_off',
    title: 'Apprenticeship day off',
    description: 'Add or remove your own days off (vacation, sick, shutdown) so projections skip them. Stat holidays are already built in. Weekends in a range are skipped.',
    inputSchema: { type: 'object', properties: {
      from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD, default = from' },
      label: { type: 'string', description: 'e.g. Vacation' }, remove: { type: 'boolean' },
    }, required: ['from'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
  {
    name: 'set_school',
    title: 'Book trade school',
    description: 'Record booked trade school dates for a level (1–4) so projections use them; omit start/end to go back to the estimate.',
    inputSchema: { type: 'object', properties: { level: { type: 'integer', minimum: 1, maximum: 4 }, start: { type: 'string' }, end: { type: 'string' } }, required: ['level'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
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
    case 'gps_trace': {
      const date = isDateStr(a.date) ? a.date : localDate();
      const { start, end } = await dayBounds(date);
      const hm = (v: unknown, d: number) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : d; };
      const from = new Date(start.getTime() + hm(a.from, 0) * 60_000);
      const to = new Date(Math.min(end.getTime(), start.getTime() + hm(a.to, 24 * 60) * 60_000));
      const rows = await q<{ t: string; lat: number; lon: number; acc: number | null; spd: number | null; motion: string[]; bat: number | null; lag: number; src: string }>(
        `select (extract(epoch from ts) * 1000)::bigint t, lat, lon, accuracy_m acc, speed_mps spd, motion, battery bat,
                extract(epoch from received_at - ts)::int lag, source src
           from location_point where ts >= $1 and ts < $2 order by ts`, [from, to]);
      const before = await one<{ t: string }>(`select (extract(epoch from max(ts)) * 1000)::bigint t from location_point where ts < $1`, [from]);
      const after = await one<{ t: string }>(`select (extract(epoch from min(ts)) * 1000)::bigint t from location_point where ts >= $1`, [to]);
      const ov = await getKV<Record<string, unknown>>('overland_last');
      const tm = (ms: number) => fmtTime(new Date(ms));
      const gaps: string[] = [];
      let prev = before?.t ? Number(before.t) : from.getTime();
      for (const r of rows) { const t = Number(r.t); if (t - prev >= 120_000) gaps.push(`${tm(prev)} → ${tm(t)} (${Math.round((t - prev) / 60000)} min)`); prev = t; }
      const endT = after?.t ? Number(after.t) : to.getTime();
      if (endT - prev >= 120_000) gaps.push(`${tm(prev)} → ${after?.t ? tm(endT) : 'window end'} (${Math.round((endT - prev) / 60000)} min)`);
      const dropped = rows.filter((r) => r.acc != null && r.acc > 150).length;
      const shown = rows.length > 300 ? rows.filter((_, i) => i % Math.ceil(rows.length / 300) === 0) : rows;
      const lines = [
        `${date} ${tm(from.getTime())}–${tm(to.getTime())}: ${rows.length} points (${dropped} ignored for accuracy > 150 m)`,
        `Last point before window: ${before?.t ? tm(Number(before.t)) : 'none'} · first after: ${after?.t ? tm(Number(after.t)) : 'none'}`,
        gaps.length ? `Gaps of 2+ min: ${gaps.join('; ')}` : 'No gaps of 2+ min.',
        `GPS app latest batch: ${ov ? JSON.stringify(ov) : 'unknown'}`,
        rows.length > shown.length ? `Showing every ${Math.ceil(rows.length / 300)}th point:` : 'Points (time · lat,lon · accuracy · speed · motion · battery · reached server after):',
        ...shown.map((r) => `${tm(Number(r.t))} · ${r.lat.toFixed(5)},${r.lon.toFixed(5)} · ±${r.acc ?? '?'}m${r.acc != null && r.acc > 150 ? ' (ignored)' : ''} · ${r.spd != null ? `${Math.round(r.spd * 3.6)} km/h` : '–'} · ${r.motion?.join('+') || '–'} · ${r.bat != null ? Math.round(r.bat * 100) + '%' : '–'} · ${r.lag >= 120 ? `${Math.round(r.lag / 60)} min` : `${r.lag}s`}${r.src !== 'overland' ? ` · ${r.src}` : ''}`),
      ];
      return { text: lines.join('\n') };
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
    case 'get_hours': {
      const [st, site] = await Promise.all([getState(), siteHours().catch(() => ({} as Record<string, { hours: number; days: number }>))]);
      const s = summarize(st);
      const f1 = (n: number) => n.toLocaleString('en-CA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      const step = STEPS[s.step];
      const recent = s.weeks.filter((w) => w.status !== 'projected').slice(-6).map((w) =>
        `${w.week}: ${w.actual != null ? `${f1(w.actual)} logged` : `${f1(w.live ?? 0)} est. (not logged)`} / ${f1(w.scheduled)} scheduled${w.offs.length ? ` · off: ${w.offs.join(', ')}` : ''}${site[w.week] ? ` · GPS on site ${f1(site[w.week].hours)}h` : ''}${w.note ? ` · ${w.note}` : ''}`);
      const lines = [
        `Total ${f1(s.total)} hrs (${f1(s.logged)} logged + ${f1(s.estimated)} standard hrs in unlogged weeks, clocked live)`,
        `Now: ${step.name} — ${f1(s.inStep)} of ${(step.hi - step.lo).toLocaleString()} (${(s.pct * 100).toFixed(1)}%), ${f1(s.remaining)} to go, pay ${step.wage}`,
        s.target ? `Reaches ${step.to} ${s.target.date} at ${clockOf(s.target.min)} (hours accrue across the 7:00–2:45 shift) · ${s.target.workDays} work days left` : '',
        `Next day off: ${s.nextOff ? `${s.nextOff.label} ${s.nextOff.date}` : 'none'}`,
        `Road to 309A (${(Math.min(1, s.total / TOTAL_HRS) * 100).toFixed(1)}% of ${TOTAL_HRS.toLocaleString()}): ` + s.milestones.map((m) => `${STEPS[m.step].to} ${m.done ? 'done' : m.date ?? '–'}`).join(' · '),
        `Trade school: ` + s.school.map((b) => `L${b.level} ${b.start ?? '?'}–${b.end ?? '?'} (${b.booked ? 'booked' : 'estimated'})`).join(' · '),
        `Log card ${s.logCard.label} (${s.logCard.start} to ${s.logCard.end}): ${f1(s.logCard.hours)} hrs so far · send ${s.logCard.send}, due ${s.logCard.deadline}`,
        s.unloggedWeeks.length ? `Unlogged past weeks: ${s.unloggedWeeks.join(', ')}` : '',
        'Recent weeks:', ...recent,
      ].filter(Boolean);
      return { text: lines.join('\n'), data: { summary: { ...s, weeks: s.weeks.slice(-12) }, site } };
    }
    case 'log_hours': {
      if (!isDateStr(a.date)) throw new Error('date must be YYYY-MM-DD');
      let hours: number | null = a.hours === null ? null : Number(a.hours);
      if (a.add != null && Number.isFinite(Number(a.add))) {
        const st = await getState();
        const wk = mondayOf(a.date);
        const s = summarize(st);
        const existing = st.weeks.find((w) => w.week === wk)?.hours ?? s.weeks.find((w) => w.week === wk)?.scheduled ?? 37.5;
        hours = existing + Number(a.add);
      }
      if (hours !== null && !Number.isFinite(hours)) throw new Error('hours or add required');
      const week = await logWeek(a.date, hours, a.note);
      const s = summarize(await getState());
      return { text: `${hours == null ? 'Cleared' : `Logged ${hours} hrs for`} week of ${week}. Total now ${s.total.toFixed(1)} hrs; ${STEPS[s.step].to} projected ${s.target?.date ?? '–'}.` };
    }
    case 'day_off': {
      if (!isDateStr(a.from)) throw new Error('from must be YYYY-MM-DD');
      if (a.remove) {
        await removeDayOff(a.from);
        return { text: `Removed day off ${a.from}.` };
      }
      const days = await addDaysOff(a.from, isDateStr(a.to) ? a.to : a.from, String(a.label || 'Day off'));
      const s = summarize(await getState());
      return { text: `Added ${days.length} day(s) off (${days.join(', ')}). ${STEPS[s.step].to} now projected ${s.target?.date ?? '–'}.` };
    }
    case 'set_school': {
      await setSchool(Number(a.level), isDateStr(a.start) ? a.start : null, isDateStr(a.end) ? a.end : null);
      return { text: isDateStr(a.start) ? `Level ${a.level} booked ${a.start} to ${a.end}.` : `Level ${a.level} back to estimated dates.` };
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
