'use client';
// Dependency-free colour picker: saturation/brightness square, hue slider, HEX and RGB inputs.
import { useEffect, useRef, useState } from 'react';

type RGB = { r: number; g: number; b: number };
type HSV = { h: number; s: number; v: number };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export function hexToRgb(hex: string): RGB | null {
  const m = hex.trim().replace(/^#/, '').match(/^([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}
export const rgbToHex = ({ r, g, b }: RGB) => '#' + [r, g, b].map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');
function rgbToHsv({ r, g, b }: RGB): HSV {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = 0;
  if (d) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}
function hsvToRgb({ h, s, v }: HSV): RGB {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

function useDrag(onMove: (fx: number, fy: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const handle = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el) return;
    const move = (ev: PointerEvent | React.PointerEvent) => {
      const r = el.getBoundingClientRect();
      onMove(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1));
    };
    move(e);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return { ref, onPointerDown: handle };
}

export default function ColorPicker({ value, onApply, onCancel }: { value: string; onApply: (hex: string) => void; onCancel: () => void }) {
  const [hsv, setHsv] = useState<HSV>(() => rgbToHsv(hexToRgb(value) ?? { r: 51, g: 140, b: 237 }));
  const rgb = hsvToRgb(hsv);
  const hex = rgbToHex(rgb);
  const [hexText, setHexText] = useState(hex);
  useEffect(() => setHexText(hex), [hex]);

  const sv = useDrag((fx, fy) => setHsv((p) => ({ ...p, s: fx, v: 1 - fy })));
  const hue = useDrag((fx) => setHsv((p) => ({ ...p, h: fx * 359.9 })));
  const setRgb = (k: keyof RGB, n: number) => setHsv(rgbToHsv({ ...rgb, [k]: clamp(Number.isFinite(n) ? n : 0, 0, 255) }));

  return (
    <div className="cpick">
      <div className="cpick-sv" ref={sv.ref} onPointerDown={sv.onPointerDown} style={{ background: `hsl(${hsv.h}, 100%, 50%)` }}>
        <div className="cpick-sv-w" /><div className="cpick-sv-b" />
        <div className="cpick-thumb" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }} />
      </div>
      <div className="cpick-hue" ref={hue.ref} onPointerDown={hue.onPointerDown}>
        <div className="cpick-thumb" style={{ left: `${(hsv.h / 360) * 100}%`, top: '50%', background: `hsl(${hsv.h}, 100%, 50%)` }} />
      </div>
      <div className="cpick-fields">
        <span className="cpick-preview" style={{ background: hex }} />
        <label className="cpick-hex">HEX<input className="input" value={hexText} maxLength={7} spellCheck={false}
          onChange={(e) => { setHexText(e.target.value); const c = hexToRgb(e.target.value); if (c && e.target.value.replace('#', '').length === 6) setHsv(rgbToHsv(c)); }}
          onBlur={() => setHexText(hex)} /></label>
        {(['r', 'g', 'b'] as (keyof RGB)[]).map((k) => (
          <label key={k}>{k.toUpperCase()}<input className="input" type="number" min={0} max={255} value={Math.round(rgb[k])} onChange={(e) => setRgb(k, parseInt(e.target.value, 10))} /></label>
        ))}
      </div>
      <div className="field-row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
        <button className="btn btn-ghost" style={{ flex: 'none' }} onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" style={{ flex: 'none' }} onClick={() => onApply(hex)}>Use {hex}</button>
      </div>
    </div>
  );
}
