'use client';
// Small map inside the tag dialog: drag the pin (or tap the map) to move a place; the circle follows the radius.
import { useEffect, useRef } from 'react';
import type { Map as MLMap, Marker, GeoJSONSource, LngLatBoundsLike } from 'maplibre-gl';

const STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

function ring(lat: number, lon: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * 2 * Math.PI;
    out.push([lon + (r / (111_320 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a), lat + (r / 110_540) * Math.sin(a)]);
  }
  return out;
}

export interface PickerPlace { id: number; name: string; lat: number; lon: number; radius_m: number; color: string }

export default function PlacePicker({ lat, lon, radius, color, points, others, onMove }: {
  lat: number; lon: number; radius: number; color: string;
  points?: [number, number][]; others?: PickerPlace[]; onMove: (lat: number, lon: number) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const loaded = useRef(false);
  const latest = useRef({ lat, lon, radius, color, points, others, onMove });
  latest.current = { lat, lon, radius, color, points, others, onMove };

  const circle = () => {
    const c = latest.current;
    return { type: 'FeatureCollection' as const, features: [{ type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [ring(c.lat, c.lon, c.radius)] } }] };
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ml = (await import('maplibre-gl')).default;
      if (cancelled || !el.current) return;
      const c = latest.current;
      const m = new ml.Map({ container: el.current, style: STYLE, center: [c.lon, c.lat], zoom: 16, attributionControl: { compact: true } });
      map.current = m;
      m.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
      const pin = document.createElement('div');
      pin.className = 'pick-pin';
      marker.current = new ml.Marker({ element: pin, draggable: true }).setLngLat([c.lon, c.lat]).addTo(m);
      marker.current.on('drag', () => {
        const p = marker.current!.getLngLat();
        latest.current.onMove(p.lat, p.lng);
      });
      m.on('click', (e) => latest.current.onMove(e.lngLat.lat, e.lngLat.lng));
      m.on('load', () => {
        const cc = latest.current;
        m.addSource('others', { type: 'geojson', data: {
          type: 'FeatureCollection',
          features: (cc.others ?? []).map((p) => ({ type: 'Feature', properties: { color: p.color, name: p.name }, geometry: { type: 'Polygon', coordinates: [ring(p.lat, p.lon, p.radius_m)] } })),
        } });
        m.addLayer({ id: 'others-fill', type: 'fill', source: 'others', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.08 } });
        m.addLayer({ id: 'others-line', type: 'line', source: 'others', paint: { 'line-color': ['get', 'color'], 'line-width': 1, 'line-opacity': 0.5, 'line-dasharray': [2, 2] } });
        m.addLayer({ id: 'others-label', type: 'symbol', source: 'others', layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-font': ['Open Sans Regular'] }, paint: { 'text-color': '#9c9c9c', 'text-halo-color': '#0b0c0d', 'text-halo-width': 1.5 } });
        m.addSource('pts', { type: 'geojson', data: {
          type: 'FeatureCollection',
          features: (cc.points ?? []).map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } })),
        } });
        m.addLayer({ id: 'pts', type: 'circle', source: 'pts', paint: { 'circle-radius': 3, 'circle-color': '#efefef', 'circle-opacity': 0.55 } });
        m.addSource('circle', { type: 'geojson', data: circle() });
        m.addLayer({ id: 'circle-fill', type: 'fill', source: 'circle', paint: { 'fill-color': cc.color, 'fill-opacity': 0.16 } });
        m.addLayer({ id: 'circle-line', type: 'line', source: 'circle', paint: { 'line-color': cc.color, 'line-width': 2 } });
        // frame the circle and the GPS points from your visit
        const xs = [...ring(cc.lat, cc.lon, cc.radius), ...(cc.points ?? [])];
        let [a, b, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, y] of xs) { a = Math.min(a, x); b = Math.min(b, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); }
        m.fitBounds([[a, b], [x2, y2]] as LngLatBoundsLike, { padding: 28, duration: 0, maxZoom: 17 });
        loaded.current = true;
      });
    })();
    return () => { cancelled = true; map.current?.remove(); map.current = null; loaded.current = false; };
  }, []);

  // keep the circle and pin in step with props
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const p = marker.current?.getLngLat();
    if (p && (Math.abs(p.lat - lat) > 1e-9 || Math.abs(p.lng - lon) > 1e-9)) marker.current!.setLngLat([lon, lat]);
    if (!loaded.current) return;
    (m.getSource('circle') as GeoJSONSource | undefined)?.setData(circle());
    // zoom out if the circle has grown past the view (e.g. sizing an airport)
    const r = ring(lat, lon, radius);
    const v = m.getBounds();
    if (r.some(([x, y]) => !v.contains([x, y]))) {
      let [a, b, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of r) { a = Math.min(a, x); b = Math.min(b, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); }
      m.fitBounds([[a, b], [x2, y2]] as LngLatBoundsLike, { padding: 24, duration: 250 });
    }
    if (m.getLayer('circle-fill')) { m.setPaintProperty('circle-fill', 'fill-color', color); m.setPaintProperty('circle-line', 'line-color', color); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lon, radius, color]);

  return <div ref={el} className="pick-map" />;
}
