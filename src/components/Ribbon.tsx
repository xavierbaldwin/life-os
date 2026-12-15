'use client';
import { useState } from 'react';
import { useWidth } from './charts';
import { LABEL_META, fmtClock, fmtDur, type Label } from './ui';

export interface RibbonSeg { label: Label; start: number; end: number; placeName: string | null }

export default function Ribbon({ segments, dayStart, dayEnd, tz, isToday, hovered, onHover }: {
  segments: RibbonSeg[]; dayStart: number; dayEnd: number; tz: string; isToday: boolean;
  hovered: number | null; onHover: (i: number | null) => void;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<{ x: number; i: number } | null>(null);
  const span = dayEnd - dayStart;
  const H = 34;
  const px = (t: number) => ((t - dayStart) / span) * w;
  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24];
  const now = Date.now();

  return (
    <div className="ribbon-wrap" ref={ref}>
      {w > 0 && (
        <svg width={w} height={H + 22} onMouseLeave={() => { setTip(null); onHover(null); }}>
          <rect x={0} y={0} width={w} height={H} rx={8} fill="var(--surface-2)" />
          {segments.map((s, i) => {
            const x0 = px(s.start) + 1;
            const x1 = px(s.end) - 1; // 2px gap between neighbours
            if (x1 - x0 < 0.5) return null;
            const dim = hovered != null && hovered !== i;
            return (
              <rect key={i} x={x0} y={0} width={x1 - x0} height={H} rx={Math.min(4, (x1 - x0) / 2)}
                fill={LABEL_META[s.label].color} opacity={dim ? 0.35 : 1}
                onMouseMove={() => { setTip({ x: (x0 + x1) / 2, i }); onHover(i); }} />
            );
          })}
          {isToday && now > dayStart && now < dayEnd && (
            <g>
              <line x1={px(now)} x2={px(now)} y1={-3} y2={H + 3} stroke="var(--text)" strokeWidth={2} />
            </g>
          )}
          {hours.map((h) => {
            const x = (h / 24) * w;
            const lbl = h === 0 || h === 24 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`;
            return (
              <text key={h} x={Math.min(Math.max(x, 10), w - 10)} y={H + 16} textAnchor="middle" fontSize={11} fill="var(--text-3)">{lbl}</text>
            );
          })}
        </svg>
      )}
      {tip && segments[tip.i] && (
        <div className="tooltip" style={{ left: Math.min(Math.max(tip.x, 90), w - 90), top: 0 }}>
          <div className="tt-title">{fmtClock(segments[tip.i].start, tz)} – {fmtClock(segments[tip.i].end, tz)}</div>
          <div className="tt-row">
            <span className="dot" style={{ background: LABEL_META[segments[tip.i].label].color }} />
            <span>{segments[tip.i].placeName || LABEL_META[segments[tip.i].label].name}</span>
            <b>{fmtDur((segments[tip.i].end - segments[tip.i].start) / 60_000)}</b>
          </div>
        </div>
      )}
    </div>
  );
}
