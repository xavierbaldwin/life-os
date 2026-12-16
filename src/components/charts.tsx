'use client';
// Small dependency-free SVG charts with hover tooltips. One y-axis each, recessive grid, thin marks.
import { useEffect, useRef, useState, type ReactNode } from 'react';

export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((e) => setW(Math.floor(e[0].contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * p;
}

const PAD = { l: 40, r: 8, t: 8, b: 24 };

interface Frame {
  xs: string[];
  xLabel: (x: string) => string;
  yMax: number;
  yMin?: number;
  yFmt: (v: number) => string;
  height: number;
  width: number;
  children: (sc: { x: (i: number) => number; bw: number; y: (v: number) => number; ih: number }) => ReactNode;
}

function Axes({ xs, xLabel, yMax, yMin = 0, yFmt, height, width, children }: Frame) {
  const iw = Math.max(10, width - PAD.l - PAD.r);
  const ih = height - PAD.t - PAD.b;
  const step = iw / Math.max(1, xs.length);
  const x = (i: number) => PAD.l + step * i + step / 2;
  const y = (v: number) => PAD.t + ih - ((v - yMin) / (yMax - yMin || 1)) * ih;
  const ticks = [0, 0.5, 1].map((f) => yMin + (yMax - yMin) * f);
  const every = Math.max(1, Math.ceil(xs.length / Math.max(2, Math.floor(iw / 64))));
  return (
    <svg width={width} height={height} role="img">
      {ticks.map((tv, i) => (
        <g key={i}>
          <line x1={PAD.l} x2={width - PAD.r} y1={y(tv)} y2={y(tv)} stroke={i === 0 ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} />
          <text x={PAD.l - 8} y={y(tv)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--text-3)" className="tnum">{yFmt(tv)}</text>
        </g>
      ))}
      {xs.map((d, i) => (i % every === 0 || i === xs.length - 1) && (i === xs.length - 1 || xs.length - 1 - i >= every / 2) ? (
        <text key={d} x={x(i)} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--text-3)">{xLabel(d)}</text>
      ) : null)}
      {children({ x, bw: step, y, ih })}
    </svg>
  );
}

export interface Pt { x: string; y: number | null; color?: string }

function Tip({ left, top, title, rows }: { left: number; top: number; title: string; rows: { color?: string; label: string; value: string }[] }) {
  return (
    <div className="tooltip" style={{ left, top }}>
      <div className="tt-title">{title}</div>
      {rows.map((r) => (
        <div className="tt-row" key={r.label}>
          {r.color && <span className="dot" style={{ background: r.color }} />}
          <span>{r.label}</span>
          <b>{r.value}</b>
        </div>
      ))}
    </div>
  );
}

function hoverIndex(e: React.MouseEvent, width: number, n: number) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const px = e.clientX - r.left;
  const iw = width - PAD.l - PAD.r;
  const i = Math.floor(((px - PAD.l) / iw) * n);
  return i >= 0 && i < n ? i : null;
}

