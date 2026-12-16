'use client';
import { useEffect, useMemo, useState } from 'react';
import TopBar from './TopBar';
import { useWidth } from './charts';
import { api, shortDate } from './ui';
import {
  STEPS, TOTAL_HRS, summarize, clockOf, holidays, addDaysIso, toDate,
  type ApprState, type ApprSummary, type MonthRow, type WeekRow,
} from '@/lib/apprentice-core';

const WORK = '#e24d8b', OFF = '#00a888', SCHOOL = '#d28e05';
type Site = Record<string, { hours: number; days: number }>;

const f1 = (n: number) => n.toLocaleString('en-CA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f2 = (n: number) => n.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pad = (n: number) => String(n).padStart(2, '0');
const longD = (iso: string) => new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(toDate(iso));
const dayD = (iso: string) => new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(toDate(iso));
const yr = (iso: string) => iso.slice(0, 4);

export default function HoursView() {
  const [state, setState] = useState<ApprState | null>(null);
  const [site, setSite] = useState<Site>({});
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = (p?: Promise<{ state: ApprState; site: Site }>) =>
    (p ?? api<{ state: ApprState; site: Site }>('/api/data/hours')).then((r) => { setState(r.state); setSite(r.site); setErr(null); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const post = (body: object) => load(api('/api/data/hours', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));

  // the projection is cheap (a few thousand days), so it reruns with every tick and the live hours stay exact
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const s = useMemo(() => (state ? summarize(state) : null), [state, now]);
  const live = s;
  if (err && !state) return (<><TopBar /><main className="shell"><div className="notice" style={{ marginTop: 24 }}>{err}</div></main></>);
  if (!s || !live || !state) return (<><TopBar /><main className="shell"><div className="skeleton" style={{ height: 420, marginTop: 24 }} /></main></>);

  return (
    <>
      <TopBar />
      <main className="shell">
        <div className="page-head">
          <h1 className="page-title">Apprenticeship hours</h1>
          <span className="page-sub">IBEW 353 · EATA ICI · started May 5, 2026</span>
        </div>

        <div className="grid grid-main">
          <div className="grid" style={{ alignContent: 'start' }}>
            <Countdown s={live} now={now} />
            <LogCard s={s} />
          </div>
          <Road s={s} state={state} onSchool={(level, start, end) => post({ action: 'school', level, start, end })} />
        </div>

        <div className="card" style={{ marginTop: 14 }}>
          <div className="card-head">
            <h2 className="card-title">Hours by month</h2>
            <span className="card-meta">work-months start the Sunday before the 1st</span>
          </div>
          <MonthChart months={s.months} />
        </div>

        <div className="grid grid-main" style={{ marginTop: 14 }}>
          <WeekLog s={s} site={site} onSave={(date, hours) => post({ action: 'week', date, hours })} onNote={(date, note) => post({ action: 'note', date, note })} />
          <div className="grid" style={{ alignContent: 'start' }}>
            <DaysOff state={state} today={s.now.iso} onAdd={(from, to, label) => post({ action: 'dayoff', from, to, label })} onRemove={(day) => post({ action: 'removeDayoff', day })} />
          </div>
        </div>
        {err && <div className="notice" style={{ marginTop: 14 }}>{err}</div>}
      </main>
    </>
  );
}

// ---------------------------------------------------------------- countdown
function Countdown({ s, now }: { s: ApprSummary; now: number }) {
  const step = STEPS[s.step];
  const len = step.hi - step.lo;
  const left = s.target ? Math.max(0, s.target.at - now) : 0;
  const sec = Math.floor(left / 1000);
  const units = [
    { v: String(Math.floor(sec / 86400)), l: 'days' },
    { v: pad(Math.floor((sec % 86400) / 3600)), l: 'hours' },
    { v: pad(Math.floor((sec % 3600) / 60)), l: 'min' },
    { v: pad(sec % 60), l: 'sec' },
  ];
  const t = s.today;
  const shift = t.onShift ? `On shift · clocking live · ${f2(t.today)} hrs today`
    : t.workday && t.today >= 7.5 ? `Shift done · ${f2(t.today)} hrs today`
    : t.workday ? 'Shift starts 7:00 AM' : 'Off the clock';

  return (
    <section className="card hrs-hero">
      <h2 className="hero-title">Countdown to {step.to}</h2>
      <div className="hrs-count" aria-live="off">
        {units.map((u) => (
          <div key={u.l} className="hrs-unit"><span className="hrs-num">{u.v}</span><span className="hrs-lab">{u.l}</span></div>
        ))}
      </div>
      <div className="hrs-target">
        {step.hi.toLocaleString()} hrs projected <b>{s.target ? `${longD(s.target.date)} · ${clockOf(s.target.min)}` : '—'}</b>{s.target && s.target.min < 14 * 60 + 45 ? ', partway through that shift' : ', end of shift'}
        {s.step > 0 && <span className="pill" style={{ marginLeft: 8 }}><span className="dot" style={{ background: OFF }} />{STEPS[s.step - 1].to} reached</span>}
      </div>

      <div className="hrs-progress-head">
        <div>
          <span className="hrs-big tnum">{f2(s.inStep)}</span>
          <span className="faint"> of {len.toLocaleString()} hrs this step</span>
        </div>
        <span className={`pill ${t.onShift ? 'pill-live' : ''}`}><span className="dot" style={{ background: t.onShift ? WORK : 'var(--text-3)' }} />{shift}</span>
      </div>
      <HourGrid done={s.inStep} logged={Math.max(0, s.logged - step.lo)} len={len} />
      <div className="hrs-legend">
        <span><i style={{ background: WORK }} />Logged</span>
        <span><i style={{ background: WORK, opacity: 0.5 }} />Clocked since last log</span>
        <span><i style={{ background: 'var(--surface-3)' }} />To go</span>
        <span className="faint">each square is 25 hrs</span>
      </div>

      <div className="mini-grid hrs-figs">
        <Fig label="Remaining" value={f1(s.remaining)} unit="hrs" />
        <Fig label="Complete" value={(s.pct * 100).toFixed(1)} unit="%" />
        <Fig label="Work days left" value={s.target ? String(s.target.workDays) : '—'} />
        <Fig label="Weeks to go" value={(left / 604800000).toFixed(1)} />
        <Fig label="Logged" value={f1(s.logged)} sub={s.estimated > 0 ? `+ ${f1(s.estimated)} clocked, not logged yet` : 'all weeks logged'} />
        <Fig label="Next day off" value={s.nextOff ? dayD(s.nextOff.date) : '—'} sub={s.nextOff?.label} small />
      </div>
    </section>
  );
}

function Fig({ label, value, unit, sub, small }: { label: string; value: string; unit?: string; sub?: string; small?: boolean }) {
  return (
    <div className="mini">
      <div className="mini-lbl">{label}</div>
      <div className="mini-val" style={small ? { fontSize: 17 } : undefined}>{value}{unit && <span className="stat-unit">{unit}</span>}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

function HourGrid({ done, logged, len }: { done: number; logged: number; len: number }) {
  const n = Math.round(len / 25);
  const [ref, w] = useWidth<HTMLDivElement>();
  const rows = w && w < 520 ? 6 : 3;
  const cols = Math.ceil(n / rows);
  const per = cols * 25;
  return (
    <div className="hrs-grid" ref={ref}>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="hrs-row">
          <div className="hrs-cells" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {Array.from({ length: cols }, (_, c) => {
              const j = r * cols + c;
              if (j >= n) return <span key={c} />;
              const fl = Math.max(0, Math.min(1, (logged - j * 25) / 25));
              const fd = Math.max(0, Math.min(1, (done - j * 25) / 25));
              return (
                <div key={c} className="hrs-cell" title={`${(j * 25).toLocaleString()}–${((j + 1) * 25).toLocaleString()} hrs`}>
                  <i style={{ width: `${fd * 100}%`, background: WORK, opacity: 0.5 }} />
                  <i style={{ width: `${fl * 100}%`, background: WORK }} />
                </div>
              );
            })}
          </div>
          <span className="hrs-rl tnum">{(r * per).toLocaleString()}–{Math.min(len, (r + 1) * per).toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- road to 309A
function Road({ s, state, onSchool }: { s: ApprSummary; state: ApprState; onSchool: (level: number, start: string | null, end: string | null) => void }) {
  const [edit, setEdit] = useState(false);
  const hrs = s.total;
  const range = (a: string | null, b: string | null) => (a && b ? `${shortDate(a)}${yr(a) !== yr(b) ? ` ${yr(a)}` : ''} – ${shortDate(b)} ${yr(b)}` : 'Dates to come');
  return (
    <section className="card hrs-road">
      <div className="card-head">
        <h2 className="card-title">Road to 309A</h2>
        <button className="btn btn-ghost tag-btn" onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Book school'}</button>
      </div>
      <div className="hrs-all">
        <div className="hrs-all-track">
          {STEPS.map((st, i) => {
            const f = Math.max(0, Math.min(1, (hrs - st.lo) / (st.hi - st.lo)));
            return (
              <div key={i} className="hrs-all-seg" style={{ flex: st.hi - st.lo }} title={`${st.name}: ${(f * 100).toFixed(0)}%`}>
                <i style={{ width: `${f * 100}%` }} />
              </div>
            );
          })}
        </div>
        <div className="hrs-all-meta tnum"><b>{(Math.min(1, hrs / TOTAL_HRS) * 100).toFixed(1)}%</b> of {TOTAL_HRS.toLocaleString()} hrs · {f1(Math.max(0, TOTAL_HRS - hrs))} to go</div>
      </div>

      <ol className="hrs-steps">
        {STEPS.map((st, i) => {
          const m = s.milestones[i];
          const cur = s.step === i && !m.done;
          const all = Math.max(0, Math.min(1, hrs / st.hi));
          const sb = s.school.find((b) => b.level === i); // level i sits between milestone i-1 and i
          const today = s.now.iso;
          return (
            <li key={i}>
              {sb && (
                <div className={`hrs-school ${sb.end && sb.end < today ? 'done' : ''} ${sb.start && sb.start <= today && today <= (sb.end ?? '') ? 'now' : ''}`}>
                  <div className="hrs-ms-top">
                    <span><span className="dot" style={{ background: SCHOOL, marginRight: 8 }} />Trade school · Level {sb.level}</span>
                    <span className="tnum">{sb.end && sb.end < today ? 'Done' : range(sb.start, sb.end)}</span>
                  </div>
                  <div className="hrs-ms-meta"><span>{sb.weeks} weeks · {sb.hrs} hrs, counted in the term</span><span>{sb.booked ? 'Booked' : <span className="est" style={{ marginLeft: 0 }}>Estimated</span>}</span></div>
                  {edit && <SchoolEdit level={sb.level} booked={state.school.find((x) => x.level === sb.level)} onSave={onSchool} />}
                </div>
              )}
              <div className={`hrs-ms ${cur ? 'now' : ''} ${m.done ? 'done' : ''}`}>
                <div className="hrs-ms-top">
                  <span className="hrs-ms-name">{st.name}</span>
                  <span className="hrs-ms-date tnum">{m.done ? 'Done' : m.date ? longD(m.date) : '—'}</span>
                </div>
                <div className="hrs-ms-bar"><i style={{ width: `${all * 100}%` }} /></div>
                <div className="hrs-ms-meta tnum">
                  <span>{f1(Math.min(hrs, st.hi))} / {st.hi.toLocaleString()} hrs{!m.done && m.workDays ? ` · ${m.workDays.toLocaleString()} work days` : ''}</span>
                  <span>Pay {st.wage}</span>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="faint" style={{ fontSize: 12, margin: '12px 0 0' }}>
        Projected at 7.5 hrs a workday (6 during school), skipping weekends, Ontario ICI stat holidays and your days off. Terms are 1,650 hrs: 1,800 less 150 high-school credit each. Unbooked school levels sit the Monday after the milestone before them.
      </p>
    </section>
  );
}

function SchoolEdit({ level, booked, onSave }: { level: number; booked?: { start: string; end: string }; onSave: (level: number, start: string | null, end: string | null) => void }) {
  const [a, setA] = useState(booked?.start ?? '');
  const [b, setB] = useState(booked?.end ?? '');
  return (
    <div className="field-row" style={{ marginTop: 8 }}>
      <input className="input" type="date" value={a} onChange={(e) => setA(e.target.value)} style={{ flex: 1, minWidth: 130 }} aria-label={`Level ${level} start`} />
      <input className="input" type="date" value={b} onChange={(e) => setB(e.target.value)} style={{ flex: 1, minWidth: 130 }} aria-label={`Level ${level} end`} />
      <button className="btn" disabled={!a || !b} onClick={() => onSave(level, a, b)}>Save</button>
      {booked && <button className="btn btn-ghost" onClick={() => { setA(''); setB(''); onSave(level, null, null); }}>Clear</button>}
    </div>
  );
}

// ---------------------------------------------------------------- monthly chart
function MonthChart({ months }: { months: MonthRow[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const H = 220, P = { l: 40, r: 8, t: 10, b: 34 };
  const max = Math.max(200, ...months.map((m) => m.logged + m.estimated + m.projected));
  const yMax = Math.ceil(max / 50) * 50;
  const iw = Math.max(10, w - P.l - P.r), ih = H - P.t - P.b;
  const step = iw / Math.max(1, months.length);
  const bw = Math.max(6, Math.min(44, step - 6));
  const y = (v: number) => P.t + ih - (v / yMax) * ih;
  const short = (m: MonthRow) => (m.key === 'orientation' ? 'Orient.' : new Intl.DateTimeFormat('en-CA', { month: 'short', timeZone: 'UTC' }).format(toDate(m.key + '-15')));
  const showYear = (i: number) => i > 0 && months[i].key.slice(0, 4) !== months[i - 1].key.slice(0, 4) && months[i - 1].key !== 'orientation';
  const bar = (x0: number, top: number, bottom: number, roundTop: boolean) => {
    const h = Math.max(0, bottom - top), r = roundTop ? Math.min(4, bw / 2, h) : 0;
    return `M${x0},${bottom} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + bw - r} Q${x0 + bw},${top} ${x0 + bw},${top + r} V${bottom} Z`;
  };
  const m = hi != null ? months[hi] : null;
  return (
    <div>
      <div className="legend" style={{ marginTop: 0, marginBottom: 8 }}>
        <span className="legend-item"><span className="dot" style={{ background: WORK }} />Logged</span>
        <span className="legend-item"><span className="dot" style={{ background: WORK, opacity: 0.5 }} />Clocked, not logged</span>
        <span className="legend-item"><span className="dot hrs-hatch" />Projected</span>
      </div>
      <div className="chart" ref={ref} onMouseLeave={() => setHi(null)}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left - P.l) / step); setHi(i >= 0 && i < months.length ? i : null); }}>
        {w > 0 && (
          <svg width={w} height={H} role="img" aria-label="Apprenticeship hours per month">
            <defs>
              <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill={WORK} opacity="0.12" />
                <line x1="0" y1="0" x2="0" y2="6" stroke={WORK} strokeWidth="2" opacity="0.55" />
              </pattern>
            </defs>
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={P.l} x2={w - P.r} y1={y(yMax * f)} y2={y(yMax * f)} stroke={f === 0 ? 'var(--axis)' : 'var(--grid)'} />
                <text x={P.l - 8} y={y(yMax * f)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--text-3)" className="tnum">{yMax * f}</text>
              </g>
            ))}
            {months.map((mm, i) => {
              const x0 = P.l + step * i + (step - bw) / 2;
              const a = mm.logged, b = a + mm.estimated, c = b + mm.projected;
              const dim = hi != null && hi !== i ? 0.45 : 1;
              return (
                <g key={mm.key} opacity={dim}>
                  {mm.projected > 0 && <path d={bar(x0, y(c), y(b) - (b > 0 ? 2 : 0), true)} fill="url(#hatch)" />}
                  {mm.estimated > 0 && <path d={bar(x0, y(b), y(a) - (a > 0 ? 2 : 0), mm.projected <= 0)} fill={WORK} opacity={0.5} />}
                  {a > 0 && <path d={bar(x0, y(a), y(0), mm.estimated <= 0 && mm.projected <= 0)} fill={WORK} />}
                  {(step >= 34 || i % 2 === 0) && (
                    <text x={x0 + bw / 2} y={H - 18} textAnchor="middle" fontSize={11} fill="var(--text-3)">{short(mm)}</text>
                  )}
                  {showYear(i) && <text x={x0 + bw / 2} y={H - 4} textAnchor="middle" fontSize={10.5} fill="var(--text-3)">{mm.key.slice(0, 4)}</text>}
                </g>
              );
            })}
          </svg>
        )}
        {m && hi != null && (
          <div className="tooltip" style={{ left: P.l + step * (hi + 0.5), top: P.t + 4 }}>
            <div className="tt-title">{m.label}{m.dates && m.dates !== '—' ? ` · ${m.dates}` : ''}</div>
            {m.logged > 0 && <div className="tt-row"><span className="dot" style={{ background: WORK }} /><span>Logged</span><b>{f1(m.logged)}</b></div>}
            {m.estimated > 0 && <div className="tt-row"><span className="dot" style={{ background: WORK, opacity: 0.5 }} /><span>Clocked, not logged</span><b>{f1(m.estimated)}</b></div>}
            {m.projected > 0 && <div className="tt-row"><span className="dot hrs-hatch" /><span>Projected</span><b>{f1(m.projected)}</b></div>}
            <div className="tt-row"><span /><span>Total</span><b>{f1(m.logged + m.estimated + m.projected)}</b></div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- weekly log
function WeekLog({ s, site, onSave, onNote }: { s: ApprSummary; site: Site; onSave: (date: string, hours: number | null) => void; onNote: (date: string, note: string) => void }) {
  const [all, setAll] = useState(false);
  const thisMon = s.weeks.find((w) => w.status === 'this week')?.week ?? s.now.iso;
  const idx = s.weeks.findIndex((w) => w.week >= thisMon);
  const shown = all ? s.weeks : s.weeks.slice(Math.max(0, idx - 6), idx + 5);
  const anySite = Object.keys(site).length > 0;
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Weekly log</h2>
        <span className="card-meta">type actual hours · blank weeks count at the schedule</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="table hrs-table">
          <thead><tr>
            <th>Week of</th><th className="num hide-sm">Sched.</th><th className="num">Actual</th>
            {anySite && <th className="num" title="Time at Work-tagged places, from GPS">On site</th>}
            <th className="num hide-sm">Cumulative</th><th>Status</th><th className="hide-sm">Days off · note</th>
          </tr></thead>
          <tbody>
            {shown.map((w) => <WeekRowView key={w.week} w={w} thisYear={s.now.iso.slice(0, 4)} site={site[w.week]} anySite={anySite} onSave={onSave} onNote={onNote} />)}
          </tbody>
        </table>
      </div>
      {s.weeks.length > shown.length || all ? (
        <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={() => setAll(!all)}>{all ? 'Show recent weeks' : `Show all ${s.weeks.length} weeks to ${STEPS[s.step].to}`}</button>
      ) : null}
    </section>
  );
}

function WeekRowView({ w, site, anySite, thisYear, onSave, onNote }: { w: WeekRow; site?: { hours: number; days: number }; anySite: boolean; thisYear: string; onSave: (date: string, hours: number | null) => void; onNote: (date: string, note: string) => void }) {
  const [v, setV] = useState(w.actual != null ? String(w.actual) : '');
  const [note, setNote] = useState(w.note ?? '');
  useEffect(() => { setV(w.actual != null ? String(w.actual) : ''); setNote(w.note ?? ''); }, [w.actual, w.note]);
  const commit = () => {
    const t = v.trim();
    const n = t === '' ? null : Number(t);
    if (n === w.actual || (n != null && !Number.isFinite(n))) return;
    onSave(w.week, n);
  };
  const statusColor = w.status === 'logged' ? WORK : w.status === 'not logged' ? 'var(--warn)' : w.status === 'this week' ? WORK : 'var(--text-3)';
  const future = w.status === 'projected';
  return (
    <tr className={future ? 'hrs-future' : ''}>
      <td className="tnum" style={{ whiteSpace: 'nowrap' }}>{shortDate(w.week)}{w.week.slice(0, 4) !== thisYear ? <span className="faint"> ’{w.week.slice(2, 4)}</span> : ''}</td>
      <td className="num hide-sm">{f1(w.scheduled)}</td>
      <td className="num">
        <input className="input hrs-in tnum" inputMode="decimal" value={v} placeholder={w.live != null ? f1(w.live) : f1(w.scheduled)}
          onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          aria-label={`Actual hours, week of ${w.week}`} />
      </td>
      {anySite && <td className="num faint">{site ? f1(site.hours) : ''}</td>}
      <td className="num tnum hide-sm">{f1(w.cumulative)}</td>
      <td style={{ whiteSpace: 'nowrap' }}><span className="dot" style={{ background: statusColor, marginRight: 6, opacity: future ? 0.5 : 1 }} />{w.cumulative >= 1800 && w.cumulative - (w.actual ?? w.scheduled) < 1800 ? '1,800 here' : w.status}</td>
      <td className="hide-sm">
        {w.offs.length > 0 && <span className="pill" style={{ marginRight: 6 }}><span className="dot" style={{ background: OFF }} />{w.offs.join(', ')}</span>}
        {w.actual != null ? (
          <input className="input hrs-note" value={note} placeholder="note" onChange={(e) => setNote(e.target.value)}
            onBlur={() => { if (note !== (w.note ?? '')) onNote(w.week, note); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        ) : null}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------- log card + days off
function LogCard({ s }: { s: ApprSummary }) {
  const c = s.logCard;
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Log card · {c.label}</h2>
        <span className="card-meta">{shortDate(c.start)} – {shortDate(c.end)}</span>
      </div>
      <div className="stat-value tnum">{f1(c.hours)}<span className="stat-unit">hrs so far</span></div>
      {s.estimated > 0 && <div className="stat-sub">includes {f1(s.estimated)} clocked, not logged yet</div>}
      <div className="tile-split">
        <span>Send <b>{dayD(c.send)}</b></span>
        <span>Last day <b>{dayD(c.deadline)}</b></span>
      </div>
      {s.unloggedWeeks.length > 0 && (
        <div className="notice" style={{ marginTop: 12 }}>
          {s.unloggedWeeks.length === 1 ? 'Week of ' : 'Weeks of '}{s.unloggedWeeks.map(shortDate).join(', ')} not logged yet. They count at the standard schedule until you enter actuals.
        </div>
      )}
    </section>
  );
}

function DaysOff({ state, today, onAdd, onRemove }: { state: ApprState; today: string; onAdd: (from: string, to: string, label: string) => void; onRemove: (day: string) => void }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [label, setLabel] = useState('Vacation');
  const horizon = addDaysIso(today, 400);
  const list: { day: string; label: string; mine: boolean }[] = [];
  for (let y = Number(today.slice(0, 4)); y <= Number(horizon.slice(0, 4)); y++) for (const [day, name] of holidays(y)) if (day >= today && day <= horizon) list.push({ day, label: name, mine: false });
  for (const d of state.daysOff) if (d.day >= today) list.push({ day: d.day, label: d.label, mine: true });
  list.sort((a, b) => a.day.localeCompare(b.day));
  // group consecutive own days with the same label
  const groups: { from: string; to: string; label: string; mine: boolean; days: string[] }[] = [];
  for (const d of list) {
    const g = groups[groups.length - 1];
    let next = g ? addDaysIso(g.to, 1) : '';
    while (g && [0, 6].includes(toDate(next).getUTCDay())) next = addDaysIso(next, 1);
    if (g && g.mine && d.mine && g.label === d.label && next === d.day) { g.to = d.day; g.days.push(d.day); }
    else groups.push({ from: d.day, to: d.day, label: d.label, mine: d.mine, days: [d.day] });
  }
  const [more, setMore] = useState(false);
  const shown = more ? groups : groups.slice(0, 7);
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Days off</h2>
        <span className="card-meta">stat holidays are built in</span>
      </div>
      <ul className="hrs-off">
        {shown.map((g) => (
          <li key={g.from}>
            <span className="dot" style={{ background: g.mine ? OFF : 'var(--text-3)' }} />
            <span className="tnum hrs-off-date">{g.from === g.to ? dayD(g.from) : `${dayD(g.from)} – ${shortDate(g.to)}`}</span>
            <span className="muted" style={{ flex: 1 }}>{g.label}{g.days.length > 1 ? ` · ${g.days.length} days` : ''}</span>
            {g.mine && <button className="btn btn-ghost tag-btn btn-danger" onClick={() => g.days.forEach(onRemove)} aria-label={`Remove ${g.label}`}>Remove</button>}
          </li>
        ))}
      </ul>
      {groups.length > 7 && <button className="btn btn-ghost" onClick={() => setMore(!more)}>{more ? 'Show fewer' : `Show all ${groups.length}`}</button>}
      <div className="hrs-off-form">
        <input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value); }} aria-label="First day off" />
        <input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="Last day off" />
        <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Vacation, sick, shutdown…" aria-label="Label" />
        <button className="btn btn-primary" disabled={!from} onClick={() => { onAdd(from, to || from, label || 'Day off'); setFrom(''); setTo(''); }}>Add days off</button>
      </div>
    </section>
  );
}
