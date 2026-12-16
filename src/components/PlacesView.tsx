'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TopBar from './TopBar';
import MapView from './MapView';
import TagDialog, { type TagTarget } from './TagDialog';
import type { TimeSpan } from '@/lib/timeuse';
import { api, catIndex, fmtDur, type Cat } from './ui';

// 8 hues in three tones, plus neutrals and earth tones
const PALETTE_ROWS: { label: string; colors: string[] }[] = [
  { label: 'Bright', colors: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'] },
  { label: 'Light', colors: ['#84b9f3', '#f2a77f', '#5fd4b8', '#f0c25a', '#f08fbf', '#6fd17d', '#c2b6f7', '#f4a0a1'] },
  { label: 'Deep', colors: ['#1b64be', '#b4481a', '#00786a', '#9c6a00', '#b02f67', '#0a7d1c', '#6a4ce2', '#c03b3c'] },
  { label: 'Other', colors: ['#6ec4f2', '#2bc4c4', '#c7d93d', '#ff9f1c', '#d97be0', '#d9c9a3', '#8b6f5c', '#a6abb4'] },
];

function CategoryRow({ c, onChange }: { c: Cat; onChange: () => void }) {
  const [name, setName] = useState(c.name);
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(c.color);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setName(c.name), [c.name]);
  useEffect(() => setCustom(c.color), [c.color]);
  const patch = async (body: Record<string, unknown>) => {
    await api('/api/data/categories', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id, ...body }) });
    onChange();
  };
  const del = async () => {
    if (!confirm(`Delete "${c.name}"? Its places move to Other places.`)) return;
    try { await api(`/api/data/categories?id=${c.id}`, { method: 'DELETE' }); onChange(); } catch (e) { alert((e as Error).message); }
  };
  return (
    <tr>
      <td style={{ width: 30 }}>
        <button className="swatch on" style={{ background: c.color, borderColor: 'transparent' }} onClick={() => setOpen(!open)} aria-label={`Colour for ${c.name}`} />
      </td>
      <td>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== c.name && patch({ name })} style={{ padding: '5px 8px' }} />
        {open && (
          <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
            {PALETTE_ROWS.map((row) => (
              <div key={row.label} className="swatches">
                {row.colors.map((col) => <button key={col} className={`swatch ${col.toLowerCase() === c.color.toLowerCase() ? 'on' : ''}`} style={{ background: col }} onClick={() => { setOpen(false); patch({ color: col }); }} aria-label={col} title={col} />)}
              </div>
            ))}
            <label className="swatches" style={{ alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="color" value={custom} onChange={(e) => { const col = e.target.value; setCustom(col); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => patch({ color: col }), 500); }} style={{ width: 28, height: 24, padding: 0, border: 'none', background: 'none', cursor: 'pointer' }} aria-label="Custom colour" />
              <span className="faint" style={{ fontSize: 12 }}>Custom colour</span>
            </label>
          </div>
        )}
      </td>
      <td className="num faint" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{c.system ? 'automatic' : ''}</td>
      <td className="num" style={{ width: 70 }}>{!c.system && c.key !== 'other' && <button className="btn btn-ghost btn-danger tag-btn" onClick={del}>Delete</button>}</td>
    </tr>
  );
}

