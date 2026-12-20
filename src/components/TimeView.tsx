'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import TopBar from './TopBar';
import Ribbon from './Ribbon';
import Breakdown from './Breakdown';
import PeriodNav, { type Period } from './PeriodNav';
import TypicalDay from './TypicalDay';
import TimeMap from './TimeMap';
import { StackedBars } from './charts';
import TagDialog, { type TagTarget } from './TagDialog';
import type { TimeSpan, TimeDay } from '@/lib/timeuse';
import { api, catIndex, fmtDur, fmtHours, fmtNum, shortDate } from './ui';

type Which = 'all' | 'work' | 'off';
const TRACKED_MIN = 360;
const weekdayShort = (date: string) => new Intl.DateTimeFormat('en-CA', { weekday: 'short', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
const monday = (date: string) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const totalH = (m: number) => (m >= 6000 ? `${fmtNum(m / 60)}h` : fmtDur(m));

export default function TimeView() {
  const [period, setPeriod] = useState<Period>('week');
  const [anchor, setAnchor] = useState<string | null>(null);
  const [which, setWhich] = useState<Which>('all');
  const [t, setT] = useState<TimeSpan | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [focus, setFocus] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [tag, setTag] = useState<TagTarget | null>(null);
  const [allPlaces, setAllPlaces] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api<TimeSpan>(`/api/data/time?period=${period}${anchor ? `&anchor=${anchor}` : ''}`)
      .then((r) => { setT(r); setErr(''); }).catch((e) => setErr(e.message)).finally(() => setLoading(false));
  }, [period, anchor]);
  useEffect(() => { load(); }, [load]);

  const ix = useMemo(() => catIndex(t?.categories ?? []), [t]);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const active = focus ?? hover;
  const workCat = ix.byKey.get('work');
  const sleepCat = ix.byKey.get('sleep');

  const view = useMemo(() => {
    if (!t) return null;
    const pass = (d: TimeDay) => which === 'all' || (which === 'work' ? d.workday : !d.workday);
    const shown = t.days.filter((d) => which === 'all' || (pass(d) && d.tracked >= TRACKED_MIN));
    const counted = t.days.filter((d) => d.tracked >= TRACKED_MIN && pass(d));
    const sum: Record<string, number> = {};
    for (const d of counted) for (const [id, m] of Object.entries(d.totals)) sum[id] = (sum[id] || 0) + m;
    const n = Math.max(1, counted.length);
    const rows = Object.entries(sum).filter(([, m]) => m > 0)
      .map(([id, m]) => { const c = ix.get(id); return { id: c.id, name: c.name, color: c.color, minutes: m / n, total: m, key: c.key }; })
      .sort((a, b) => (a.key === 'unknown' ? 1 : 0) - (b.key === 'unknown' ? 1 : 0) || b.minutes - a.minutes);
    const workDays = t.days.filter((d) => d.tracked >= TRACKED_MIN && d.workday);
    const offDays = t.days.filter((d) => d.tracked >= TRACKED_MIN && !d.workday);
    const workPerWorkday = workCat && workDays.length ? workDays.reduce((a, d) => a + (d.totals[workCat.id] || 0), 0) / workDays.length : 0;

    // weekly / monthly buckets for long periods (recomputed here so the work/off filter applies)
    const unit = t.bucketUnit;
    const groups = new Map<string, TimeDay[]>();
    for (const d of counted) {
      const key = unit === 'day' ? d.date : unit === 'week' ? monday(d.date) : d.date.slice(0, 7);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(d);
    }
    const buckets = [...groups].map(([key, ds]) => {
      const avg: Record<string, number> = {};
      for (const d of ds) for (const [id, m] of Object.entries(d.totals)) avg[id] = (avg[id] || 0) + m / ds.length / 60;
      return { key, days: ds.length, avg };
    });
    return {
      shown, counted, rows, n: counted.length, workDays: workDays.length, offDays: offDays.length, workPerWorkday,
      sleep: sleepCat ? (sum[sleepCat.id] || 0) / n : 0,
      drive: counted.reduce((a, d) => a + d.driving_km, 0), walk: counted.reduce((a, d) => a + d.walking_km, 0),
      buckets, unit,
    };
  }, [t, which, ix, workCat, sleepCat]);

  const keys = useMemo(() => (view?.rows ?? []).filter((r) => r.key !== 'unknown' && (active == null || r.id === active)).map((r) => ({ key: String(r.id), label: r.name, color: r.color })), [view, active]);
  const bucketLabel = (k: string) => (view?.unit === 'month' ? new Intl.DateTimeFormat('en-CA', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(k + '-01T12:00:00Z')) : shortDate(k));
  const whichLabel = which === 'all' ? 'all days' : which === 'work' ? 'work days' : 'days off';

  return (
    <>
      <TopBar />
      <main className="shell">
        <div className="page-head">
          <h1 className="page-title">Time</h1>
          <div className="spacer" />
          <PeriodNav period={period} label={t?.period === period ? t.label : undefined} prev={t?.prev} next={t?.next}
            onPeriod={(p) => { setPeriod(p); setAnchor(null); }} onAnchor={setAnchor} />
          <div className="seg" role="group" aria-label="Days">
            {([['all', 'All days'], ['work', 'Work days'], ['off', 'Days off']] as [Which, string][]).map(([w, l]) => <button key={w} className={w === which ? 'on' : ''} onClick={() => setWhich(w)}>{l}</button>)}
          </div>
        </div>
        {err && <div className="notice err">{err}</div>}
        {!t && !err && <div className="skeleton" style={{ height: 640 }} />}
        {t && loading && <div className="faint" style={{ marginBottom: 8 }}>Loading{period === 'all' || period === 'year' ? ' (long periods take a moment the first time)' : ''}…</div>}

        {t && view && (
          <div className="grid" style={{ gap: 14, opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
            <section className="card" style={{ padding: 20 }}>
              <div className="card-head">
                <h2 className="hero-title" style={{ margin: 0 }}>Average day · {t.label} · {whichLabel}</h2>
                <span className="card-meta">{view.n} day{view.n === 1 ? '' : 's'} with data · {view.workDays} work · {view.offDays} off · click a row to focus</span>
              </div>
              {view.n === 0 ? <div className="stat-empty">No days with enough data in this period.</div> : (
                <div className="grid grid-main" style={{ alignItems: 'start' }}>
                  <Breakdown rows={view.rows.map((r) => ({ ...r, sub: `${totalH(r.total)} total` }))} total={1440} hovered={active} onHover={setHover} onSelect={(id) => setFocus(focus === id ? null : id)} />
                  <div className="mini-grid">
                    <div className="mini"><div className="mini-lbl">Sleep / night</div><div className="mini-val">{fmtDur(view.sleep)}</div></div>
                    <div className="mini"><div className="mini-lbl">Work / work day</div><div className="mini-val">{fmtDur(view.workPerWorkday)}</div><div className="faint" style={{ fontSize: 12 }}>{view.workDays} work day{view.workDays === 1 ? '' : 's'}</div></div>
                    <div className="mini"><div className="mini-lbl">Driven</div><div className="mini-val">{fmtNum(view.drive)} km</div><div className="faint" style={{ fontSize: 12 }}>{fmtNum(view.walk, 1)} km walked</div></div>
                    <div className="mini"><div className="mini-lbl">Places</div><div className="mini-val">{t.placeUse.length}</div><div className="faint" style={{ fontSize: 12 }}>{t.suggestions.length} untagged spots</div></div>
                  </div>
                </div>
              )}
              {focus != null && <div style={{ marginTop: 10 }}><button className="btn btn-ghost" onClick={() => setFocus(null)}>Showing {ix.get(focus).name} only · clear</button></div>}
            </section>

            <TimeMap data={t.map} categories={t.categories} label={t.label} onTag={setTag} />

            <section className="card">
              <div className="card-head"><h2 className="card-title">Typical day</h2><span className="card-meta">share of {whichLabel} in each category, by time of day</span></div>
              <TypicalDay profile={t.profile[which]} categories={t.categories} slotMinutes={t.profile.slotMinutes} focus={active} />
            </section>

            {t.days.some((d) => d.ribbon) ? (
              <>
                <section className="card">
                  <div className="card-head"><h2 className="card-title">Day by day</h2><span className="card-meta">{active != null ? `${ix.get(active).name} hours on the right` : 'tracked hours on the right · dot = work day'}</span></div>
                  <div className="dg-axis"><span /><div><span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span></div><span /></div>
                  <div className="daygrid" style={{ marginTop: 4 }}>
                    {[...view.shown].reverse().map((d) => {
                      const right = active != null ? d.totals[active] || 0 : d.tracked;
                      return (
                        <div key={d.date} className="dg-row">
                          <Link href={`/day/${d.date}`}>{weekdayShort(d.date)} {shortDate(d.date)}{d.workday && <span className="dot" style={{ background: workCat?.color, width: 5, height: 5, marginLeft: 5, verticalAlign: 'middle' }} />}</Link>
                          <Ribbon height={view.shown.length > 31 ? 10 : 18} radius={4} showHours={false} dayStart={d.dayStart} dayEnd={d.dayEnd} tz={tz}
                            segments={(d.ribbon ?? []).map(([cid, s, e, pid]) => {
                              const c = ix.get(cid);
                              const place = pid != null ? t.places.find((p) => p.id === pid)?.name : undefined;
                              return { start: s, end: e, color: c.color, title: place || c.name, sub: place ? c.name : undefined };
                            })}
                            isDim={active != null ? (i) => d.ribbon?.[i]?.[0] !== active : undefined} />
                          <span className="tnum">{right ? fmtHours(right / 60) : '–'}</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
                <section className="card">
                  <div className="card-head"><h2 className="card-title">Hours per day</h2></div>
                  <StackedBars keys={keys} height={220} yMax={24} xLabel={shortDate} tipFmt={(v) => fmtHours(v)} yFmt={(v) => `${Math.round(v)}h`}
                    data={view.shown.map((d) => ({ x: d.date, parts: Object.fromEntries(Object.entries(d.totals).map(([id, m]) => [id, m / 60])) }))} />
                </section>
              </>
            ) : (
              <section className="card">
                <div className="card-head"><h2 className="card-title">Average day, {view.unit} by {view.unit}</h2><span className="card-meta">hours per day · {whichLabel}</span></div>
                <StackedBars keys={keys} height={260} yMax={24} xLabel={bucketLabel} tipFmt={(v) => fmtHours(v)} yFmt={(v) => `${Math.round(v)}h`}
                  data={view.buckets.map((b) => ({ x: b.key, parts: b.avg }))} />
              </section>
            )}

            <section className="grid grid-2">
              <div className="card">
                <div className="card-head"><h2 className="card-title">Top places</h2><span className="card-meta">{t.label}</span></div>
                {t.placeUse.length === 0 ? <div className="stat-empty">Tag places to see them here.</div> : (
                  <>
                    <div style={allPlaces && t.placeUse.length > 15 ? { maxHeight: 520, overflowY: 'auto' } : undefined}>
                      <Breakdown total={t.placeUse.reduce((a, p) => a + p.minutes, 0)}
                        rows={(allPlaces ? t.placeUse : t.placeUse.slice(0, 5)).map((p) => ({ id: p.placeId, name: p.name, color: ix.get(p.categoryId).color, minutes: p.minutes, sub: `${ix.get(p.categoryId).name} · ${p.visits}×` }))} />
                    </div>
                    {t.placeUse.length > 5 && (
                      <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={() => setAllPlaces(!allPlaces)}>
                        {allPlaces ? 'Show top 5' : `Show all ${t.placeUse.length} places`}
                      </button>
                    )}
                  </>
                )}
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Untagged spots</h2><span className="card-meta">where you spend time without a label</span></div>
                {t.suggestions.length === 0 ? <div className="stat-empty">Nothing here. Stops of 10+ min that aren’t tagged show up in this list.</div> : (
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
      {t && <TagDialog target={tag} categories={t.categories} places={t.places} onClose={() => setTag(null)} onSaved={load} />}
    </>
  );
}
