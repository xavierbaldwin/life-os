'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import TopBar from './TopBar';
import Ribbon from './Ribbon';
import Breakdown from './Breakdown';
import { StackedBars } from './charts';
import TagDialog, { type TagTarget } from './TagDialog';
import type { TimeRange } from '@/lib/timeuse';
import { api, catIndex, fmtDur, fmtHours, fmtNum, shortDate } from './ui';

const RANGES = [7, 14, 30, 90];
type Which = 'all' | 'weekdays' | 'weekends';

const dow = (date: string) => new Date(date + 'T12:00:00Z').getUTCDay();
const weekdayShort = (date: string) => new Intl.DateTimeFormat('en-CA', { weekday: 'short', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));

export default function TimeView() {
  const [days, setDays] = useState(14);
  const [which, setWhich] = useState<Which>('all');
  const [t, setT] = useState<TimeRange | null>(null);
  const [err, setErr] = useState('');
  const [focus, setFocus] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [tag, setTag] = useState<TagTarget | null>(null);

  const load = useCallback(() => {
    api<TimeRange>(`/api/data/time?days=${days}`).then((r) => { setT(r); setErr(''); }).catch((e) => setErr(e.message));
  }, [days]);
  useEffect(() => { setT(null); load(); }, [load]);

  const ix = useMemo(() => catIndex(t?.categories ?? []), [t]);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const active = focus ?? hover;

  const view = useMemo(() => {
    if (!t) return null;
    const sel = t.days.filter((d) => which === 'all' || (which === 'weekends' ? [0, 6].includes(dow(d.date)) : ![0, 6].includes(dow(d.date))));
    // averages only count days with real data (6h+ tracked), so days before setup don't drag them down
    const unknownId = ix.byKey.get('unknown')?.id;
    const trackedMins = (d: (typeof sel)[number]) => Object.entries(d.totals).filter(([id]) => Number(id) !== unknownId).reduce((a, [, m]) => a + m, 0);
    const counted = sel.filter((d) => trackedMins(d) >= 360);
    const base = counted.length ? counted : sel;
    const sum: Record<string, number> = {};
    for (const d of base) for (const [id, m] of Object.entries(d.totals)) sum[id] = (sum[id] || 0) + m;
    const n = Math.max(1, base.length);
    const rows = Object.entries(sum).filter(([, m]) => m > 0)
      .map(([id, m]) => { const c = ix.get(id); return { id: c.id, name: c.name, color: c.color, minutes: m / n, key: c.key }; })
      .sort((a, b) => (a.key === 'unknown' ? 1 : 0) - (b.key === 'unknown' ? 1 : 0) || b.minutes - a.minutes);
    const avg = (key: string) => { const c = ix.byKey.get(key); return c ? (sum[c.id] || 0) / n : 0; };
    const unknown = avg('unknown');
    return {
      sel, rows, n, skipped: sel.length - base.length,
      sleep: avg('sleep'), work: avg('work'), unknown,
      untagged: avg('elsewhere'),
      drive: sel.reduce((a, d) => a + d.driving_km, 0), walk: sel.reduce((a, d) => a + d.walking_km, 0),
    };
  }, [t, which, ix]);

  const keys = useMemo(() => (view?.rows ?? []).filter((r) => r.key !== 'unknown' && (active == null || r.id === active)).map((r) => ({ key: String(r.id), label: r.name, color: r.color })), [view, active]);

  return (
    <>
      <TopBar />
      <main className="shell">
        <div className="page-head">
          <h1 className="page-title">Time</h1>
          <span className="page-sub hide-sm">What your days are spent on</span>
          <div className="spacer" />
          <div className="seg" role="group" aria-label="Days">
            {(['all', 'weekdays', 'weekends'] as Which[]).map((w) => <button key={w} className={w === which ? 'on' : ''} onClick={() => setWhich(w)} style={{ textTransform: 'capitalize' }}>{w}</button>)}
          </div>
          <div className="seg" role="group" aria-label="Range">
            {RANGES.map((r) => <button key={r} className={r === days ? 'on' : ''} onClick={() => setDays(r)}>{r}d</button>)}
          </div>
        </div>
        {err && <div className="notice err">{err}</div>}
        {!t && !err && <div className="skeleton" style={{ height: 640 }} />}

        {t && view && (
          <div className="grid" style={{ gap: 14 }}>
            <section className="card" style={{ padding: 20 }}>
              <div className="card-head">
                <h2 className="hero-title" style={{ margin: 0 }}>Average day · last {days} days{which !== 'all' ? ` · ${which}` : ''}</h2>
                <span className="card-meta">{view.n} tracked day{view.n === 1 ? '' : 's'}{view.skipped ? ` (${view.skipped} without data left out)` : ''} · click a row to focus it</span>
              </div>
              <div className="grid grid-main" style={{ alignItems: 'start' }}>
                <Breakdown rows={view.rows} total={1440} hovered={active} onHover={setHover} onSelect={(id) => setFocus(focus === id ? null : id)} />
                <div className="mini-grid">
                  <div className="mini"><div className="mini-lbl">Sleep / night</div><div className="mini-val">{fmtDur(view.sleep)}</div></div>
                  <div className="mini"><div className="mini-lbl">Work / day</div><div className="mini-val">{fmtDur(view.work)}</div><div className="faint" style={{ fontSize: 12 }}>incl. days off</div></div>
                  <div className="mini"><div className="mini-lbl">Driven</div><div className="mini-val">{fmtNum(view.drive)} km</div><div className="faint" style={{ fontSize: 12 }}>{fmtNum(view.walk, 1)} km walked</div></div>
                  <div className="mini"><div className="mini-lbl">Unlabelled / day</div><div className="mini-val">{fmtDur(view.untagged)}</div><div className="faint" style={{ fontSize: 12 }}>tag spots below</div></div>
                </div>
              </div>
              {focus != null && <div style={{ marginTop: 10 }}><button className="btn btn-ghost" onClick={() => setFocus(null)}>Showing {ix.get(focus).name} only · clear</button></div>}
            </section>

            <section className="card">
              <div className="card-head"><h2 className="card-title">Day by day</h2><span className="card-meta">{active != null ? `${ix.get(active).name} hours on the right` : 'tracked hours on the right'}</span></div>
              <div className="dg-axis"><span /><div><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span></div><span /></div>
              <div className="daygrid" style={{ marginTop: 4 }}>
                {[...view.sel].reverse().map((d) => {
                  const right = active != null ? d.totals[active] || 0 : Object.entries(d.totals).filter(([id]) => ix.get(id).key !== 'unknown').reduce((a, [, m]) => a + m, 0);
                  return (
                    <div key={d.date} className="dg-row">
                      <Link href={`/day/${d.date}`}>{weekdayShort(d.date)} {shortDate(d.date)}</Link>
                      <Ribbon height={days > 30 ? 10 : 18} radius={4} showHours={false} dayStart={d.dayStart} dayEnd={d.dayEnd} tz={tz}
                        segments={d.ribbon.map(([cid, s, e, pid]) => {
                          const c = ix.get(cid);
                          const place = pid != null ? t.places.find((p) => p.id === pid)?.name : undefined;
                          return { start: s, end: e, color: c.color, title: place || c.name, sub: place ? c.name : undefined };
                        })}
                        isDim={active != null ? (i) => d.ribbon[i]?.[0] !== active : undefined} />
                      <span className="tnum">{right ? fmtHours(right / 60) : '–'}</span>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="card">
              <div className="card-head"><h2 className="card-title">Hours per day</h2></div>
              <StackedBars keys={keys} height={220} yMax={24} xLabel={shortDate} tipFmt={(v) => fmtHours(v)} yFmt={(v) => `${Math.round(v)}h`}
                data={view.sel.map((d) => ({ x: d.date, parts: Object.fromEntries(Object.entries(d.totals).map(([id, m]) => [id, m / 60])) }))} />
            </section>

            <section className="grid grid-2">
              <div className="card">
                <div className="card-head"><h2 className="card-title">Top places</h2><span className="card-meta">last {days} days</span></div>
                {t.placeUse.length === 0 ? <div className="stat-empty">Tag places to see them here.</div> : (
                  <Breakdown total={t.placeUse.reduce((a, p) => a + p.minutes, 0)}
                    rows={t.placeUse.slice(0, 10).map((p) => ({ id: p.placeId, name: p.name, color: ix.get(p.categoryId).color, minutes: p.minutes, sub: `${p.visits}×` }))} />
                )}
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Untagged spots</h2><span className="card-meta">where you spend time without a label</span></div>
                {t.suggestions.length === 0 ? <div className="stat-empty">Nothing yet. Stops of 10+ min that aren’t tagged show up here.</div> : (
                  <table className="table"><tbody>
                    {t.suggestions.map((s) => (
                      <tr key={`${s.lat},${s.lon}`}>
                        <td>{s.name || `${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}`}<div className="faint" style={{ fontSize: 12 }}>{s.visits} visit{s.visits > 1 ? 's' : ''} over {s.days} day{s.days > 1 ? 's' : ''}</div></td>
                        <td className="num tnum">{fmtDur(s.minutes)}</td>
                        <td className="num"><button className="btn tag-btn" onClick={() => setTag({ name: s.name?.split(',')[0] || '', lat: s.lat, lon: s.lon })}>Tag</button></td>
                      </tr>
                    ))}
                  </tbody></table>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
      {t && <TagDialog target={tag} categories={t.categories} onClose={() => setTag(null)} onSaved={load} />}
    </>
  );
}
