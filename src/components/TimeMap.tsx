'use client';
// Period map: places sized by time spent, a movement heatmap, routes (short periods), filters,
// a searchable ranked list and a detail panel per place.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MLMap, GeoJSONSource, FilterSpecification, Popup } from 'maplibre-gl';
import type { TimeMapData, Spot } from '@/lib/timemap';
import { catIndex, fmtDur, fmtNum, shortDate, type Cat } from './ui';
import type { TagTarget } from './TagDialog';

const STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function MiniBars({ values, color, labels, height = 54, fmt }: { values: number[]; color: string; labels: (string | null)[]; height?: number; fmt: (i: number, v: number) => string }) {
  const [hi, setHi] = useState<number | null>(null);
  const max = Math.max(1, ...values);
  return (
    <div style={{ position: 'relative' }} onMouseLeave={() => setHi(null)}>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height }}>
        {values.map((v, i) => (
          <div key={i} onMouseEnter={() => setHi(i)} style={{ flex: 1, height: '100%', display: 'flex', alignItems: 'flex-end' }}>
            <div style={{ width: '100%', height: `${Math.max(v > 0 ? 3 : 1, (v / max) * 100)}%`, background: v > 0 ? color : 'var(--surface-3)', borderRadius: '3px 3px 0 0', opacity: hi == null || hi === i ? 1 : 0.45 }} />
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 2, marginTop: 3 }}>
        {labels.map((l, i) => <div key={i} style={{ flex: 1, fontSize: 10, color: 'var(--text-3)', textAlign: 'center', whiteSpace: 'nowrap' }}>{l ?? ''}</div>)}
      </div>
      {hi != null && <div className="tooltip" style={{ left: `${((hi + 0.5) / values.length) * 100}%`, top: 0 }}><div className="tt-row"><b style={{ margin: 0, padding: 0 }}>{fmt(hi, values[hi])}</b></div></div>}
    </div>
  );
}

function Detail({ s, cat, onTag, onClose }: { s: Spot; cat: Cat; onTag: (t: TagTarget) => void; onClose: () => void }) {
  const hourLabels = Array.from({ length: 24 }, (_, i) => (i % 6 === 0 ? (i === 0 ? '12a' : i === 12 ? '12p' : i < 12 ? `${i}a` : `${i - 12}p`) : null));
  const hr = (i: number) => `${i % 12 === 0 ? 12 : i % 12}${i < 12 ? 'am' : 'pm'}`;
  return (
    <div className="tmap-detail">
      <div className="card-head" style={{ marginBottom: 8 }}>
        <div>
          <div style={{ fontWeight: 650, fontSize: 16 }}>{s.name || 'Untagged spot'}</div>
          <div className="legend-item" style={{ fontSize: 12, marginTop: 2 }}><span className="dot" style={{ background: cat.color }} />{s.placeId ? cat.name : 'Not tagged yet'}</div>
        </div>
        <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="mini-grid" style={{ marginBottom: 12 }}>
        <div className="mini"><div className="mini-lbl">Time here</div><div className="mini-val">{fmtDur(s.minutes)}</div>{s.sleepMinutes > 0 && <div className="faint" style={{ fontSize: 12 }}>+ {fmtDur(s.sleepMinutes)} asleep</div>}</div>
        <div className="mini"><div className="mini-lbl">Visits</div><div className="mini-val">{s.visits}</div><div className="faint" style={{ fontSize: 12 }}>avg {fmtDur(s.avgVisit)} · {s.days} day{s.days === 1 ? '' : 's'}</div></div>
      </div>
      <div className="faint" style={{ fontSize: 12, marginBottom: 10 }}>
        {s.first ? <>First {shortDate(new Date(s.first).toLocaleDateString('en-CA'))} · last {shortDate(new Date(s.last).toLocaleDateString('en-CA'))}</> : null}
      </div>
      <div className="mini-lbl">By day of week</div>
      <MiniBars values={s.weekday} color={cat.color} labels={DAYS} fmt={(i, v) => `${DAYS[i]} · ${fmtDur(v)}`} />
      <div className="mini-lbl" style={{ marginTop: 12 }}>By time of day</div>
      <MiniBars values={s.hours} color={cat.color} labels={hourLabels} height={48} fmt={(i, v) => `${hr(i)}–${hr((i + 1) % 24)} · ${fmtDur(v)}`} />
      <div className="field-row" style={{ marginTop: 14 }}>
        <button className="btn" style={{ flex: 'none' }} onClick={() => onTag(s.placeId ? { id: s.placeId, name: s.name, lat: s.lat, lon: s.lon, category_id: cat.id } : { name: s.name?.split(',')[0] || '', lat: s.lat, lon: s.lon })}>
          {s.placeId ? 'Edit place' : 'Tag this place'}
        </button>
      </div>
    </div>
  );
}

