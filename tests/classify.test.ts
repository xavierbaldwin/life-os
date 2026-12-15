import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, type GpsPoint, type PlaceDef } from '../src/lib/classify.ts';

const HOME: PlaceDef = { id: 1, name: 'Home', kind: 'home', lat: 43.6532, lon: -79.3832, radius_m: 120 };
const WORK: PlaceDef = { id: 2, name: 'Work', kind: 'work', lat: 43.5890, lon: -79.6441, radius_m: 250 };
const DAY = Date.UTC(2026, 11, 14, 5, 0, 0); // midnight Toronto
const MIN = 60_000;

function track(from: PlaceDef, to: PlaceDef, t0: number, minutes: number, motion: string[], stepMin = 1): GpsPoint[] {
  const out: GpsPoint[] = [];
  const n = Math.round(minutes / stepMin);
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    out.push({ t: t0 + i * stepMin * MIN, lat: from.lat + (to.lat - from.lat) * f, lon: from.lon + (to.lon - from.lon) * f, motion, speed: null, acc: 10 });
  }
  return out;
}
function stay(pl: PlaceDef, t0: number, minutes: number, stepMin = 10): GpsPoint[] {
  const out: GpsPoint[] = [];
  for (let m = 0; m <= minutes; m += stepMin) out.push({ t: t0 + m * MIN, lat: pl.lat + 0.0001, lon: pl.lon, motion: ['stationary'], speed: 0, acc: 15 });
  return out;
}

test('home → drive → work → drive → home day', () => {
  const pts = [
    ...stay(HOME, DAY - 60 * MIN, 60 * 6 + 60), // 23:00 prev day → 06:00
    ...track(HOME, WORK, DAY + 6 * 60 * MIN + 1 * MIN, 40, ['driving']),
    ...stay(WORK, DAY + 6 * 60 * MIN + 45 * MIN, 8.5 * 60),
    ...track(WORK, HOME, DAY + 15 * 60 * MIN + 20 * MIN, 45, ['driving']),
    ...stay(HOME, DAY + 16 * 60 * MIN + 10 * MIN, 120),
  ];
  const end = DAY + 20 * 60 * MIN;
  const r = classify(pts, [HOME, WORK], DAY, end);
  const labels = r.segments.map((s) => s.label);
  assert.deepEqual(labels, ['home', 'driving', 'work', 'driving', 'home']);
  assert.ok(r.totals.work > 8 * 60 && r.totals.work < 9 * 60, `work=${r.totals.work}`);
  assert.ok(r.totals.driving > 75 && r.totals.driving < 100, `driving=${r.totals.driving}`);
  assert.ok(r.driving_m > 42_000 && r.driving_m < 47_000, `driving_m=${r.driving_m}`);
  const total = Object.values(r.totals).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 20 * 60) <= 2);
});

test('no data → whole window unknown', () => {
  const r = classify([], [HOME], DAY, DAY + 60 * MIN);
  assert.equal(r.segments.length, 1);
  assert.equal(r.segments[0].label, 'unknown');
});

test('short traffic stop inside a drive is absorbed', () => {
  const STOP: PlaceDef = { ...HOME, id: 9, lat: 43.62, lon: -79.5, kind: 'other' };
  const pts = [
    ...stay(HOME, DAY, 60),
    ...track(HOME, STOP, DAY + 61 * MIN, 15, ['driving']),
    { t: DAY + 77 * MIN, lat: 43.62, lon: -79.5, speed: 0, motion: ['stationary'] },
    { t: DAY + 79 * MIN, lat: 43.62, lon: -79.5, speed: 0, motion: ['stationary'] },
    ...track(STOP, WORK, DAY + 80 * MIN, 15, ['driving']),
    ...stay(WORK, DAY + 96 * MIN, 120),
  ];
  const r = classify(pts, [HOME, WORK], DAY, DAY + 4 * 60 * MIN);
  assert.deepEqual(r.segments.map((s) => s.label), ['home', 'driving', 'work']);
});

test('unknown place stop becomes elsewhere with centroid', () => {
  const CAFE = { lat: 43.66, lon: -79.40 };
  const pts: GpsPoint[] = [
    ...stay(HOME, DAY, 60),
    ...track(HOME, { ...HOME, lat: CAFE.lat, lon: CAFE.lon }, DAY + 61 * MIN, 12, ['walking']),
    ...Array.from({ length: 5 }, (_, i) => ({ t: DAY + (75 + i * 10) * MIN, lat: CAFE.lat, lon: CAFE.lon, speed: 0, motion: ['stationary'] })),
  ];
  const r = classify(pts, [HOME], DAY, DAY + 3 * 60 * MIN);
  const last = r.segments[r.segments.length - 1];
  assert.equal(last.label, 'elsewhere');
  assert.ok(Math.abs((last.lat ?? 0) - CAFE.lat) < 0.001);
  assert.ok(r.segments.some((s) => s.label === 'walking'));
});
