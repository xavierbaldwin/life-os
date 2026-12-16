'use client';
import { fmtDur } from './ui';

export interface BreakdownRow { id: number; name: string; color: string; minutes: number; sub?: string }

/** Ranked category list: dot · name · bar · hours · % of total. */
export default function Breakdown({ rows, total, hovered, onHover, maxBar, onSelect }: {
  rows: BreakdownRow[]; total: number; hovered?: number | null; onHover?: (id: number | null) => void; maxBar?: number; onSelect?: (id: number) => void;
}) {
  const max = maxBar ?? Math.max(1, ...rows.map((r) => r.minutes));
  return (
    <div className="breakdown" onMouseLeave={() => onHover?.(null)}>
      {rows.map((r) => (
        <div key={r.id} className={`bd-row ${hovered === r.id ? 'hl' : ''}`} onMouseEnter={() => onHover?.(r.id)} onClick={() => onSelect?.(r.id)} style={onSelect ? { cursor: 'pointer' } : undefined}>
          <span className="dot" style={{ background: r.color, width: 10, height: 10 }} />
          <span className="bd-name">{r.name}{r.sub && <span className="faint" style={{ fontSize: 12 }}> · {r.sub}</span>}</span>
          <div className="bd-track"><div className="bd-fill" style={{ width: `${(r.minutes / max) * 100}%`, background: r.color }} /></div>
          <span className="bd-h">{fmtDur(r.minutes)}</span>
          <span className="bd-pct">{total > 0 ? Math.round((r.minutes / total) * 100) : 0}%</span>
        </div>
      ))}
    </div>
  );
}
