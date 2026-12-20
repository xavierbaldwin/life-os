import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, overlaySleep, type GpsPoint, type PlaceDef } from '../src/lib/classify.ts';

const HOME: PlaceDef = { id: 1, name: 'Home', lat: 43.6532, lon: -79.3832, radius_m: 120 };
const WORK: PlaceDef = { id: 2, name: 'Work', lat: 43.5890, lon: -79.6441, radius_m: 250 };
const DAY = Date.UTC(2026, 11, 14, 5, 0, 0); // midnight Toronto
const MIN = 60_000;

function track(from: { lat: number; lon: number }, to: { lat: number; lon: number }, t0: number, minutes: number, motion: string[], stepMin = 1): GpsPoint[] {
  const out: GpsPoint[] = [];
  const n = Math.round(minutes / stepMin);
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    out.push({ t: t0 + i * stepMin * MIN, lat: from.lat + (to.lat - from.lat) * f, lon: from.lon + (to.lon - from.lon) * f, motion, speed: null, acc: 10 });
  }
  return out;
}
function stay(pl: { lat: number; lon: number }, t0: number, minutes: number, stepMin = 10): GpsPoint[] {
  const out: GpsPoint[] = [];
  for (let m = 0; m <= minutes; m += stepMin) out.push({ t: t0 + m * MIN, lat: pl.lat + 0.0001, lon: pl.lon, motion: ['stationary'], speed: 0, acc: 15 });
  return out;
}
const mins = (s: { start: number; end: number }) => (s.end - s.start) / MIN;

const commuteDay = () => [
  ...stay(HOME, DAY - 60 * MIN, 60 * 6 + 60),
  ...track(HOME, WORK, DAY + 6 * 60 * MIN + 1 * MIN, 40, ['driving']),
  ...stay(WORK, DAY + 6 * 60 * MIN + 45 * MIN, 8.5 * 60),
  ...track(WORK, HOME, DAY + 15 * 60 * MIN + 20 * MIN, 45, ['driving']),
  ...stay(HOME, DAY + 16 * 60 * MIN + 10 * MIN, 120),
];

test('home → drive → work → drive → home day', () => {
  const r = classify(commuteDay(), [HOME, WORK], DAY, DAY + 20 * 60 * MIN);
  assert.deepEqual(r.segments.map((s) => `${s.label}:${s.placeId ?? ''}`), ['place:1', 'driving:', 'place:2', 'driving:', 'place:1']);
  const work = r.segments[2];
  assert.ok(mins(work) > 8 * 60 && mins(work) < 9 * 60);
  assert.ok(r.driving_m > 42_000 && r.driving_m < 47_000, `driving_m=${r.driving_m}`);
  const total = r.segments.reduce((a, s) => a + mins(s), 0);
  assert.ok(Math.abs(total - 20 * 60) <= 2);
});

test('no data → whole window unknown', () => {
  const r = classify([], [HOME], DAY, DAY + 60 * MIN);
  assert.equal(r.segments.length, 1);
  assert.equal(r.segments[0].label, 'unknown');
});

test('short traffic stop inside a drive is absorbed', () => {
  const STOP = { lat: 43.62, lon: -79.5 };
  const pts = [
    ...stay(HOME, DAY, 60),
    ...track(HOME, STOP, DAY + 61 * MIN, 15, ['driving']),
    { t: DAY + 77 * MIN, lat: 43.62, lon: -79.5, speed: 0, motion: ['stationary'] },
    { t: DAY + 79 * MIN, lat: 43.62, lon: -79.5, speed: 0, motion: ['stationary'] },
    ...track(STOP, WORK, DAY + 80 * MIN, 15, ['driving']),
    ...stay(WORK, DAY + 96 * MIN, 120),
  ];
  const r = classify(pts, [HOME, WORK], DAY, DAY + 4 * 60 * MIN);
  assert.deepEqual(r.segments.map((s) => s.label), ['place', 'driving', 'place']);
});

