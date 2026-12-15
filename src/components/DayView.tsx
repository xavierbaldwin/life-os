'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import TopBar from './TopBar';
import Ribbon from './Ribbon';
import MapView from './MapView';
import type { DayPayload } from '@/lib/day';
import { LABEL_META, LABEL_ORDER, addDays, api, fmtClock, fmtDur, fmtHours, fmtKm, fmtNum, longDate, recoveryStatus, todayIn } from './ui';

type Entry = DayPayload['food']['entries'][number];

function RecoveryRing({ score }: { score: number | null }) {
  const st = recoveryStatus(score);
  const r = 26, c = 2 * Math.PI * r;
  const f = score == null ? 0 : Math.max(0, Math.min(100, score)) / 100;
  return (
    <svg width={68} height={68} viewBox="0 0 68 68" aria-hidden>
      <circle cx={34} cy={34} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={7} />
      {score != null && (
        <circle cx={34} cy={34} r={r} fill="none" stroke={st!.color} strokeWidth={7} strokeLinecap="round"
          strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 34 34)" />
      )}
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
      <div style={{ display: 'flex', gap: 2, height: 10, borderRadius: 5, overflow: 'hidden', marginTop: 10 }}>
        {parts.map((p) => p.v > 0 && <div key={p.k} title={`${p.k} ${fmtHours(p.v)}`} style={{ width: `${(p.v / tot) * 100}%`, background: p.c }} />)}
      </div>
      <div className="legend" style={{ marginTop: 8 }}>
        {parts.map((p) => <span key={p.k} className="legend-item" style={{ fontSize: 12 }}><span className="dot" style={{ background: p.c }} />{p.k} <b>{fmtHours(p.v)}</b></span>)}
      </div>
    </div>
  );
}

function MacroRow({ label, g, kcalPer, total, color }: { label: string; g: number; kcalPer: number; total: number; color: string }) {
  const pct = total > 0 ? (g * kcalPer) / total : 0;
  return (
    <div className="macro-row">
      <span className="muted">{label}</span>
      <div className="macro-track"><div className="macro-fill" style={{ width: `${Math.min(100, pct * 100)}%`, background: color }} /></div>
      <span className="tnum" style={{ textAlign: 'right' }}><b>{g}g</b> <span className="faint">{Math.round(pct * 100)}%</span></span>
    </div>
  );
}

function AddFood({ date, tz, onAdded }: { date: string; tz: string; onAdded: () => void }) {
  const [f, setF] = useState({ description: '', calories: '', protein_g: '', carbs_g: '', fat_g: '', time: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.description.trim()) return;
    setBusy(true); setErr('');
    try {
      const isToday = date === todayIn(tz);
      const eaten_at = f.time ? `${date}T${f.time}` : isToday ? undefined : `${date}T12:00`;
      await api('/api/data/food', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        description: f.description, eaten_at,
        calories: f.calories || null, protein_g: f.protein_g || null, carbs_g: f.carbs_g || null, fat_g: f.fat_g || null,
      }) });
      setF({ description: '', calories: '', protein_g: '', carbs_g: '', fat_g: '', time: '' });
      onAdded();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} style={{ marginTop: 14, display: 'grid', gap: 8 }}>
      <div className="field-row">
        <input className="input" style={{ flex: '3 1 200px' }} placeholder="Add food manually (Claude does this for you)" value={f.description} onChange={set('description')} />
        <input className="input" type="time" value={f.time} onChange={set('time')} aria-label="Time" />
      </div>
      <div className="field-row">
        <input className="input" inputMode="decimal" placeholder="kcal" value={f.calories} onChange={set('calories')} />
        <input className="input" inputMode="decimal" placeholder="Protein g" value={f.protein_g} onChange={set('protein_g')} />
        <input className="input" inputMode="decimal" placeholder="Carbs g" value={f.carbs_g} onChange={set('carbs_g')} />
        <input className="input" inputMode="decimal" placeholder="Fat g" value={f.fat_g} onChange={set('fat_g')} />
        <button className="btn" disabled={busy || !f.description.trim()}>Add</button>
      </div>
      {err && <div className="notice err">{err}</div>}
    </form>
  );
}

