'use client';
export type Period = 'week' | 'month' | 'year' | 'all';
const LABELS: Record<Period, string> = { week: 'Week', month: 'Month', year: 'Year', all: 'All time' };

/** Week / Month / Year / All time switcher with ‹ label › navigation. */
export default function PeriodNav({ period, label, prev, next, onPeriod, onAnchor }: {
  period: Period; label?: string; prev?: string | null; next?: string | null;
  onPeriod: (p: Period) => void; onAnchor: (anchor: string | null) => void;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <div className="seg" role="group" aria-label="Period">
        {(Object.keys(LABELS) as Period[]).map((p) => <button key={p} className={p === period ? 'on' : ''} onClick={() => onPeriod(p)}>{LABELS[p]}</button>)}
      </div>
      {period !== 'all' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button className="btn btn-icon" disabled={!prev} onClick={() => prev && onAnchor(prev)} aria-label="Previous">‹</button>
          <span className="tnum" style={{ minWidth: 150, textAlign: 'center', fontWeight: 600 }}>{label ?? '…'}</span>
          <button className="btn btn-icon" disabled={!next} onClick={() => next && onAnchor(next)} aria-label="Next">›</button>
          {next && <button className="btn btn-ghost" onClick={() => onAnchor(null)}>Now</button>}
        </div>
      )}
    </div>
  );
}
