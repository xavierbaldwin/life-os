import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holidays, summarize, workMonthOf, scheduledHours, zonedInstant, type ApprState } from '../src/lib/apprentice-core.ts';

const STATE: ApprState = {
  months: [
    { key: 'orientation', label: 'Safety & orientation', dates: null, hours: 64 },
    { key: '2026-05', label: 'May', dates: 'May 5 – May 29', hours: 137 },
    { key: '2026-06', label: 'June', dates: 'Jun 1 – Jun 26', hours: 150 },
    { key: '2026-07', label: 'July', dates: 'Jun 29 – Jul 24', hours: 142 },
    { key: '2026-08', label: 'August', dates: 'Jul 27 – Aug 28', hours: 180 },
    { key: '2026-09', label: 'September', dates: 'Aug 31 – Sep 25', hours: 108 },
    { key: '2026-10', label: 'October', dates: 'Sep 28 – Oct 30', hours: 180 },
    { key: '2026-11', label: 'November', dates: 'Nov 2 – Nov 27', hours: 152 },
  ],
  weeks: [{ week: '2026-11-30', hours: 38.5, note: '+1 hr' }, { week: '2026-12-07', hours: 46, note: null }],
  daysOff: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'].map((day) => ({ day, label: 'Vacation' })),
  school: [],
};

test('Ontario ICI holidays match the agreement table', () => {
  const h26 = holidays(2026), h27 = holidays(2027), h28 = holidays(2028);
  assert.equal(h26.get('2026-12-28'), 'Boxing Day');
  assert.equal(h27.get('2027-03-26'), 'Good Friday');
  assert.equal(h27.get('2027-05-24'), 'Victoria Day');
  assert.equal(h27.get('2027-12-27'), 'Christmas Day');
  assert.equal(h27.get('2027-12-28'), 'Boxing Day');
  assert.equal(h28.get('2028-01-03'), "New Year's Day");
  assert.equal(h28.get('2028-07-03'), 'Canada Day');
});

test('scheduled hours drop 7.5 per day off', () => {
  const own = new Set(STATE.daysOff.map((d) => d.day));
  assert.equal(scheduledHours('2026-12-21', own), 0);
  assert.equal(scheduledHours('2026-12-28', own), 22.5);
  assert.equal(scheduledHours('2027-02-15', own), 30);
});

test('work-months start the Sunday before the 1st', () => {
  assert.equal(workMonthOf('2026-11-30').key, '2026-12');
  assert.equal(workMonthOf('2026-11-27').key, '2026-11');
  assert.equal(workMonthOf('2026-12-28').key, '2027-01');
});

test('matches the tracker: 1,197.5 logged, 1,800 on Fri Apr 16 2027, 79 work days left', () => {
  const s = summarize(STATE, { iso: '2026-12-16', min: 6 * 60 });
  assert.equal(s.logged, 1197.5);
  assert.equal(s.estimated, 15); // Mon + Tue this week
  assert.equal(s.target?.date, '2027-04-16');
  assert.equal(s.target?.workDays, 79);
  assert.equal(s.nextOff?.date, '2026-12-21');
  assert.equal(s.months.find((m) => m.key === '2026-12')?.logged, 84.5);
  assert.equal(s.target?.at, zonedInstant('2027-04-16', 14 * 60 + 45));
  assert.equal(new Date(s.target!.at).toISOString(), '2027-04-16T18:45:00.000Z');
});

test('live accrual mid-shift', () => {
  const s = summarize(STATE, { iso: '2026-12-16', min: 7 * 60 + 465 / 2 });
  assert.ok(Math.abs(s.today.today - 3.75) < 1e-9);
  assert.ok(s.today.onShift);
});

test('school levels land after each milestone', () => {
  const s = summarize(STATE, { iso: '2026-12-16', min: 6 * 60 });
  const l1 = s.school.find((b) => b.level === 1)!;
  const m2 = s.milestones[1].date!; // 3,450 hrs
  assert.ok(l1.start! > m2 && l1.start! <= m2.slice(0, 8) + '31' || l1.start! > m2);
  assert.equal(new Date(l1.start + 'T00:00:00Z').getUTCDay(), 1);
  assert.equal(s.milestones.every((m) => m.date), true);
});