export default function DayView({ date }: { date: string }) {
  const router = useRouter();
  const [d, setD] = useState<DayPayload | null>(null);
  const [err, setErr] = useState('');
  const [hovered, setHovered] = useState<number | null>(null);
  const [updated, setUpdated] = useState<number>(0);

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

  // keyboard: ← → to change day
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') router.push(`/day/${addDays(date, -1)}`);
      if (e.key === 'ArrowRight' && d && !d.isToday) router.push(`/day/${addDays(date, 1)}`);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [date, d, router]);

  const tz = d?.tz;
  const timeline = useMemo(() => {
    if (!d) return [];
    type Item = { t: number; kind: 'seg' | 'food' | 'workout'; idx?: number; node: React.ReactNode; color: string; title: string; sub?: string; right?: string };
    const items: Item[] = [];
    d.activity.segments.forEach((s, i) => {
      const mins = (s.end - s.start) / 60_000;
      if (s.label === 'unknown' && mins < 20) return;
      const meta = LABEL_META[s.label];
      const title = s.label === 'driving' || s.label === 'walking' ? meta.name : s.placeName || meta.name;
      const sub = s.label === 'driving' || s.label === 'walking' ? fmtKm(s.distance_m) : s.label === 'elsewhere' && s.placeName ? 'Stop' : s.label === 'unknown' ? 'Tracker silent' : undefined;
      items.push({ t: s.start, kind: 'seg', idx: i, color: meta.color, title, sub, right: fmtDur(mins), node: null });
    });
    d.food.entries.forEach((e) => items.push({
      t: new Date(e.eaten_at).getTime(), kind: 'food', color: 'transparent', title: e.description,
      sub: `${e.meal ?? 'food'} · P ${fmtNum(e.protein_g)} · C ${fmtNum(e.carbs_g)} · F ${fmtNum(e.fat_g)}`, right: `${fmtNum(e.calories)} kcal`, node: null,
    }));
    d.whoop.workouts.forEach((w) => items.push({
      t: new Date(w.start).getTime(), kind: 'workout', color: 'transparent', title: w.sport,
      sub: `Strain ${w.strain ?? '–'} · avg HR ${w.avg_hr ?? '–'}`, right: fmtDur((new Date(w.end).getTime() - new Date(w.start).getTime()) / 60_000), node: null,
    }));
    return items.sort((a, b) => a.t - b.t);
  }, [d]);

  const delFood = async (e: Entry) => {
    if (!confirm(`Delete "${e.description}"?`)) return;
    await api(`/api/data/food?id=${e.id}`, { method: 'DELETE' });
    load();
  };

  const prev = addDays(date, -1);
  const next = addDays(date, 1);
  const w = d?.whoop;
  const rs = recoveryStatus(w?.recovery);
  const ft = d?.food.totals;
  const t = d?.activity.totals;

  return (
    <>
      <TopBar right={updated ? <span className="faint hide-sm" style={{ fontSize: 12 }}>Updated {fmtClock(updated)}</span> : null} />
      <main className="shell">
        <div className="page-head">
          <Link className="btn btn-icon" href={`/day/${prev}`} aria-label="Previous day">‹</Link>
          <h1 className="page-title">{d?.isToday ? 'Today' : longDate(date)}</h1>
          {d?.isToday && <span className="page-sub">{longDate(date)}</span>}
          {d && !d.isToday && <Link className="btn btn-icon" href={`/day/${next}`} aria-label="Next day">›</Link>}
          <div className="spacer" />
          <input type="date" className="input" style={{ width: 'auto' }} value={date} max={todayIn(tz)} onChange={(e) => e.target.value && router.push(`/day/${e.target.value}`)} aria-label="Pick a date" />
          {d && !d.isToday && <Link className="btn" href="/">Today</Link>}
        </div>

        {err && <div className="notice err" style={{ marginBottom: 14 }}>Couldn’t load: {err}</div>}
        {!d && !err && (
          <div className="grid" style={{ gap: 14 }}>
            <div className="grid grid-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 120 }} />)}</div>
            <div className="skeleton" style={{ height: 110 }} />
            <div className="skeleton" style={{ height: 520 }} />
          </div>
        )}

        {d && w && ft && t && (
          <div className="grid" style={{ gap: 14 }}>
            {/* ---- tiles ---- */}
            <section className="grid grid-4">
              <div className="card">
                <div className="card-head"><h2 className="card-title">Recovery</h2>{rs && <span className="pill"><span className="status-ico" style={{ color: rs.color }}>{rs.ico}</span>{rs.label}</span>}</div>
                {w.recovery != null ? (
                  <div className="stat">
                    <RecoveryRing score={w.recovery} />
                    <div>
                      <div className="stat-value">{Math.round(w.recovery)}<span className="stat-unit">%</span></div>
                      <div className="stat-sub">HRV {fmtNum(w.hrv_ms)} ms · RHR {fmtNum(w.resting_hr)}</div>
                    </div>
                  </div>
                ) : <div className="stat-empty">No recovery for this day.</div>}
              </div>

              <div className="card">
                <div className="card-head"><h2 className="card-title">Sleep</h2>{w.sleep && <span className="card-meta">{fmtClock(w.sleep.start, tz)} – {fmtClock(w.sleep.end, tz)}</span>}</div>
                {w.sleep ? (
                  <>
                    <div className="stat-value">{fmtHours(w.sleep.asleep_h)}<span className="stat-unit">asleep</span></div>
                    <div className="stat-sub">Performance {fmtNum(w.sleep.performance_pct)}% · Efficiency {fmtNum(w.sleep.efficiency_pct)}%</div>
                    <StageBar s={w.sleep} />
                  </>
                ) : <div className="stat-empty">No sleep recorded.</div>}
              </div>

              <div className="card">
                <div className="card-head"><h2 className="card-title">Strain</h2>{w.kilojoule != null && <span className="card-meta">{fmtNum(w.kilojoule / 4.184)} kcal burned</span>}</div>
                {w.strain != null ? (
                  <>
                    <div className="stat-value">{w.strain.toFixed(1)}<span className="stat-unit">/ 21</span></div>
                    <div className="macro-track" style={{ marginTop: 12, height: 10 }}>
                      <div className="macro-fill" style={{ width: `${(w.strain / 21) * 100}%`, background: 'var(--accent)' }} />
                    </div>
                    <div className="stat-sub" style={{ marginTop: 8 }}>Avg HR {fmtNum(w.avg_hr)} · Max {fmtNum(w.max_hr)}{w.workouts.length ? ` · ${w.workouts.length} workout${w.workouts.length > 1 ? 's' : ''}` : ''}</div>
                  </>
                ) : <div className="stat-empty">No strain yet.</div>}
              </div>

              <div className="card">
                <div className="card-head"><h2 className="card-title">Fuel</h2><span className="card-meta">{ft.count} item{ft.count === 1 ? '' : 's'}</span></div>
                <div className="stat-value">{fmtNum(ft.calories)}<span className="stat-unit">kcal</span></div>
                {w.kilojoule != null && ft.calories > 0 && (
                  <div className="stat-sub">{ft.calories - Math.round(w.kilojoule / 4.184) >= 0 ? '+' : '−'}{fmtNum(Math.abs(ft.calories - Math.round(w.kilojoule / 4.184)))} vs burned</div>
                )}
                <div className="kv">
                  <div><b>{ft.protein_g}g</b>Protein</div>
                  <div><b>{ft.carbs_g}g</b>Carbs</div>
                  <div><b>{ft.fat_g}g</b>Fat</div>
                </div>
              </div>
            </section>

            {/* ---- 24h ribbon ---- */}
            <section className="card">
              <div className="card-head">
                <h2 className="card-title">Your day</h2>
                <span className="card-meta">{fmtKm(d.activity.driving_m)} driven · {fmtKm(d.activity.walking_m)} walked · {fmtNum(d.activity.pointCount)} GPS points</span>
              </div>
              <Ribbon segments={d.activity.segments} dayStart={Date.parse(d.start)} dayEnd={Date.parse(d.end)} tz={d.tz} isToday={d.isToday} hovered={hovered} onHover={setHovered} />
              <div className="legend">
                {LABEL_ORDER.filter((l) => t[l] > 0).map((l) => (
                  <span key={l} className="legend-item"><span className="dot" style={{ background: LABEL_META[l].color }} />{LABEL_META[l].name} <b className="tnum">{fmtDur(t[l])}</b></span>
                ))}
              </div>
            </section>

            {/* ---- map + timeline ---- */}
            <section className="grid grid-main">
              <div className="card map-card">
                <MapView segments={d.activity.segments} places={d.places} tz={d.tz} hovered={hovered} onHover={setHovered} fitKey={d.date + d.activity.pointCount} />
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Timeline</h2><span className="card-meta">{d.activity.stops.length} stops</span></div>
                {timeline.length === 0 ? <div className="stat-empty">Nothing recorded yet.</div> : (
                  <ul className="tl">
                    {timeline.map((it, i) => (
                      <li key={i} className={it.idx != null && it.idx === hovered ? 'hl' : ''}
                        onMouseEnter={() => it.idx != null && setHovered(it.idx)} onMouseLeave={() => setHovered(null)}>
                        <span className="t tnum">{fmtClock(it.t, tz)}</span>
                        {it.kind === 'seg' ? <span className="bar" style={{ background: it.color }} /> : it.kind === 'food'
                          ? <span className="food-ico" title="Food" /> : <span className="food-ico" style={{ borderRadius: '50%', borderColor: 'var(--accent)' }} title="Workout" />}
                        <span><div className="title">{it.title}</div>{it.sub && <div className="sub">{it.sub}</div>}</span>
                        <span className="right tnum">{it.right}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            {/* ---- food + body ---- */}
            <section className="grid grid-main">
              <div className="card">
                <div className="card-head"><h2 className="card-title">Food</h2><span className="card-meta">Text Claude what you ate; it lands here</span></div>
                <MacroRow label="Protein" g={ft.protein_g} kcalPer={4} total={ft.calories} color="var(--c-protein)" />
                <MacroRow label="Carbs" g={ft.carbs_g} kcalPer={4} total={ft.calories} color="var(--c-carbs)" />
                <MacroRow label="Fat" g={ft.fat_g} kcalPer={9} total={ft.calories} color="var(--c-fat)" />
                {d.food.entries.length > 0 && (
                  <div style={{ overflowX: 'auto', marginTop: 10 }}>
                    <table className="table">
                      <thead><tr><th>Time</th><th>Item</th><th className="num">kcal</th><th className="num hide-sm">P</th><th className="num hide-sm">C</th><th className="num hide-sm">F</th><th /></tr></thead>
                      <tbody>
                        {d.food.entries.map((e) => (
                          <tr key={e.id}>
                            <td className="muted tnum" style={{ whiteSpace: 'nowrap' }}>{fmtClock(e.eaten_at, tz)}</td>
                            <td>{e.description}{e.confidence === 'estimate' && <span className="est">est</span>}<div className="faint" style={{ fontSize: 12 }}>{e.meal}<span className="show-sm"> · P {fmtNum(e.protein_g)} · C {fmtNum(e.carbs_g)} · F {fmtNum(e.fat_g)}</span></div></td>
                            <td className="num">{fmtNum(e.calories)}</td>
                            <td className="num hide-sm">{fmtNum(e.protein_g)}</td>
                            <td className="num hide-sm">{fmtNum(e.carbs_g)}</td>
                            <td className="num hide-sm">{fmtNum(e.fat_g)}</td>
                            <td className="num"><button className="btn btn-ghost btn-icon" onClick={() => delFood(e)} aria-label="Delete">×</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <AddFood date={date} tz={d.tz} onAdded={load} />
              </div>

              <div className="card">
                <div className="card-head"><h2 className="card-title">Body</h2></div>
                <div className="kv" style={{ marginTop: 0 }}>
                  <div><b>{fmtNum(w.hrv_ms)} ms</b>HRV</div>
                  <div><b>{fmtNum(w.resting_hr)}</b>Resting HR</div>
                  <div><b>{w.spo2_pct != null ? `${fmtNum(w.spo2_pct, 1)}%` : '–'}</b>SpO₂</div>
                  <div><b>{w.skin_temp_c != null ? `${fmtNum(w.skin_temp_c, 1)}°` : '–'}</b>Skin temp</div>
                  <div><b>{w.sleep?.respiratory_rate != null ? fmtNum(w.sleep.respiratory_rate, 1) : '–'}</b>Resp. rate</div>
                </div>
                <h3 className="card-title" style={{ marginTop: 18 }}>Workouts</h3>
                {w.workouts.length === 0 ? <div className="stat-empty" style={{ marginTop: 6 }}>None.</div> : (
                  <table className="table" style={{ marginTop: 4 }}>
                    <tbody>
                      {w.workouts.map((x) => (
                        <tr key={x.id}>
                          <td style={{ textTransform: 'capitalize' }}>{x.sport}<div className="faint" style={{ fontSize: 12 }}>{fmtClock(x.start, tz)} · {fmtDur((Date.parse(x.end) - Date.parse(x.start)) / 60000)}</div></td>
                          <td className="num">{x.strain ?? '–'}<div className="faint" style={{ fontSize: 12 }}>strain</div></td>
                          <td className="num">{fmtNum(x.kcal)}<div className="faint" style={{ fontSize: 12 }}>kcal</div></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {w.naps.length > 0 && (
                  <>
                    <h3 className="card-title" style={{ marginTop: 18 }}>Naps</h3>
                    {w.naps.map((n) => <div key={n.start} className="muted" style={{ marginTop: 6 }}>{fmtClock(n.start, tz)} · {fmtHours(n.asleep_h)}</div>)}
                  </>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
    </>
  );
}
