'use client';
import { useEffect, useMemo, useState } from 'react';
import TopBar from './TopBar';
import PeriodNav, { type Period } from './PeriodNav';
import { BarChart, LineChart } from './charts';
import type { BodySpan, BodyDay, BodyCompare } from '@/lib/timeuse';
import { api, fmtHours, fmtNum, recoveryStatus, shortDate } from './ui';

const WORK = '#e24d8b', OFF = '#00a888', UNKNOWN = '#5c6068';
const avg = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const monday = (date: string) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };

type Row = BodyDay & { n?: number };

/** Daily rows for short periods; weekly or monthly averages for long ones. */
function bucketise(days: BodyDay[]): { rows: Row[]; unit: 'day' | 'week' | 'month' } {
  if (days.length <= 62) return { rows: days, unit: 'day' };
  const unit = days.length <= 550 ? 'week' : 'month';
  const g = new Map<string, BodyDay[]>();
  for (const d of days) { const k = unit === 'week' ? monday(d.date) : d.date.slice(0, 7) + '-01'; if (!g.has(k)) g.set(k, []); g.get(k)!.push(d); }
  return {
    unit,
    rows: [...g].map(([k, ds]) => ({
      date: k, n: ds.length, workday: null,
      recovery: avg(ds.map((d) => d.recovery)), hrv_ms: avg(ds.map((d) => d.hrv_ms)), resting_hr: avg(ds.map((d) => d.resting_hr)),
      sleep_h: avg(ds.map((d) => d.sleep_h)), sleep_perf: avg(ds.map((d) => d.sleep_perf)), strain: avg(ds.map((d) => d.strain)), steps: avg(ds.map((d) => d.steps)),
    })),
  };
}

function Tile({ label, value, unit, sub, split }: { label: string; value: string; unit?: string; sub?: string; split?: { work: string; off: string } | null }) {
  return (
    <div className="card">
      <h2 className="card-title" style={{ marginBottom: 8 }}>{label}</h2>
      <div className="stat-value">{value}{unit && <span className="stat-unit">{unit}</span>}</div>
      {sub && <div className="stat-sub">{sub}</div>}
      {split && (
        <div className="tile-split">
          <span><span className="dot" style={{ background: WORK }} />Work <b>{split.work}</b></span>
          <span><span className="dot" style={{ background: OFF }} />Off <b>{split.off}</b></span>
        </div>
      )}
    </div>
  );
}

type Which = 'all' | 'work' | 'off';
const stats = (days: BodyDay[]) => ({
  n: days.length,
  rec: avg(days.map((r) => r.recovery)), hrv: avg(days.map((r) => r.hrv_ms)), rhr: avg(days.map((r) => r.resting_hr)),
  sleep: avg(days.map((r) => r.sleep_h)), perf: avg(days.map((r) => r.sleep_perf)), strain: avg(days.map((r) => r.strain)), steps: avg(days.map((r) => r.steps)),
});

