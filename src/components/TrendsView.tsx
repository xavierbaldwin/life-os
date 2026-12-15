'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import TopBar from './TopBar';
import { BarChart, LineChart, StackedBars } from './charts';
import type { TrendDay } from '@/lib/trends';
import { LABEL_META, LABEL_ORDER, api, fmtHours, fmtNum, recoveryStatus, shortDate } from './ui';

const RANGES = [7, 30, 90];

function avg(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

function Tile({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <div className="card">
      <h2 className="card-title" style={{ marginBottom: 8 }}>{label}</h2>
      <div className="stat-value">{value}{unit && <span className="stat-unit">{unit}</span>}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export default function TrendsView() {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<TrendDay[] | null>(null);
  const [err, setErr] = useState('');
  const [table, setTable] = useState(false);

  useEffect(() => {
    setRows(null);
    api<TrendDay[]>(`/api/data/trends?days=${days}`).then(setRows).catch((e) => setErr(e.message));
  }, [days]);

  const x = shortDate;
  const s = useMemo(() => {
    if (!rows) return null;
    const logged = rows.filter((r) => r.meals > 0);
    return {
      recovery: avg(rows.map((r) => r.recovery)),
      hrv: avg(rows.map((r) => r.hrv_ms)),
      sleep: avg(rows.map((r) => r.sleep_h)),
      strain: avg(rows.map((r) => r.strain)),
      kcal: avg(logged.map((r) => r.calories)),
      protein: avg(logged.map((r) => r.protein_g)),
      loggedDays: logged.length,
      work: avg(rows.filter((r) => r.activity && r.activity.work > 0).map((r) => r.activity!.work / 60)),
      drive: rows.reduce((a, r) => a + (r.driving_km || 0), 0),
      walk: rows.reduce((a, r) => a + (r.walking_km || 0), 0),
    };
  }, [rows]);

  return (
    <>
      <TopBar />
      <main className="shell">
        <div className="page-head">
          <h1 className="page-title">Trends</h1>
          <div className="spacer" />
          <div className="seg" role="group" aria-label="Range">
            {RANGES.map((r) => <button key={r} className={r === days ? 'on' : ''} onClick={() => setDays(r)}>{r}d</button>)}
          </div>
          <button className="btn" onClick={() => setTable(!table)}>{table ? 'Charts' : 'Table'}</button>
        </div>
        {err && <div className="notice err">{err}</div>}
        {!rows && !err && <div className="skeleton" style={{ height: 600 }} />}

        {rows && s && (
          <div className="grid" style={{ gap: 14 }}>
            <section className="grid grid-4">
              <Tile label="Avg recovery" value={fmtNum(s.recovery)} unit="%" sub={`HRV ${fmtNum(s.hrv)} ms`} />
              <Tile label="Avg sleep" value={fmtHours(s.sleep)} unit="h" sub={`Strain ${fmtNum(s.strain, 1)} avg`} />
              <Tile label="Avg intake" value={fmtNum(s.kcal)} unit="kcal" sub={`${fmtNum(s.protein)}g protein · ${s.loggedDays}/${rows.length} days logged`} />
              <Tile label="Movement" value={fmtNum(s.drive)} unit="km driven" sub={`${fmtNum(s.walk, 1)} km walked · ${fmtNum(s.work, 1)}h avg workday`} />
            </section>

            {table ? (
              <section className="card" style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead><tr>
                    <th>Date</th><th className="num">Recovery</th><th className="num">HRV</th><th className="num">RHR</th><th className="num">Sleep</th><th className="num">Strain</th>
                    <th className="num">kcal</th><th className="num">P</th><th className="num">C</th><th className="num">F</th><th className="num">Work</th><th className="num">Drive km</th><th className="num">Walk km</th>
                  </tr></thead>
                  <tbody>
                    {[...rows].reverse().map((r) => (
                      <tr key={r.date}>
                        <td><Link href={`/day/${r.date}`} style={{ textDecoration: 'underline', textDecorationColor: 'var(--border-strong)' }}>{shortDate(r.date)}</Link></td>
                        <td className="num">{fmtNum(r.recovery)}</td><td className="num">{fmtNum(r.hrv_ms)}</td><td className="num">{fmtNum(r.resting_hr)}</td>
                        <td className="num">{fmtHours(r.sleep_h)}</td><td className="num">{fmtNum(r.strain, 1)}</td>
                        <td className="num">{fmtNum(r.calories)}</td><td className="num">{fmtNum(r.protein_g)}</td><td className="num">{fmtNum(r.carbs_g)}</td><td className="num">{fmtNum(r.fat_g)}</td>
                        <td className="num">{r.activity ? fmtHours(r.activity.work / 60) : '–'}</td><td className="num">{fmtNum(r.driving_km, 1)}</td><td className="num">{fmtNum(r.walking_km, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : (
              <>
                <section className="grid grid-2">
                  <div className="card">
                    <div className="card-head"><h2 className="card-title">Recovery</h2>
                      <span className="legend-item" style={{ fontSize: 12 }}>
                        <span className="status-ico" style={{ color: 'var(--good)' }}>▲</span>67+
                        <span className="status-ico" style={{ color: 'var(--warn)', marginLeft: 6 }}>■</span>34–66
                        <span className="status-ico" style={{ color: 'var(--bad)', marginLeft: 6 }}>▼</span>≤33
                      </span>
                    </div>
                    <BarChart label="Recovery" xLabel={x} yMax={100} tipFmt={(v) => `${Math.round(v)}%`}
                      data={rows.map((r) => ({ x: r.date, y: r.recovery, color: recoveryStatus(r.recovery)?.color }))} />
                  </div>
                  <div className="card">
                    <div className="card-head"><h2 className="card-title">HRV</h2><span className="card-meta">ms</span></div>
                    <LineChart label="HRV" xLabel={x} tipFmt={(v) => `${fmtNum(v, 1)} ms`} data={rows.map((r) => ({ x: r.date, y: r.hrv_ms }))} />
                  </div>
                  <div className="card">
                    <div className="card-head"><h2 className="card-title">Sleep</h2><span className="card-meta">hours asleep</span></div>
                    <BarChart label="Asleep" xLabel={x} color="#9887ef" tipFmt={(v) => fmtHours(v)} data={rows.map((r) => ({ x: r.date, y: r.sleep_h }))} />
                  </div>
                  <div className="card">
                    <div className="card-head"><h2 className="card-title">Day strain</h2><span className="card-meta">0–21</span></div>
                    <LineChart label="Strain" xLabel={x} zeroBased tipFmt={(v) => v.toFixed(1)} data={rows.map((r) => ({ x: r.date, y: r.strain }))} />
                  </div>
                  <div className="card">
                    <div className="card-head"><h2 className="card-title">Calories</h2><span className="card-meta">kcal logged</span></div>
                    <BarChart label="Intake" xLabel={x} color="#e76624" tipFmt={(v) => `${fmtNum(v)} kcal`} data={rows.map((r) => ({ x: r.date, y: r.calories }))} />
                  </div>
                  <div className="card">
                    <div className="card-head"><h2 className="card-title">Macros</h2><span className="card-meta">grams</span></div>
                    <StackedBars xLabel={x} tipFmt={(v) => `${Math.round(v)} g`}
                      keys={[{ key: 'p', label: 'Protein', color: '#9887ef' }, { key: 'c', label: 'Carbs', color: '#d28e05' }, { key: 'f', label: 'Fat', color: '#eb6263' }]}
                      data={rows.map((r) => ({ x: r.date, parts: r.meals ? { p: r.protein_g || 0, c: r.carbs_g || 0, f: r.fat_g || 0 } : null }))} />
                  </div>
                </section>
                <section className="card">
                  <div className="card-head"><h2 className="card-title">Where the hours went</h2><span className="card-meta">hours per day</span></div>
                  <StackedBars xLabel={x} height={240} yMax={24} tipFmt={(v) => fmtHours(v)} yFmt={(v) => `${Math.round(v)}h`}
                    keys={LABEL_ORDER.map((l) => ({ key: l, label: LABEL_META[l].name, color: LABEL_META[l].color }))}
                    data={rows.map((r) => ({ x: r.date, parts: r.activity ? Object.fromEntries(LABEL_ORDER.map((l) => [l, r.activity![l] / 60])) : null }))} />
                </section>
              </>
            )}
          </div>
        )}
      </main>
    </>
  );
}