test('untagged stop becomes elsewhere with centroid', () => {
  const CAFE = { lat: 43.66, lon: -79.40 };
  const pts: GpsPoint[] = [
    ...stay(HOME, DAY, 60),
    ...track(HOME, CAFE, DAY + 61 * MIN, 12, ['walking']),
    ...Array.from({ length: 5 }, (_, i) => ({ t: DAY + (75 + i * 10) * MIN, lat: CAFE.lat, lon: CAFE.lon, speed: 0, motion: ['stationary'] })),
  ];
  const r = classify(pts, [HOME], DAY, DAY + 3 * 60 * MIN);
  const last = r.segments[r.segments.length - 1];
  assert.equal(last.label, 'elsewhere');
  assert.ok(Math.abs((last.lat ?? 0) - CAFE.lat) < 0.001);
  assert.ok(r.segments.some((s) => s.label === 'walking'));
});

test('WHOOP sleep replaces the night at home and keeps where you slept', () => {
  const end = DAY + 24 * 60 * MIN;
  const c = classify(commuteDay(), [HOME, WORK], DAY, end);
  const slept = overlaySleep(c, [
    { start: DAY - 2 * 60 * MIN, end: DAY + 5 * 60 * MIN + 30 * MIN }, // 22:00 → 05:30
    { start: DAY + 22 * 60 * MIN + 30 * MIN, end: DAY + 30 * 60 * MIN }, // 22:30 → next day
  ], DAY, end);
  const labels = slept.segments.map((s) => s.label);
  assert.deepEqual(labels, ['sleep', 'place', 'driving', 'place', 'driving', 'place', 'sleep']);
  assert.equal(mins(slept.segments[0]), 330);
  assert.equal(slept.segments[0].placeId, 1);
  assert.equal(mins(slept.segments[6]), 90);
  const total = slept.segments.reduce((a, s) => a + mins(s), 0);
  assert.ok(Math.abs(total - 24 * 60) <= 1);
  assert.equal(slept.driving_m, c.driving_m);
});

test('sleep with no GPS still counts', () => {
  const r = overlaySleep(classify([], [], DAY, DAY + 8 * 60 * MIN), [{ start: DAY - 60 * MIN, end: DAY + 7 * 60 * MIN }], DAY, DAY + 8 * 60 * MIN);
  assert.deepEqual(r.segments.map((s) => [s.label, mins(s)]), [['sleep', 420], ['unknown', 60]]);
});

test('overlapping sleeps are merged, never double counted', () => {
  const r = overlaySleep(classify([], [], DAY, DAY + 10 * 60 * MIN), [
    { start: DAY - 60 * MIN, end: DAY + 6 * 60 * MIN },
    { start: DAY + 2 * 60 * MIN, end: DAY + 7 * 60 * MIN },
  ], DAY, DAY + 10 * 60 * MIN);
  const total = r.segments.reduce((a, s) => a + mins(s), 0);
  assert.equal(total, 600);
  assert.deepEqual(r.segments.map((s) => [s.label, mins(s)]), [['sleep', 420], ['unknown', 180]]);
});

test('two nearby untagged stops stay two stops, each with its own pin', () => {
  const A = { lat: 43.7000, lon: -79.4000 };
  const B = { lat: 43.7040, lon: -79.4000 }; // ~445 m north
  const pts = [
    ...stay(A, DAY + 12 * 60 * MIN, 40, 2),
    ...track(A, B, DAY + 12 * 60 * MIN + 41 * MIN, 1, ['walking'], 0.5),
    ...stay(B, DAY + 12 * 60 * MIN + 43 * MIN, 50, 2),
  ];
  const r = classify(pts, [], DAY + 12 * 60 * MIN, DAY + 14 * 60 * MIN);
  const stops = r.segments.filter((s) => s.label === 'elsewhere');
  assert.equal(stops.length, 2, r.segments.map((s) => `${s.label}:${mins(s).toFixed(0)}`).join(' '));
  assert.ok(Math.abs(stops[0].lat! - A.lat) < 0.0005 && Math.abs(stops[1].lat! - B.lat) < 0.0005);
});

test('GPS jitter at one stop does not split it', () => {
  const A = { lat: 43.7000, lon: -79.4000 };
  const pts = stay(A, DAY + 12 * 60 * MIN, 90, 3).map((p, i) => (i % 7 === 3 ? { ...p, lat: p.lat + 0.0012 } : p)); // ~130 m jumps
  const r = classify(pts, [], DAY + 12 * 60 * MIN, DAY + 13.5 * 60 * MIN);
  assert.equal(r.segments.filter((s) => s.label === 'elsewhere').length, 1);
});