function CompareTable({ work, off }: { work: BodyCompare; off: BodyCompare }) {
  const rows: { label: string; hint: string; k: keyof BodyCompare; f: (v: number) => string; higherIsBetter?: boolean }[] = [
    { label: 'Day strain', hint: 'that day', k: 'strain', f: (v) => v.toFixed(1) },
    { label: 'Steps', hint: 'that day', k: 'steps', f: (v) => fmtNum(v) },
    { label: 'Sleep', hint: 'that night', k: 'sleepAfter', f: (v) => fmtHours(v), higherIsBetter: true },
    { label: 'Recovery', hint: 'next morning', k: 'recoveryAfter', f: (v) => `${Math.round(v)}%`, higherIsBetter: true },
    { label: 'HRV', hint: 'next morning', k: 'hrvAfter', f: (v) => `${fmtNum(v)} ms`, higherIsBetter: true },
    { label: 'Resting HR', hint: 'next morning', k: 'rhrAfter', f: (v) => `${fmtNum(v)} bpm`, higherIsBetter: false },
  ];
  return (
    <table className="table">
      <thead><tr><th /><th className="num"><span className="dot" style={{ background: WORK, marginRight: 6 }} />Work days ({work.days})</th><th className="num"><span className="dot" style={{ background: OFF, marginRight: 6 }} />Days off ({off.days})</th><th className="num">Difference</th></tr></thead>
      <tbody>
        {rows.map((r) => {
          const a = work[r.k] as number | null, b = off[r.k] as number | null;
          const diff = a != null && b != null ? a - b : null;
          const better = diff != null && r.higherIsBetter != null && Math.abs(diff) > 0.0001 ? (diff > 0) === r.higherIsBetter : null;
          return (
            <tr key={r.k}>
              <td>{r.label}<div className="faint" style={{ fontSize: 12 }}>{r.hint}</div></td>
              <td className="num">{a != null ? r.f(a) : '–'}</td>
              <td className="num">{b != null ? r.f(b) : '–'}</td>
              <td className="num">
                {diff == null ? '–' : (
                  <span>{diff > 0 ? '+' : diff < 0 ? '−' : ''}{r.k === 'sleepAfter' ? fmtHours(Math.abs(diff)) : r.k === 'steps' ? fmtNum(Math.abs(diff)) : r.k === 'recoveryAfter' ? `${Math.round(Math.abs(diff))} pts` : Math.abs(diff).toFixed(1)}
                    {better != null && <span className="faint" style={{ fontSize: 12 }}> · {better ? 'better' : 'worse'} on work days</span>}</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function BodyView() {
  const [period, setPeriod] = useState<Period>('month');
  const [anchor, setAnchor] = useState<string | null>(null);
  const [b, setB] = useState<BodySpan | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  useEffect(() => {
    setLoading(true);
    api<BodySpan>(`/api/data/body?period=${period}${anchor ? `&anchor=${anchor}` : ''}`).then((r) => { setB(r); setErr(''); }).catch((e) => setErr(e.message)).finally(() => setLoading(false));
  }, [period, anchor]);

  const [which, setWhich] = useState<Which>('all');
  const days = useMemo(() => (b ? b.days.filter((d) => which === 'all' || d.workday === (which === 'work')) : []), [b, which]);
  const s = useMemo(() => (b ? stats(days) : null), [b, days]);
  const sw = useMemo(() => (b ? stats(b.days.filter((d) => d.workday === true)) : null), [b]);
  const so = useMemo(() => (b ? stats(b.days.filter((d) => d.workday === false)) : null), [b]);
  const showSplit = which === 'all' && !!sw && !!so && sw.n > 0 && so.n > 0;
  const split = (f: (x: NonNullable<typeof sw>) => string) => (showSplit ? { work: f(sw!), off: f(so!) } : null);
  const bk = useMemo(() => (b ? bucketise(days) : null), [b, days]);
  const whichLabel = which === 'work' ? ' · work days' : which === 'off' ? ' · days off' : '';
  const x = (k: string) => (bk?.unit === 'month' ? new Intl.DateTimeFormat('en-CA', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(k + 'T12:00:00Z')) : shortDate(k));
  const dayColor = (r: Row) => (bk?.unit !== 'day' ? undefined : r.workday == null ? UNKNOWN : r.workday ? WORK : OFF);
  const per = bk && bk.unit !== 'day' ? ` · ${bk.unit}ly average` : '';

  return (
    <>
      <TopBar />
      <main className="shell">
        <div className="page-head">
          <h1 className="page-title">Body</h1>
          <span className="page-sub hide-sm">WHOOP</span>
          <div className="spacer" />
          <PeriodNav period={period} label={b?.period === period ? b.label : undefined} prev={b?.prev} next={b?.next}
            onPeriod={(p) => { setPeriod(p); setAnchor(null); }} onAnchor={setAnchor} />
          <div className="seg" role="group" aria-label="Days">
            {([['all', 'All days'], ['work', 'Work days'], ['off', 'Days off']] as [Which, string][]).map(([w, l]) => <button key={w} className={w === which ? 'on' : ''} onClick={() => setWhich(w)}>{l}</button>)}
          </div>
        </div>
        {err && <div className="notice err">{err}</div>}
        {!b && !err && <div className="skeleton" style={{ height: 600 }} />}
        {b && s && bk && (
          <div className="grid" style={{ gap: 14, opacity: loading ? 0.6 : 1 }}>
            <section className="grid grid-4">
              <Tile label={`Avg recovery${whichLabel}`} value={fmtNum(s.rec)} unit="%" sub={`HRV ${fmtNum(s.hrv)} ms · RHR ${fmtNum(s.rhr)}`}
                split={split((x) => (x.rec != null ? `${Math.round(x.rec)}%` : '–'))} />
              <Tile label={`Avg sleep${whichLabel}`} value={fmtHours(s.sleep)} unit="h" sub={`${fmtNum(s.perf)}% performance`}
                split={split((x) => fmtHours(x.sleep))} />
              <Tile label={`Avg strain${whichLabel}`} value={fmtNum(s.strain, 1)} unit="/ 21"
                split={split((x) => fmtNum(x.strain, 1))} />
              <Tile label={`Avg steps${whichLabel}`} value={fmtNum(s.steps)} sub={s.steps == null ? 'No step data from WHOOP yet' : undefined}
                split={split((x) => fmtNum(x.steps))} />
            </section>

            <section className="card">
              <div className="card-head"><h2 className="card-title">Work days vs days off</h2><span className="card-meta">work day = 2h+ at a Work place · days without location data are left out</span></div>
              {b.compare.work.days + b.compare.off.days === 0 ? <div className="stat-empty">Not enough location data in this period yet.</div> : <CompareTable work={b.compare.work} off={b.compare.off} />}
            </section>

            <section className="grid grid-2">
              <div className="card">
                <div className="card-head"><h2 className="card-title">Steps{per}</h2>
                  {bk.unit === 'day' && <span className="legend-item" style={{ fontSize: 12 }}><span className="dot" style={{ background: WORK }} />Work<span className="dot" style={{ background: OFF, marginLeft: 8 }} />Off</span>}
                </div>
                <BarChart label="Steps" xLabel={x} color="var(--accent)" yFmt={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)))} tipFmt={(v) => fmtNum(v)}
                  data={bk.rows.map((r) => ({ x: r.date, y: r.steps, color: dayColor(r) }))} />
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Day strain{per}</h2>
                  {bk.unit === 'day' && <span className="legend-item" style={{ fontSize: 12 }}><span className="dot" style={{ background: WORK }} />Work<span className="dot" style={{ background: OFF, marginLeft: 8 }} />Off</span>}
                </div>
                <BarChart label="Strain" xLabel={x} yMax={21} tipFmt={(v) => v.toFixed(1)} data={bk.rows.map((r) => ({ x: r.date, y: r.strain, color: dayColor(r) }))} />
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Recovery{per}</h2>
                  <span className="legend-item" style={{ fontSize: 12 }}>
                    <span className="status-ico" style={{ color: 'var(--good)' }}>▲</span>67+
                    <span className="status-ico" style={{ color: 'var(--warn)', marginLeft: 6 }}>■</span>34–66
                    <span className="status-ico" style={{ color: 'var(--bad)', marginLeft: 6 }}>▼</span>≤33
                  </span>
                </div>
                <BarChart label="Recovery" xLabel={x} yMax={100} tipFmt={(v) => `${Math.round(v)}%`} data={bk.rows.map((r) => ({ x: r.date, y: r.recovery, color: recoveryStatus(r.recovery)?.color }))} />
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Sleep{per}</h2><span className="card-meta">hours asleep</span></div>
                <BarChart label="Asleep" xLabel={x} color="#9887ef" tipFmt={(v) => fmtHours(v)} data={bk.rows.map((r) => ({ x: r.date, y: r.sleep_h }))} />
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">HRV{per}</h2><span className="card-meta">ms</span></div>
                <LineChart label="HRV" xLabel={x} tipFmt={(v) => `${fmtNum(v, 1)} ms`} data={bk.rows.map((r) => ({ x: r.date, y: r.hrv_ms }))} />
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Resting heart rate{per}</h2><span className="card-meta">bpm</span></div>
                <LineChart label="RHR" xLabel={x} color="#e76624" tipFmt={(v) => `${Math.round(v)} bpm`} data={bk.rows.map((r) => ({ x: r.date, y: r.resting_hr }))} />
              </div>
            </section>
          </div>
        )}
      </main>
    </>
  );
}
