'use client';
// A 24-hour strip coloured by category. Used big on the Day view and small (one per day) on the Time grid.
import { useState } from 'react';
import { useWidth } from './charts';
import { fmtClock, fmtDur } from './ui';

export interface RibbonSeg { start: number; end: number; color: string; title: string; sub?: string }

export default function Ribbon({ segments, dayStart, dayEnd, tz, height = 44, showNow = false, showHours = true, hovered = null, onHover, radius = 8, isDim }: {
  segments: RibbonSeg[]; dayStart: number; dayEnd: number; tz: string; height?: number; showNow?: boolean; showHours?: boolean;
  hovered?: number | null; onHover?: (i: number | null) => void; radius?: number; isDim?: (i: number) => boolean;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<{ x: number; i: number } | null>(null);
  const span = dayEnd - dayStart;
  const px = (t: number) => ((t - dayStart) / span) * w;
  const now = Date.now();
  const H = height;
  const gap = H >= 24 ? 1 : 0.5;

  return (
    <div className="ribbon-wrap" ref={ref}>
      {w > 0 && (
        <svg width={w} height={H + (showHours ? 20 : 0)} onMouseLeave={() => { setTip(null); onHover?.(null); }} style={{ display: 'block' }}>
          <rect x={0} y={0} width={w} height={H} rx={radius} fill="var(--surface-2)" />
          {segments.map((s, i) => {
            const x0 = px(Math.max(s.start, dayStart)) + gap;
            const x1 = px(Math.min(s.end, dayEnd)) - gap;
            if (x1 - x0 < 0.3) return null;
            const dim = isDim ? isDim(i) : hovered != null && hovered !== i;
            return (
              <rect key={i} x={x0} y={0} width={x1 - x0} height={H} rx={Math.min(H >= 24 ? 4 : 2, (x1 - x0) / 2)}
                fill={s.color} opacity={dim ? 0.3 : 1}
                onMouseMove={() => { setTip({ x: (x0 + x1) / 2, i }); onHover?.(i); }} />
            );
          })}
          {showNow && now > dayStart && now < dayEnd && <line x1={px(now)} x2={px(now)} y1={-3} y2={H + 3} stroke="var(--text)" strokeWidth={2} />}
          {showHours && [0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => {
            const x = (h / 24) * w;
            const lbl = h === 0 || h === 24 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`;
            return <text key={h} x={Math.min(Math.max(x, 10), w - 10)} y={H + 15} textAnchor="middle" fontSize={11} fill="var(--text-3)">{lbl}</text>;
          })}
        </svg>
      )}
      {tip && segments[tip.i] && (
        <div className="tooltip" style={{ left: Math.min(Math.max(tip.x, 100), w - 100), top: 0 }}>
          <div className="tt-title">{fmtClock(segments[tip.i].start, tz)} – {fmtClock(segments[tip.i].end, tz)}</div>
          <div className="tt-row">
            <span className="dot" style={{ background: segments[tip.i].color }} />
            <span>{segments[tip.i].title}</span>
            <b>{fmtDur((segments[tip.i].end - segments[tip.i].start) / 60_000)}</b>
          </div>
          {segments[tip.i].sub && <div className="tt-title" style={{ marginTop: 3, marginBottom: 0 }}>{segments[tip.i].sub}</div>}
        </div>
      )}
    </div>
  );
}
