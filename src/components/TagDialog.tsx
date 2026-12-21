'use client';
// "Tag this place" sheet: name it, pick (or create) a category, set the radius.
import { useEffect, useState } from 'react';
import { api, type Cat } from './ui';
import PlacePicker, { type PickerPlace } from './PlacePicker';

export interface TagTarget { name: string; lat: number; lon: number; radius_m?: number; id?: number; category_id?: number | null; points?: [number, number][] }

// Radius slider is logarithmic so 30–5,000 m all stay easy to set.
const R_MIN = 30, R_MAX = 5000;
const toSlider = (r: number) => Math.round((Math.log(Math.max(R_MIN, Math.min(R_MAX, r)) / R_MIN) / Math.log(R_MAX / R_MIN)) * 1000);
const fromSlider = (v: number) => {
  const r = R_MIN * Math.pow(R_MAX / R_MIN, v / 1000);
  const step = r < 200 ? 5 : r < 1000 ? 10 : 50;
  return Math.round(r / step) * step;
};

export default function TagDialog({ target, categories, places, onClose, onSaved }: {
  target: TagTarget | null; categories: Cat[]; places?: { id: number; name: string; lat: number; lon: number; radius_m: number; category_id: number | null }[]; onClose: () => void; onSaved: () => void;
}) {
  const placeCats = categories.filter((c) => !c.system);
  const [name, setName] = useState('');
  const [catId, setCatId] = useState<number | 'new'>(placeCats[0]?.id ?? 'new');
  const [newCat, setNewCat] = useState('');
  const [radius, setRadiusRaw] = useState(120);
  const [radiusText, setRadiusText] = useState('120');
  const setRadius = (r: number) => { setRadiusRaw(r); setRadiusText(String(r)); };
  const [pos, setPos] = useState<{ lat: number; lon: number }>({ lat: 0, lon: 0 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!target) return;
    setName(target.name || '');
    setRadius(target.radius_m ?? 120);
    setPos({ lat: target.lat, lon: target.lon });
    setCatId(target.category_id ?? placeCats.find((c) => c.key === 'other')?.id ?? placeCats[0]?.id ?? 'new');
    setNewCat(''); setErr('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  if (!target) return null;
  const catColor = (catId !== 'new' ? categories.find((c) => c.id === catId)?.color : null) ?? '#efefef';
  const colorOf = (id: number | null) => categories.find((c) => c.id === id)?.color ?? '#a6abb4';
  const others: PickerPlace[] = (places ?? []).filter((p) => p.id !== target.id).map((p) => ({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, radius_m: p.radius_m, color: colorOf(p.category_id) }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true); setErr('');
    try {
      let category_id = catId;
      if (catId === 'new') {
        if (!newCat.trim()) throw new Error('Name the new category.');
        const r = await api<{ created: Cat }>('/api/data/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: newCat }) });
        category_id = r.created.id;
      }
      await api('/api/data/places', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        id: target.id, name, lat: pos.lat, lon: pos.lon, radius_m: radius, category_id,
      }) });
      onSaved();
      onClose();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="modal-back" onClick={onClose}>
      <form className="modal card" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="card-head"><h2 className="card-title">{target.id ? 'Edit place' : 'Tag this place'}</h2><button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close">×</button></div>
        <label className="lbl" htmlFor="tag-name">Name</label>
        <input id="tag-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Goodlife Yonge & Eg" autoFocus />

        <label className="lbl" style={{ marginTop: 14 }}>What is this place?</label>
        <div className="chips">
          {placeCats.map((c) => (
            <button type="button" key={c.id} className={`chip ${catId === c.id ? 'on' : ''}`} onClick={() => setCatId(c.id)}>
              <span className="dot" style={{ background: c.color }} />{c.name}
            </button>
          ))}
          <button type="button" className={`chip ${catId === 'new' ? 'on' : ''}`} onClick={() => setCatId('new')}>+ New category</button>
        </div>
        {catId === 'new' && <input className="input" style={{ marginTop: 8 }} value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="e.g. Studying, Family, Church, Barber" />}

        <div className="card-head" style={{ marginTop: 14, marginBottom: 6 }}>
          <label className="lbl" style={{ margin: 0 }}>Location</label>
          {(pos.lat !== target.lat || pos.lon !== target.lon) && (
            <button type="button" className="btn btn-ghost tag-btn" onClick={() => setPos({ lat: target.lat, lon: target.lon })}>Reset</button>
          )}
        </div>
        <PlacePicker lat={pos.lat || target.lat} lon={pos.lon || target.lon} radius={radius} color={catColor} points={target.points}
          others={others} onMove={(lat, lon) => setPos({ lat, lon })} />
        <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>
          Drag the pin or tap the map to move it.{target.points?.length ? ' White dots are your GPS points from this visit.' : ''}
        </div>

        <div className="field-row" style={{ alignItems: 'center', marginTop: 12 }}>
          <label className="muted" style={{ flex: 'none' }}>Radius</label>
          <input className="input" type="range" min={0} max={1000} step={1} value={toSlider(radius)} onChange={(e) => setRadius(fromSlider(Number(e.target.value)))} aria-label="Radius" />
          <input className="input tnum" type="number" inputMode="numeric" min={R_MIN} max={R_MAX} step={10} value={radiusText}
            onChange={(e) => { setRadiusText(e.target.value); const n = Number(e.target.value); if (n >= R_MIN && n <= R_MAX) setRadius(Math.round(n)); }}
            onBlur={() => setRadiusText(String(radius))} style={{ flex: '0 0 84px', textAlign: 'right' }} aria-label="Radius in metres" />
          <span className="muted" style={{ flex: 'none' }}>m</span>
        </div>
        <div className="faint" style={{ fontSize: 12 }}>Café 60–100 m · hospital site 250–400 m · mall 400–700 m · airport 1,500–2,500 m (up to {R_MAX.toLocaleString()}). Past days recalculate.</div>
        {err && <div className="notice err" style={{ marginTop: 10 }}>{err}</div>}
        <div className="field-row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-ghost" style={{ flex: 'none' }} onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" style={{ flex: 'none' }} disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save place'}</button>
        </div>
      </form>
    </div>
  );
}