export default function PlacesView() {
  const [t, setT] = useState<TimeSpan | null>(null);
  const [err, setErr] = useState('');
  const [tag, setTag] = useState<TagTarget | null>(null);
  const [pick, setPick] = useState<{ lat: number; lon: number } | null>(null);
  const [newCat, setNewCat] = useState('');

  const load = useCallback(() => api<TimeSpan>('/api/data/time?days=30').then((r) => { setT(r); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const ix = useMemo(() => catIndex(t?.categories ?? []), [t]);
  const useBy = useMemo(() => new Map((t?.placeUse ?? []).map((u) => [u.placeId, u])), [t]);
  const grouped = useMemo(() => {
    if (!t) return [];
    return t.categories.filter((c) => !c.system).map((c) => ({ c, places: t.places.filter((p) => (p.category_id ?? ix.byKey.get('other')?.id) === c.id) })).filter((g) => g.places.length);
  }, [t, ix]);

  const addCat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCat.trim()) return;
    await api('/api/data/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: newCat }) });
    setNewCat(''); load();
  };
  const delPlace = async (id: number, name: string) => {
    if (!confirm(`Remove ${name}? Past days will be relabelled.`)) return;
    await api(`/api/data/places?id=${id}`, { method: 'DELETE' }); load();
  };
  const here = () => navigator.geolocation?.getCurrentPosition(
    (p) => { setPick({ lat: p.coords.latitude, lon: p.coords.longitude }); setTag({ name: '', lat: p.coords.latitude, lon: p.coords.longitude }); },
    () => setErr('Location permission denied.'), { enableHighAccuracy: true },
  );

  return (
    <>
      <TopBar />
      <main className="shell">
        <div className="page-head">
          <h1 className="page-title">Places</h1>
          <span className="page-sub hide-sm">Tag a place once; every visit counts toward its category</span>
          <div className="spacer" />
          <button className="btn" onClick={here}>Tag where I am</button>
        </div>
        {err && <div className="notice err" style={{ marginBottom: 14 }}>{err}</div>}
        {!t && !err && <div className="skeleton" style={{ height: 600 }} />}
        {t && (
          <div className="grid" style={{ gap: 14 }}>
            <section className="grid grid-main">
              <div className="card map-card">
                <MapView places={t.places.map((p) => ({ ...p, color: ix.get(p.category_id ?? -1).color }))}
                  segments={t.suggestions.map((s) => ({ kind: 'stop' as const, color: '#5c6068', name: `${s.name || 'Untagged spot'} · ${fmtDur(s.minutes)}`, start: s.lastSeen - s.minutes * 60000, end: s.lastSeen, lat: s.lat, lon: s.lon, coords: [] }))}
                  pick={pick ? { ...pick, radius: 120 } : null}
                  onMapClick={(lat, lon) => { setPick({ lat, lon }); setTag({ name: '', lat, lon }); }} fitKey={String(t.places.length)} />
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Categories</h2><span className="card-meta">rename, recolour, add your own</span></div>
                <table className="table"><tbody>
                  {t.categories.map((c) => <CategoryRow key={c.id} c={c} onChange={load} />)}
                </tbody></table>
                <form onSubmit={addCat} className="field-row" style={{ marginTop: 10 }}>
                  <input className="input" placeholder="New category (e.g. Studying, Family, Church)" value={newCat} onChange={(e) => setNewCat(e.target.value)} style={{ flex: '3 1 180px' }} />
                  <button className="btn" disabled={!newCat.trim()} style={{ flex: 'none' }}>Add</button>
                </form>
              </div>
            </section>

            <section className="grid grid-2">
              <div className="card">
                <div className="card-head"><h2 className="card-title">Your places</h2><span className="card-meta">hours in the last 30 days</span></div>
                {grouped.length === 0 && <div className="stat-empty">Click the map or tag an untagged spot to add your first place.</div>}
                {grouped.map(({ c, places }) => (
                  <div key={c.id} style={{ marginBottom: 12 }}>
                    <div className="legend-item" style={{ margin: '4px 0' }}><span className="dot" style={{ background: c.color }} /><b>{c.name}</b></div>
                    <table className="table"><tbody>
                      {places.map((p) => {
                        const u = useBy.get(p.id);
                        return (
                          <tr key={p.id}>
                            <td>{p.name}<div className="faint" style={{ fontSize: 12 }}>{Math.round(p.radius_m)} m{u ? ` · ${u.visits} visits` : ''}</div></td>
                            <td className="num tnum">{u ? fmtDur(u.minutes) : '–'}</td>
                            <td className="num" style={{ whiteSpace: 'nowrap' }}>
                              <button className="btn btn-ghost tag-btn" onClick={() => setTag({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, radius_m: p.radius_m, category_id: p.category_id })}>Edit</button>
                              <button className="btn btn-ghost btn-danger tag-btn" onClick={() => delPlace(p.id, p.name)}>Remove</button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody></table>
                  </div>
                ))}
              </div>
              <div className="card">
                <div className="card-head"><h2 className="card-title">Untagged spots</h2><span className="card-meta">grey dots on the map</span></div>
                {t.suggestions.length === 0 ? <div className="stat-empty">None in the last 30 days.</div> : (
                  <table className="table"><tbody>
                    {t.suggestions.map((s) => (
                      <tr key={`${s.lat},${s.lon}`}>
                        <td>{s.name || `${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}`}<div className="faint" style={{ fontSize: 12 }}>{s.visits} visit{s.visits > 1 ? 's' : ''} · {s.days} day{s.days > 1 ? 's' : ''}</div></td>
                        <td className="num tnum">{fmtDur(s.minutes)}</td>
                        <td className="num"><button className="btn tag-btn" onClick={() => { setPick({ lat: s.lat, lon: s.lon }); setTag({ name: s.name?.split(',')[0] || '', lat: s.lat, lon: s.lon }); }}>Tag</button></td>
                      </tr>
                    ))}
                  </tbody></table>
                )}
              </div>
            </section>
          </div>
        )}
      </main>
      {t && <TagDialog target={tag} categories={t.categories} onClose={() => { setTag(null); setPick(null); }} onSaved={load} />}
    </>
  );
}
