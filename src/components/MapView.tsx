'use client';
import { haversine } from '@/lib/geo';
// MapLibre map: day trail coloured by activity, stops, tagged places. Free CARTO dark basemap (no key).
import { useEffect, useRef } from 'react';
import type { Map as MLMap, GeoJSONSource, LngLatBoundsLike, FilterSpecification } from 'maplibre-gl';
import { fmtClock, fmtDur } from './ui';

const STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

/** line = a trail to draw (driving/walking); stop = a dot at lat/lon; none = not drawn. */
export interface MapSeg { kind: 'line' | 'stop' | 'none'; color: string; name: string; start: number; end: number; lat: number | null; lon: number | null; coords: [number, number][] }
export interface MapPlace { id: number; name: string; color: string; lat: number; lon: number; radius_m: number }

function ring(lat: number, lon: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  const dLat = r / 111320, dLon = r / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= 48; i++) { const t = (i / 48) * 2 * Math.PI; out.push([lon + dLon * Math.cos(t), lat + dLat * Math.sin(t)]); }
  return out;
}

export default function MapView({ segments = [], places = [], tz, hovered = null, onHover, onMapClick, pick, className = 'map', fitKey }: {
  segments?: MapSeg[]; places?: MapPlace[]; tz?: string; hovered?: number | null; onHover?: (i: number | null) => void;
  onMapClick?: (lat: number, lon: number) => void; pick?: { lat: number; lon: number; radius: number } | null; className?: string; fitKey?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const loaded = useRef(false);
  const latest = useRef({ segments, places, pick, tz, onHover, onMapClick });
  latest.current = { segments, places, pick, tz, onHover, onMapClick };

  // build GeoJSON
  const data = () => {
    const { segments: segs, places: pls, pick: pk } = latest.current;
    // Solid where GPS recorded the route; dashed across stretches with no points (a jump of 300 m+), which are only a straight guess.
    const lines: { type: 'Feature'; properties: { idx: number; color: string; gap: boolean }; geometry: { type: 'LineString'; coordinates: [number, number][] } }[] = [];
    segs.forEach((s, i) => {
      if (s.kind !== 'line' || s.coords.length < 2) return;
      let run: [number, number][] = [s.coords[0]];
      const push = (coords: [number, number][], gap: boolean) => { if (coords.length >= 2) lines.push({ type: 'Feature', properties: { idx: i, color: s.color, gap }, geometry: { type: 'LineString', coordinates: coords } }); };
      for (let k = 1; k < s.coords.length; k++) {
        const a = s.coords[k - 1], b = s.coords[k];
        if (haversine(a[1], a[0], b[1], b[0]) >= 300) { push(run, false); push([a, b], true); run = [b]; }
        else run.push(b);
      }
      push(run, false);
    });
    const stops = segs.map((s, i) => s.kind === 'stop' && s.lat != null && s.lon != null ? {
      type: 'Feature' as const,
      properties: { idx: i, color: s.color, name: s.name, mins: Math.round((s.end - s.start) / 60000), start: s.start, end: s.end },
      geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] },
    } : null).filter(<T,>(f: T | null): f is T => f !== null);
    const placeFeats = pls.map((p) => ({
      type: 'Feature' as const, properties: { name: p.name, color: p.color },
      geometry: { type: 'Polygon' as const, coordinates: [ring(p.lat, p.lon, p.radius_m)] },
    }));
    if (pk) placeFeats.push({ type: 'Feature', properties: { name: 'New place', color: '#efefef' }, geometry: { type: 'Polygon', coordinates: [ring(pk.lat, pk.lon, pk.radius)] } });
    const placeDots = pls.map((p) => ({
      type: 'Feature' as const, properties: { name: p.name, color: p.color },
      geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] },
    }));
    if (pk) placeDots.push({ type: 'Feature', properties: { name: 'New place', color: '#efefef' }, geometry: { type: 'Point', coordinates: [pk.lon, pk.lat] } });
    return {
      placeDots: { type: 'FeatureCollection' as const, features: placeDots },
      lines: { type: 'FeatureCollection' as const, features: lines },
      stops: { type: 'FeatureCollection' as const, features: stops },
      places: { type: 'FeatureCollection' as const, features: placeFeats },
    };
  };

  const fit = () => {
    const m = map.current;
    if (!m) return;
    const { segments: segs, places: pls, pick: pk } = latest.current;
    const pts: [number, number][] = [];
    segs.forEach((s) => { if (s.kind === 'none') return; s.coords.forEach((c) => pts.push(c)); if (s.lon != null && s.lat != null) pts.push([s.lon, s.lat]); });
    if (!pts.length) pls.forEach((p) => pts.push([p.lon, p.lat]));
    if (pk) pts.push([pk.lon, pk.lat]);
    if (!pts.length) { m.jumpTo({ center: [-79.55, 43.65], zoom: 9 }); return; }
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of pts) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    const pad = 0.004;
    m.fitBounds([[minX - pad, minY - pad], [maxX + pad, maxY + pad]] as LngLatBoundsLike, { padding: 40, duration: 0, maxZoom: 16 });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ml = (await import('maplibre-gl')).default;
      if (cancelled || !el.current) return;
      const m = new ml.Map({ container: el.current, style: STYLE, center: [-79.55, 43.65], zoom: 9, attributionControl: { compact: true } });
      map.current = m;
      m.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
      const popup = new ml.Popup({ closeButton: false, closeOnClick: false, offset: 12 });
      m.on('load', () => {
        const d = data();
        m.addSource('places', { type: 'geojson', data: d.places });
        m.addSource('placeDots', { type: 'geojson', data: d.placeDots });
        m.addSource('lines', { type: 'geojson', data: d.lines });
        m.addSource('stops', { type: 'geojson', data: d.stops });
        m.addLayer({ id: 'places-fill', type: 'fill', source: 'places', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.1 } });
        m.addLayer({ id: 'places-line', type: 'line', source: 'places', paint: { 'line-color': ['get', 'color'], 'line-width': 1, 'line-opacity': 0.6, 'line-dasharray': [2, 2] } });
        m.addLayer({ id: 'place-dots', type: 'circle', source: 'placeDots', maxzoom: 14, paint: { 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2, 'circle-radius': 7 } });
        m.addLayer({ id: 'place-labels', type: 'symbol', source: 'placeDots', layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-offset': [0, 1.4], 'text-anchor': 'top', 'text-font': ['Open Sans Regular'] }, paint: { 'text-color': '#9c9c9c', 'text-halo-color': '#0b0c0d', 'text-halo-width': 1.5 } });
        m.addLayer({ id: 'lines-casing', type: 'line', source: 'lines', filter: ['!', ['get', 'gap']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0b0c0d', 'line-width': 6, 'line-opacity': 0.8 } });
        m.addLayer({ id: 'lines', type: 'line', source: 'lines', filter: ['!', ['get', 'gap']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3 } });
        m.addLayer({ id: 'lines-gap', type: 'line', source: 'lines', filter: ['get', 'gap'], layout: { 'line-cap': 'butt' }, paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-opacity': 0.75, 'line-dasharray': [1.5, 2] } });
        m.addLayer({ id: 'lines-hl', type: 'line', source: 'lines', filter: ['==', ['get', 'idx'], -1], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 7 } });
        m.addLayer({ id: 'stops', type: 'circle', source: 'stops', paint: {
          'circle-color': ['get', 'color'], 'circle-stroke-color': '#0b0c0d', 'circle-stroke-width': 2,
          'circle-radius': ['interpolate', ['linear'], ['get', 'mins'], 10, 6, 120, 9, 600, 12],
        } });
        m.addLayer({ id: 'stops-hl', type: 'circle', source: 'stops', filter: ['==', ['get', 'idx'], -1], paint: { 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#efefef', 'circle-stroke-width': 2, 'circle-radius': 15 } });
        loaded.current = true;
        fit();

        m.on('mousemove', 'stops', (e) => {
          const f = e.features?.[0];
          if (!f) return;
          m.getCanvas().style.cursor = 'pointer';
          const p = f.properties as { idx: number; name: string; mins: number; start: number; end: number };
          const tzz = latest.current.tz;
          popup.setLngLat(e.lngLat).setHTML(`<b>${p.name.replace(/</g, '&lt;')}</b><br/><span style="color:var(--text-2)">${fmtClock(p.start, tzz)} – ${fmtClock(p.end, tzz)} · ${fmtDur(p.mins)}</span>`).addTo(m);
          latest.current.onHover?.(Number(p.idx));
        });
        m.on('mouseleave', 'stops', () => { m.getCanvas().style.cursor = ''; popup.remove(); latest.current.onHover?.(null); });
        for (const layer of ['lines', 'lines-gap']) {
          m.on('mousemove', layer, (e) => { const f = e.features?.[0]; if (f) latest.current.onHover?.(Number((f.properties as { idx: number }).idx)); });
          m.on('mouseleave', layer, () => latest.current.onHover?.(null));
        }
        m.on('click', (e) => latest.current.onMapClick?.(e.lngLat.lat, e.lngLat.lng));
      });
    })();
    return () => { cancelled = true; map.current?.remove(); map.current = null; loaded.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // data updates
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded.current) return;
    const d = data();
    (m.getSource('lines') as GeoJSONSource | undefined)?.setData(d.lines);
    (m.getSource('stops') as GeoJSONSource | undefined)?.setData(d.stops);
    (m.getSource('places') as GeoJSONSource | undefined)?.setData(d.places);
    (m.getSource('placeDots') as GeoJSONSource | undefined)?.setData(d.placeDots);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segments, places, pick]);

  useEffect(() => { if (loaded.current) fit(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [fitKey]);

  // hover highlight
  useEffect(() => {
    const m = map.current;
    if (!m || !loaded.current) return;
    const f = ['==', ['get', 'idx'], hovered ?? -1] as unknown as FilterSpecification;
    m.setFilter('lines-hl', ['all', f, ['!', ['get', 'gap']]] as unknown as FilterSpecification);
    m.setFilter('stops-hl', f);
  }, [hovered]);

  return <div ref={el} className={className} />;
}
