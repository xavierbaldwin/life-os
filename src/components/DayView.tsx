'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import TopBar from './TopBar';
import Ribbon, { type RibbonSeg } from './Ribbon';
import MapView, { type MapSeg } from './MapView';
import Breakdown from './Breakdown';
import TagDialog, { type TagTarget } from './TagDialog';
import type { DayPayload } from '@/lib/day';
import { addDays, api, catIndex, fmtClock, fmtDur, fmtHours, fmtKm, fmtNum, longDate, orderByTotal, recoveryStatus, todayIn } from './ui';

function RecoveryRing({ score, size = 52 }: { score: number | null; size?: number }) {
  const st = recoveryStatus(score);
  const r = size / 2 - 5, c = 2 * Math.PI * r;
  const f = score == null ? 0 : Math.max(0, Math.min(100, score)) / 100;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={6} />
      {score != null && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={st!.color} strokeWidth={6} strokeLinecap="round" strokeDasharray={`${c * f} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
    </svg>
  );
}

function StageBar({ s }: { s: NonNullable<DayPayload['whoop']['sleep']> }) {
  const parts = [
    { k: 'Awake', v: s.awake_h, c: '#5a5d63' },
    { k: 'Light', v: s.light_h, c: '#84b9f3' },
    { k: 'REM', v: s.rem_h, c: '#9887ef' },
    { k: 'Deep', v: s.deep_h, c: '#1b64be' },
  ];
  const tot = parts.reduce((a, p) => a + p.v, 0) || 1;
  return (
    <div>
      <div style={{ display: 'flex', gap: 2, height: 8, borderRadius: 4, overflow: 'hidden', marginTop: 10 }}>
        {parts.map((p) => p.v > 0 && <div key={p.k} title={`${p.k} ${fmtHours(p.v)}`} style={{ width: `${(p.v / tot) * 100}%`, background: p.c }} />)}
      </div>
      <div className="legend" style={{ marginTop: 8 }}>
        {parts.map((p) => <span key={p.k} className="legend-item" style={{ fontSize: 12 }}><span className="dot" style={{ background: p.c }} />{p.k} <b>{fmtHours(p.v)}</b></span>)}
      </div>
    </div>
  );
}

export default function DayView({ date }: { date: string }) {
  const router = useRouter();
  const [d, setD] = useState<DayPayload | null>(null);
  const [err, setErr] = useState('');
  const [hoverSeg, setHoverSeg] = useState<number | null>(null);
  const [hoverCat, setHoverCat] = useState<number | null>(null);
  const [updated, setUpdated] = useState(0);
  const [tag, setTag] = useState<TagTarget | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<DayPayload>(`/api/data/day?date=${date}`);
      setD(r); setErr(''); setUpdated(Date.now());
    } catch (e) { setErr((e as Error).message); }
  }, [date]);

  useEffect(() => { setD(null); load(); }, [load]);
  useEffect(() => {
    if (!d?.isToday) return;
    const id = setInterval(load, 120_000);
    const vis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', vis); };
  }, [d?.isToday, load]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || tag) return;
      if (e.key === 'ArrowLeft') router.push(`/day/${addDays(date, -1)}`);
      if (e.key === 'ArrowRight' && d && !d.isToday) router.push(`/day/${addDays(date, 1)}`);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [date, d, router, tag]);

  const ix = useMemo(() => catIndex(d?.categories ?? []), [d]);
  const tz = d?.tz;

  const segTitle = useCallback((s: DayPayload['activity']['segments'][number]) => {
    const c = ix.get(s.categoryId);
    if (s.label === 'sleep') return 'Sleep';
    if (s.label === 'place') return s.placeName || c.name;
    if (s.label === 'elsewhere') return s.placeName || 'Unlabelled stop';
    return c.name;
  }, [ix]);

  const ribbon: RibbonSeg[] = useMemo(() => (d?.activity.segments ?? []).map((s) => {
    const c = ix.get(s.categoryId);
    const title = segTitle(s);
    return { start: s.start, end: s.end, color: c.color, title, sub: title !== c.name ? c.name : undefined };
  }), [d, ix, segTitle]);

  const mapSegs: MapSeg[] = useMemo(() => (d?.activity.segments ?? []).map((s) => ({
    kind: s.label === 'driving' || s.label === 'walking' || (s.label === 'unknown' && s.coords.length > 1) ? 'line' : (s.label === 'place' || s.label === 'elsewhere') ? 'stop' : 'none',
    color: ix.get(s.categoryId).color, name: segTitle(s), start: s.start, end: s.end, lat: s.lat, lon: s.lon, coords: s.coords,
  })), [d, ix, segTitle]);

  const mapPlaces = useMemo(() => (d?.places ?? []).map((p) => ({ ...p, color: ix.get(p.category_id ?? -1).color })), [d, ix]);

  const elapsed = d ? (Math.min(Date.now(), Date.parse(d.end)) - Date.parse(d.start)) / 60_000 : 0;
  const rows = d ? orderByTotal(d.activity.totals, d.categories).map((c) => ({ id: c.id, name: c.name, color: c.color, minutes: d.activity.totals[c.id] })) : [];
  const tracked = rows.filter((r) => ix.get(r.id).key !== 'unknown').reduce((a, r) => a + r.minutes, 0);
  const hoverIdx = hoverSeg ?? null;
  const ribbonHover = hoverCat != null && d ? null : hoverIdx;

  const prev = addDays(date, -1);
  const next = addDays(date, 1);
  const w = d?.whoop;
  const rs = recoveryStatus(w?.recovery);

  return (
    <>
      <TopBar right={updated ? <span className="faint hide-sm" style={{ fontSize: 12 }}>Updated {fmtClock(updated)}</span> : null} />
      <main className="shell">
        <div className="page-head">
          <Link className="btn btn-icon" href={`/day/${prev}`} aria-label="Previous day">‹</Link>
          <h1 className="page-title">{d?.isToday ? 'Today' : longDate(date)}</h1>
          {d?.isToday && <span className="page-sub hide-sm">{longDate(date)}</span>}
          {d && !d.isToday && <Link className="btn btn-icon" href={`/day/${next}`} aria-label="Next day">›</Link>}
          <div className="spacer" />
          <input type="date" className="input" style={{ width: 'auto' }} value={date} max={todayIn(tz)} onChange={(e) => e.target.value && router.push(`/day/${e.target.value}`)} aria-label="Pick a date" />
          {d && !d.isToday && <Link className="btn" href="/">Today</Link>}
        </div>

        {err && <div className="notice err" style={{ marginBottom: 14 }}>Couldn’t load: {err}</div>}
        {!d && !err && <div className="grid" style={{ gap: 14 }}><div className="skeleton" style={{ height: 300 }} /><div className="skeleton" style={{ height: 520 }} /></div>}

        {d && w && (
          <div className="grid" style={{ gap: 14 }}>
            {/* ---- hero: where the hours went ---- */}
            <section className="card" style={{ padding: 20 }}>
              <div className="card-head">
                <h2 className="hero-title" style={{ margin: 0 }}>Where {d.isToday ? 'today is going' : 'the day went'}</h2>
                <span className="card-meta">{fmtDur(tracked)} tracked{d.isToday ? ` of ${fmtDur(elapsed)} so far` : ''} · {fmtKm(d.activity.driving_m)} driven · {fmtKm(d.activity.walking_m)} walked</span>
              </div>
              <Ribbon segments={ribbon} dayStart={Date.parse(d.start)} dayEnd={Date.parse(d.end)} tz={d.tz} showNow={d.isToday}
                height={52} hovered={ribbonHover} onHover={(i) => { setHoverSeg(i); setHoverCat(null); }}
                isDim={hoverCat != null ? (i) => d.activity.segments[i]?.categoryId !== hoverCat : undefined} />
              <div className="grid grid-main" style={{ marginTop: 16, alignItems: 'start' }}>
                <Breakdown rows={rows} total={elapsed} hovered={hoverCat} onHover={setHoverCat} />
                <div className="mini-grid">
                  <div className="mini">
                    <div className="mini-lbl">Recovery {rs && <span className="status-ico" style={{ color: rs.color }}>{rs.ico}</span>}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <RecoveryRing score={w.recovery} />
                      <div><div className="mini-val">{w.recovery != null ? `${Math.round(w.recovery)}%` : '–'}</div><div className="faint" style={{ fontSize: 12 }}>HRV {fmtNum(w.hrv_ms)} · RHR {fmtNum(w.resting_hr)}</div></div>
                    </div>
                  </div>
                  <div className="mini">
                    <div className="mini-lbl">Slept</div>
                    <div className="mini-val">{w.sleep ? fmtHours(w.sleep.asleep_h) : '–'}</div>
                    <div className="faint" style={{ fontSize: 12 }}>{w.sleep ? `${fmtClock(w.sleep.start, tz)} – ${fmtClock(w.sleep.end, tz)} · ${fmtNum(w.sleep.performance_pct)}%` : 'No sleep recorded'}</div>
                  </div>
                  <div className="mini">
                    <div className="mini-lbl">Strain · Steps</div>
                    <div className="mini-val">{w.strain != null ? w.strain.toFixed(1) : '–'}<span className="faint" style={{ fontSize: 14, fontWeight: 500 }}> · {w.steps != null ? fmtNum(w.steps) : '–'}</span></div>
                    <div className="macro-track" style={{ marginTop: 6, height: 6 }}><div className="macro-fill" style={{ width: `${((w.strain ?? 0) / 21) * 100}%`, background: 'var(--accent)' }} /></div>
                  </div>
                  <div className="mini">
                    <div className="mini-lbl">Places</div>
                    <div className="mini-val">{new Set(d.activity.stops.map((s) => s.placeId ?? `${s.lat.toFixed(3)},${s.lon.toFixed(3)}`)).size}</div>
                    <div className="faint" style={{ fontSize: 12 }}>{d.activity.stops.filter((s) => s.label === 'elsewhere').length} unlabelled</div>
                  </div>
                </div>
              </div>
            </section>

            {/* ---- map + timeline ---- */}
            <section className="grid grid-main">
              <div className="card map-card">
                <MapView segments={mapSegs} places={mapPlaces} tz={d.tz} hovered={hoverIdx} onHover={setHoverSeg} fitKey={d.date + d.activity.pointCount} />
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Timeline</h2><span className="card-meta">Tag a stop to count it</span></div>
                <ul className="tl">
                  {d.activity.segments.map((s, i) => {
                    const mins = (s.end - s.start) / 60_000;
                    if (mins < 3 || (s.label === 'unknown' && mins < 20)) return null;
                    const c = ix.get(s.categoryId);
                    const title = segTitle(s);
                    const sub = s.label === 'driving' || s.label === 'walking' ? fmtKm(s.distance_m)
                      : s.label === 'sleep' ? (s.placeName ? `WHOOP · at ${s.placeName}` : 'WHOOP')
                      : s.label === 'place' ? (title !== c.name ? c.name : null) : s.label === 'unknown' ? 'Tracker silent' : null;
                    const taggable = s.label === 'elsewhere' && s.lat != null && mins >= 5;
                    return (
                      <li key={i} className={hoverIdx === i || hoverCat === s.categoryId ? 'hl' : ''} onMouseEnter={() => setHoverSeg(i)} onMouseLeave={() => setHoverSeg(null)}>
                        <span className="t tnum">{fmtClock(s.start, tz)}</span>
                        <span className="bar" style={{ background: c.color }} />
                        <span><div className="title">{title}</div>{sub && <div className="sub">{sub}</div>}</span>
                        <span className="right tnum">
                          {fmtDur(mins)}
                          {taggable && <div><button className="btn tag-btn" style={{ marginTop: 4 }} onClick={() => setTag({ name: s.placeName?.split(',')[0] || '', lat: s.lat!, lon: s.lon! })}>Tag</button></div>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </section>

            {/* ---- body detail ---- */}
            <section className="grid grid-2">
              <div className="card">
                <div className="card-head"><h2 className="card-title">Sleep</h2>{w.sleep && <span className="card-meta">Efficiency {fmtNum(w.sleep.efficiency_pct)}% · {w.sleep.disturbances ?? '–'} disturbances</span>}</div>
                {w.sleep ? <StageBar s={w.sleep} /> : <div className="stat-empty">No sleep recorded.</div>}
                {w.naps.length > 0 && <div className="muted" style={{ marginTop: 10 }}>Naps: {w.naps.map((n) => `${fmtClock(n.start, tz)} (${fmtHours(n.asleep_h)})`).join(', ')}</div>}
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Workouts</h2><span className="card-meta">{w.kilojoule != null ? `${fmtNum(w.kilojoule / 4.184)} kcal burned today` : ''}</span></div>
                {w.workouts.length === 0 ? <div className="stat-empty">None.</div> : (
                  <table className="table"><tbody>
                    {w.workouts.map((x) => (
                      <tr key={x.id}>
                        <td style={{ textTransform: 'capitalize' }}>{x.sport}<div className="faint" style={{ fontSize: 12 }}>{fmtClock(x.start, tz)} · {fmtDur((Date.parse(x.end) - Date.parse(x.start)) / 60000)}</div></td>
                        <td className="num">{x.strain ?? '–'}<div className="faint" style={{ fontSize: 12 }}>strain</div></td>
                        <td className="num">{fmtNum(x.avg_hr)}<div className="faint" style={{ fontSize: 12 }}>avg HR</div></td>
                      </tr>
                    ))}
                  </tbody></table>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
      {d && <TagDialog target={tag} categories={d.categories} onClose={() => setTag(null)} onSaved={load} />}
    </>
  );
}
