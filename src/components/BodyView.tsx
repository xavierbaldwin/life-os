'use client';
import { useEffect, useMemo, useState } from 'react';
import TopBar from './TopBar';
import { BarChart, LineChart } from './charts';
import type { BodyDay } from '@/lib/timeuse';
import { api, fmtHours, fmtNum, recoveryStatus, shortDate } from './ui';

const RANGES = [7, 30, 90];
const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

function Tile({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <div className="card">
      <h2 className="card-title" style={{ marginBottom: 8 }}>{label}</h2>
      <div className="stat-value">{value}{unit && <span className="stat-unit">{unit}</span>}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export default function BodyView() {
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState<BodyDay[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { setRows(null); api<BodyDay[]>(`/api/data/body?days=${days}`).then(setRows).catch((e) => setErr(e.message)); }, [days]);
  const s = useMemo(() => rows && ({
    rec: avg(rows.map((r) => r.recovery)), hrv: avg(rows.map((r) => r.hrv_ms)), rhr: avg(rows.map((r) => r.resting_hr)),
    sleep: avg(rows.map((r) => r.sleep_h)), perf: avg(rows.map((r) => r.sleep_perf)), strain: avg(rows.map((r) => r.strain)),
  }), [rows]);
  const x = shortDate;

  return (
    <>
      <TopBar />
      <main className="shell">
        <div className="page-head">
          <h1 className="page-title">Body</h1>
          <span className="page-sub hide-sm">WHOOP</span>
          <div className="spacer" />
          <div className="seg" role="group" aria-label="Range">
            {RANGES.map((r) => <button key={r} className={r === days ? 'on' : ''} onClick={() => setDays(r)}>{r}d</button>)}
          </div>
        </div>
        {err && <div className="notice err">{err}</div>}
        {!rows && !err && <div className="skeleton" style={{ height: 600 }} />}
        {rows && s && (
          <div className="grid" style={{ gap: 14 }}>
            <section className="grid grid-4">
              <Tile label="Avg recovery" value={fmtNum(s.rec)} unit="%" sub={recoveryStatus(s.rec)?.label} />
              <Tile label="Avg HRV" value={fmtNum(s.hrv)} unit="ms" sub={`RHR ${fmtNum(s.rhr)}`} />
              <Tile label="Avg sleep" value={fmtHours(s.sleep)} unit="h" sub={`${fmtNum(s.perf)}% performance`} />
              <Tile label="Avg strain" value={fmtNum(s.strain, 1)} unit="/ 21" />
            </section>
            <section className="grid grid-2">
              <div className="card">
                <div className="card-head"><h2 className="card-title">Recovery</h2>
                  <span className="legend-item" style={{ fontSize: 12 }}>
                    <span className="status-ico" style={{ color: 'var(--good)' }}>▲</span>67+
                    <span className="status-ico" style={{ color: 'var(--warn)', marginLeft: 6 }}>■</span>34–66
                    <span className="status-ico" style={{ color: 'var(--bad)', marginLeft: 6 }}>▼</span>≤33
                  </span>
                </div>
                <BarChart label="Recovery" xLabel={x} yMax={100} tipFmt={(v) => `${Math.round(v)}%`} data={rows.map((r) => ({ x: r.date, y: r.recovery, color: recoveryStatus(r.recovery)?.color }))} />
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
                <div className="card-head"><h2 className="card-title">Resting heart rate</h2><span className="card-meta">bpm</span></div>
                <LineChart label="RHR" xLabel={x} color="#e76624" tipFmt={(v) => `${Math.round(v)} bpm`} data={rows.map((r) => ({ x: r.date, y: r.resting_hr }))} />
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Sleep performance</h2><span className="card-meta">%</span></div>
                <LineChart label="Performance" xLabel={x} color="#9887ef" tipFmt={(v) => `${Math.round(v)}%`} data={rows.map((r) => ({ x: r.date, y: r.sleep_perf }))} />
              </div>
            </section>
          </div>
        )}
      </main>
    </>
  );
}