export default function TimeMap({ data, categories, label, onTag }: { data: TimeMapData; categories: Cat[]; label: string; onTag: (t: TagTarget) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const popup = useRef<Popup | null>(null);
  const loaded = useRef(false);
  const [layers, setLayers] = useState({ places: true, heat: true, routes: true, untagged: true });
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const ix = useMemo(() => catIndex(categories), [categories]);
  const driveColor = ix.byKey.get('driving')?.color ?? '#338ced';
  const walkColor = ix.byKey.get('walking')?.color ?? '#d28e05';

  const spotsShown = useMemo(() => data.spots.filter((s) => !hidden.has(s.categoryId) && (layers.untagged || s.placeId != null)), [data, hidden, layers.untagged]);
  const presentCats = useMemo(() => {
    const ids = new Map<number, number>();
    for (const s of data.spots) ids.set(s.categoryId, (ids.get(s.categoryId) || 0) + s.minutes);
    return [...ids].sort((a, b) => b[1] - a[1]).map(([id]) => ix.get(id));
  }, [data, ix]);
  const maxMin = Math.max(1, ...data.spots.map((s) => s.minutes));
  const latest = useRef({ data, spotsShown, ix, setSel });
  latest.current = { data, spotsShown, ix, setSel };

  const geo = () => {
    const { data: d, spotsShown: ss, ix: cx } = latest.current;
    const ranked = [...ss].sort((a, b) => b.minutes - a.minutes);
    const rank = new Map(ranked.map((s, i) => [s.key, i]));
    return {
      spots: { type: 'FeatureCollection' as const, features: ss.map((s) => ({ type: 'Feature' as const, properties: { key: s.key, name: s.name || 'Untagged spot', color: cx.get(s.categoryId).color, mins: s.minutes, tagged: s.placeId != null ? 1 : 0, rank: rank.get(s.key) ?? 999 }, geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] } })) },
      grid: { type: 'FeatureCollection' as const, features: d.grid.map(([la, lo, w, m]) => ({ type: 'Feature' as const, properties: { w, m }, geometry: { type: 'Point' as const, coordinates: [lo, la] } })) },
      routes: { type: 'FeatureCollection' as const, features: (d.routes ?? []).map((r) => ({ type: 'Feature' as const, properties: { m: r.m }, geometry: { type: 'LineString' as const, coordinates: r.c } })) },
    };
  };

  const fitAll = (animate = false) => {
    const m = map.current;
    const ss = latest.current.spotsShown;
    if (!m) return;
    const pts: [number, number][] = ss.map((s) => [s.lon, s.lat]);
    if (!pts.length) latest.current.data.grid.forEach(([la, lo]) => pts.push([lo, la]));
    if (!pts.length) { m.jumpTo({ center: [-79.5, 43.67], zoom: 9 }); return; }
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    m.fitBounds([[x0 - 0.01, y0 - 0.01], [x1 + 0.01, y1 + 0.01]], { padding: 50, duration: animate ? 700 : 0, maxZoom: 14 });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ml = (await import('maplibre-gl')).default;
      if (cancelled || !el.current) return;
      const m = new ml.Map({ container: el.current, style: STYLE, center: [-79.5, 43.67], zoom: 9, attributionControl: { compact: true } });
      map.current = m;
      m.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
      popup.current = new ml.Popup({ closeButton: false, closeOnClick: false, offset: 14 });
      m.on('load', () => {
        const g = geo();
        m.addSource('grid', { type: 'geojson', data: g.grid });
        m.addSource('routes', { type: 'geojson', data: g.routes });
        m.addSource('spots', { type: 'geojson', data: g.spots });
        m.addLayer({
          id: 'heat', type: 'heatmap', source: 'grid', maxzoom: 17,
          paint: {
            'heatmap-weight': ['interpolate', ['linear'], ['ln', ['+', 1, ['get', 'w']]], 0, 0, 6, 1],
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 14, 1.6],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 8, 6, 12, 14, 16, 28],
            'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.85, 17, 0.25],
            'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
              0, 'rgba(27,100,190,0)', 0.15, 'rgba(27,100,190,0.55)', 0.4, '#257de0', 0.65, '#519ced', 0.85, '#9dc8f7', 1, '#e6f1fe'],
          },
        });
        m.addLayer({ id: 'routes', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': ['case', ['==', ['get', 'm'], 0], driveColor, walkColor], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.2, 15, 3], 'line-opacity': 0.35 } });
        m.addLayer({ id: 'spots-halo', type: 'circle', source: 'spots', filter: ['==', ['get', 'key'], ''],
          paint: { 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#efefef', 'circle-stroke-width': 2.5,
            'circle-radius': ['+', 6, ['interpolate', ['linear'], ['sqrt', ['get', 'mins']], 0, 5, Math.sqrt(maxMin), 26]] } });
        m.addLayer({ id: 'spots', type: 'circle', source: 'spots',
          paint: {
            'circle-color': ['get', 'color'],
            'circle-opacity': ['case', ['==', ['get', 'tagged'], 1], 0.9, 0.6],
            'circle-stroke-color': '#0b0c0d', 'circle-stroke-width': 1.5,
            'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'mins']], 0, 5, Math.sqrt(maxMin), 26],
          } });
        m.addLayer({ id: 'spot-labels', type: 'symbol', source: 'spots', filter: ['<', ['get', 'rank'], 18],
          layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-offset': [0, 1.6], 'text-anchor': 'top', 'text-font': ['Open Sans Regular'], 'text-max-width': 12, 'text-optional': true },
          paint: { 'text-color': '#cfd2d6', 'text-halo-color': '#0b0c0d', 'text-halo-width': 1.5 } });
        loaded.current = true;
        fitAll();

        m.on('mousemove', 'spots', (e) => {
          const f = e.features?.[0];
          if (!f) return;
          m.getCanvas().style.cursor = 'pointer';
          const p = f.properties as { name: string; mins: number };
          popup.current!.setLngLat(e.lngLat).setHTML(`<b>${String(p.name).replace(/</g, '&lt;')}</b><br/><span style="color:var(--text-2)">${fmtDur(Number(p.mins))}</span>`).addTo(m);
        });
        m.on('mouseleave', 'spots', () => { m.getCanvas().style.cursor = ''; popup.current!.remove(); });
        m.on('click', 'spots', (e) => { const k = e.features?.[0]?.properties?.key; if (k) latest.current.setSel(String(k)); });
      });
    })();
    return () => { cancelled = true; map.current?.remove(); map.current = null; loaded.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // data / filter updates
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded.current) return;
    const g = geo();
    (m.getSource('spots') as GeoJSONSource | undefined)?.setData(g.spots);
    (m.getSource('grid') as GeoJSONSource | undefined)?.setData(g.grid);
    (m.getSource('routes') as GeoJSONSource | undefined)?.setData(g.routes);
    const r = ['interpolate', ['linear'], ['sqrt', ['get', 'mins']], 0, 5, Math.sqrt(maxMin), 26];
    m.setPaintProperty('spots', 'circle-radius', r as never);
    m.setPaintProperty('spots-halo', 'circle-radius', ['+', 6, r] as never);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, spotsShown]);
  useEffect(() => { if (loaded.current) fitAll(true); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [data]);

  useEffect(() => {
    const m = map.current;
    if (!m || !loaded.current) return;
    m.setLayoutProperty('heat', 'visibility', layers.heat ? 'visible' : 'none');
    m.setLayoutProperty('routes', 'visibility', layers.routes ? 'visible' : 'none');
    for (const id of ['spots', 'spots-halo', 'spot-labels']) m.setLayoutProperty(id, 'visibility', layers.places ? 'visible' : 'none');
  }, [layers]);

  useEffect(() => {
    const m = map.current;
    if (!m || !loaded.current) return;
    m.setFilter('spots-halo', ['==', ['get', 'key'], sel ?? ''] as FilterSpecification);
    const s = data.spots.find((x) => x.key === sel);
    if (s) m.flyTo({ center: [s.lon, s.lat], zoom: Math.max(m.getZoom(), 13.5), duration: 700 });
  }, [sel, data]);

  const list = spotsShown.filter((s) => !q || (s.name || 'untagged').toLowerCase().includes(q.toLowerCase()));
  const selected = data.spots.find((s) => s.key === sel);
  const toggle = (k: keyof typeof layers) => setLayers((l) => ({ ...l, [k]: !l[k] }));

  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Map · {label}</h2>
        <span className="card-meta">{data.spots.filter((s) => s.placeId).length} tagged places · {data.spots.filter((s) => !s.placeId).length} untagged spots · {fmtNum(data.totals.driving_km)} km driven · {fmtNum(data.totals.walking_km, 1)} km walked · {data.totals.trips} trips</span>
      </div>
      <div className="tmap">
        <div className="tmap-map">
          <div ref={el} className="map" style={{ height: '100%', minHeight: 560 }} />
          <div className="tmap-ctrl">
            <div className="chips">
              <button className={`chip ${layers.places ? 'on' : ''}`} onClick={() => toggle('places')}>● Places</button>
              <button className={`chip ${layers.heat ? 'on' : ''}`} onClick={() => toggle('heat')}>◍ Movement heat</button>
              {data.routes && <button className={`chip ${layers.routes ? 'on' : ''}`} onClick={() => toggle('routes')}>⟋ Routes</button>}
              <button className={`chip ${layers.untagged ? 'on' : ''}`} onClick={() => toggle('untagged')}>Untagged</button>
              <button className="chip" onClick={() => fitAll(true)}>Fit</button>
            </div>
            <div className="chips" style={{ marginTop: 6 }}>
              {presentCats.map((c) => (
                <button key={c.id} className={`chip ${hidden.has(c.id) ? '' : 'on'}`} style={{ fontSize: 12, padding: '4px 9px', opacity: hidden.has(c.id) ? 0.55 : 1 }}
                  onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })}>
                  <span className="dot" style={{ background: c.color }} />{c.name}
                </button>
              ))}
            </div>
          </div>
          {!data.routes && layers.heat && <div className="tmap-note">Routes show for periods up to a month; longer periods use the movement heatmap.</div>}
        </div>
        <div className="tmap-side">
          {selected ? (
            <Detail s={selected} cat={ix.get(selected.categoryId)} onTag={onTag} onClose={() => setSel(null)} />
          ) : (
            <>
              <input className="input" placeholder={`Search ${spotsShown.length} places`} value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="tmap-list">
                {list.length === 0 && <div className="stat-empty" style={{ padding: 10 }}>No places in this period yet.</div>}
                {list.map((s) => {
                  const c = ix.get(s.categoryId);
                  return (
                    <button key={s.key} className="tmap-row" onClick={() => setSel(s.key)}>
                      <span className="dot" style={{ background: c.color, opacity: s.placeId ? 1 : 0.6 }} />
                      <span style={{ minWidth: 0 }}>
                        <div className="bd-name">{s.name || 'Untagged spot'}</div>
                        <div className="faint" style={{ fontSize: 12 }}>{s.placeId ? c.name : 'untagged'} · {s.visits} visit{s.visits === 1 ? '' : 's'}</div>
                        <div className="bd-track" style={{ marginTop: 4, height: 4 }}><div className="bd-fill" style={{ width: `${(s.minutes / maxMin) * 100}%`, background: c.color }} /></div>
                      </span>
                      <span className="tnum" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{fmtDur(s.minutes)}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
