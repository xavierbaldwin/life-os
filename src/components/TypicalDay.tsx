'use client';
// "Typical day": for every 15-minute slot, the share of days you were in each category.
import { useState } from 'react';
import { useWidth } from './charts';
import { catIndex, type Cat } from './ui';

export default function TypicalDay({ profile, categories, slotMinutes, height = 200, focus }: {
  profile: Record<string, number[]>; categories: Cat[]; slotMinutes: number; height?: number; focus?: number | null;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const ix = catIndex(categories);
  const order = categories.filter((c) => c.key !== 'unknown' && profile[c.id]).sort((a, b) => a.sort - b.sort);
  const slots = Math.round((24 * 60) / slotMinutes);
  const padL = 36, padB = 20, padT = 4;
  const iw = Math.max(10, w - padL);
  const ih = height - padB - padT;
  const colW = iw / slots;
  const label = (i: number) => { const m = i * slotMinutes; const h = Math.floor(m / 60); const mm = String(m % 60).padStart(2, '0'); return `${h % 12 === 0 ? 12 : h % 12}:${mm}${h < 12 ? 'am' : 'pm'}`; };

  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHi(null)}
      onMouseMove={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); const i = Math.floor((e.clientX - r.left - padL) / colW); setHi(i >= 0 && i < slots ? i : null); }}>
      {w > 0 && (
        <svg width={w} height={height}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={padL} x2={w} y1={padT + ih - f * ih} y2={padT + ih - f * ih} stroke={f === 0 ? 'var(--axis)' : 'var(--grid)'} />
              <text x={padL - 6} y={padT + ih - f * ih} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--text-3)">{Math.round(f * 100)}%</text>
            </g>
          ))}
          {Array.from({ length: slots }, (_, i) => {
            let acc = 0;
            return (
              <g key={i} opacity={hi == null || hi === i ? 1 : 0.55}>
                {order.map((c) => {
                  const v = Math.min(profile[c.id]?.[i] ?? 0, 1 - acc);
                  if (v <= 0) return null;
                  const y1 = padT + ih - (acc + v) * ih;
                  const hh = v * ih;
                  acc += v;
                  return <rect key={c.id} x={padL + i * colW} y={y1} width={Math.max(0.5, colW - (colW > 4 ? 1 : 0))} height={hh} fill={c.color} opacity={focus != null && focus !== c.id ? 0.18 : 1} />;
                })}
              </g>
            );
          })}
          {[0, 6, 12, 18, 24].map((h) => (
            <text key={h} x={Math.min(w - 12, Math.max(padL + 10, padL + (h / 24) * iw))} y={height - 5} textAnchor="middle" fontSize={11} fill="var(--text-3)">{h === 0 || h === 24 ? '12a' : h === 12 ? '12p' : h < 12 ? `${h}a` : `${h - 12}p`}</text>
          ))}
        </svg>
      )}
      {hi != null && w > 0 && (
        <div className="tooltip" style={{ left: Math.min(Math.max(padL + (hi + 0.5) * colW, 110), w - 110), top: 4 }}>
          <div className="tt-title">{label(hi)} – {label(hi + 1)}</div>
          {order.map((c) => ({ c, v: profile[c.id]?.[hi] ?? 0 })).filter((x) => x.v >= 0.01).sort((a, b) => b.v - a.v).slice(0, 5).map(({ c, v }) => (
            <div className="tt-row" key={c.id}><span className="dot" style={{ background: c.color }} /><span>{ix.get(c.id).name}</span><b>{Math.round(v * 100)}%</b></div>
          ))}
        </div>
      )}
    </div>
  );
}