export function BarChart({ data, height = 180, color = 'var(--accent)', yFmt = (v) => String(Math.round(v)), tipFmt, label, xLabel, yMax }: {
  data: Pt[]; height?: number; color?: string; yFmt?: (v: number) => string; tipFmt?: (v: number) => string; label: string; xLabel: (x: string) => string; yMax?: number;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const max = yMax ?? niceMax(Math.max(0, ...data.map((d) => d.y ?? 0)));
  return (
    <div className="chart" ref={ref} onMouseMove={(e) => setHi(hoverIndex(e, w, data.length))} onMouseLeave={() => setHi(null)}>
      {w > 0 && (
        <Axes xs={data.map((d) => d.x)} xLabel={xLabel} yMax={max} yFmt={yFmt} height={height} width={w}>
          {({ x, bw, y }) => data.map((d, i) => {
            if (d.y == null) return null;
            const barW = Math.max(2, Math.min(28, bw - 2));
            const top = y(d.y);
            const h = Math.max(1, y(0) - top);
            const r = Math.min(4, barW / 2, h);
            const x0 = x(i) - barW / 2;
            // rounded data-end, square at the baseline
            const path = `M${x0},${y(0)} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + barW - r} Q${x0 + barW},${top} ${x0 + barW},${top + r} V${y(0)} Z`;
            return <path key={d.x} d={path} fill={d.color || color} opacity={hi == null || hi === i ? 1 : 0.45} />;
          })}
        </Axes>
      )}
      {hi != null && w > 0 && data[hi] && (
        <Tip left={PAD.l + ((w - PAD.l - PAD.r) / data.length) * (hi + 0.5)} top={PAD.t + 4}
          title={xLabel(data[hi].x)} rows={[{ color: data[hi].color || color, label, value: data[hi].y == null ? 'no data' : (tipFmt || yFmt)(data[hi].y!) }]} />
      )}
    </div>
  );
}

export function LineChart({ data, height = 180, color = 'var(--accent)', yFmt = (v) => String(Math.round(v)), tipFmt, label, xLabel, zeroBased = false }: {
  data: Pt[]; height?: number; color?: string; yFmt?: (v: number) => string; tipFmt?: (v: number) => string; label: string; xLabel: (x: string) => string; zeroBased?: boolean;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const vals = data.map((d) => d.y).filter((v): v is number => v != null);
  let lo = 0, hiV = vals.length ? niceMax(Math.max(...vals) * 1.05) : 1;
  if (!zeroBased && vals.length) {
    const mn = Math.min(...vals), mx = Math.max(...vals);
    const step = mx - mn > 40 ? 20 : mx - mn > 8 ? 10 : mx - mn > 2 ? 2 : 0.5;
    lo = Math.max(0, Math.floor((mn - (mx - mn) * 0.15) / step) * step);
    hiV = Math.ceil((mx + (mx - mn) * 0.15) / step) * step;
    if ((hiV - lo) / step % 2 === 1) hiV += step; // even span so the middle tick is a round number
    if (hiV <= lo) hiV = lo + step * 2;
  }
  return (
    <div className="chart" ref={ref} onMouseMove={(e) => setHi(hoverIndex(e, w, data.length))} onMouseLeave={() => setHi(null)}>
      {w > 0 && (
        <Axes xs={data.map((d) => d.x)} xLabel={xLabel} yMin={lo} yMax={hiV} yFmt={yFmt} height={height} width={w}>
          {({ x, y }) => {
            // break the line on missing days
            const parts: string[] = [];
            let cur = '';
            data.forEach((d, i) => {
              if (d.y == null) { if (cur) parts.push(cur); cur = ''; return; }
              cur += `${cur ? 'L' : 'M'}${x(i)},${y(d.y)}`;
            });
            if (cur) parts.push(cur);
            return (
              <g>
                {hi != null && <line x1={x(hi)} x2={x(hi)} y1={PAD.t} y2={height - PAD.b} stroke="var(--border-strong)" />}
                {parts.map((p, i) => <path key={i} d={p} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
                {data.map((d, i) => d.y == null ? null : (
                  <circle key={d.x} cx={x(i)} cy={y(d.y)} r={hi === i ? 4.5 : data.length <= 31 ? 2.5 : 0} fill={color} stroke="var(--surface)" strokeWidth={2} />
                ))}
              </g>
            );
          }}
        </Axes>
      )}
      {hi != null && w > 0 && data[hi] && (
        <Tip left={PAD.l + ((w - PAD.l - PAD.r) / data.length) * (hi + 0.5)} top={PAD.t + 4}
          title={xLabel(data[hi].x)} rows={[{ color, label, value: data[hi].y == null ? 'no data' : (tipFmt || yFmt)(data[hi].y!) }]} />
      )}
    </div>
  );
}

export interface StackKey { key: string; label: string; color: string }

export function StackedBars({ data, keys, height = 200, yFmt = (v) => String(Math.round(v)), tipFmt, xLabel, yMax }: {
  data: { x: string; parts: Record<string, number> | null }[]; keys: StackKey[]; height?: number; yFmt?: (v: number) => string; tipFmt?: (v: number) => string; xLabel: (x: string) => string; yMax?: number;
}) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hi, setHi] = useState<number | null>(null);
  const max = yMax ?? niceMax(Math.max(0, ...data.map((d) => (d.parts ? keys.reduce((s, k) => s + (d.parts![k.key] || 0), 0) : 0))));
  return (
    <div>
      <div className="chart" ref={ref} onMouseMove={(e) => setHi(hoverIndex(e, w, data.length))} onMouseLeave={() => setHi(null)}>
        {w > 0 && (
          <Axes xs={data.map((d) => d.x)} xLabel={xLabel} yMax={max} yFmt={yFmt} height={height} width={w}>
            {({ x, bw, y }) => data.map((d, i) => {
              if (!d.parts) return null;
              const barW = Math.max(2, Math.min(28, bw - 2));
              let acc = 0;
              return (
                <g key={d.x} opacity={hi == null || hi === i ? 1 : 0.45}>
                  {keys.map((k) => {
                    const v = d.parts![k.key] || 0;
                    if (v <= 0) return null;
                    const y0 = y(acc), y1 = y(acc + v);
                    acc += v;
                    const h = Math.max(0, y0 - y1 - 2); // 2px surface gap between segments
                    return h > 0 ? <rect key={k.key} x={x(i) - barW / 2} y={y1} width={barW} height={h} rx={1.5} fill={k.color} /> : null;
                  })}
                </g>
              );
            })}
          </Axes>
        )}
        {hi != null && w > 0 && data[hi] && (
          <Tip left={PAD.l + ((w - PAD.l - PAD.r) / data.length) * (hi + 0.5)} top={PAD.t + 4} title={xLabel(data[hi].x)}
            rows={data[hi].parts ? keys.filter((k) => (data[hi].parts![k.key] || 0) > 0).map((k) => ({ color: k.color, label: k.label, value: (tipFmt || yFmt)(data[hi].parts![k.key]) })) : [{ label: 'No data', value: '' }]} />
        )}
      </div>
      <div className="legend">
        {keys.map((k) => <span className="legend-item" key={k.key}><span className="dot" style={{ background: k.color }} />{k.label}</span>)}
      </div>
    </div>
  );
}
