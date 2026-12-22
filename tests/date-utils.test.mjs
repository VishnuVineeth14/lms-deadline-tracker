import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseIcsDate,
  expandRRule,
  formatRemainingTime,
  isSameLocalDay,
} from '../utils/date-utils.js';

test('parseIcsDate converts UTC SSN Moodle deadline accurately', () => {
  const res = parseIcsDate({ raw: '20261229T182900Z', params: {} });
  assert.equal(res.iso, '2026-12-29T18:29:00.000Z');
  assert.equal(res.isAllDay, false);
  assert.equal(res.sourceTz, 'UTC');
});

test('parseIcsDate resolves Asia/Kolkata TZID to exact UTC instant', () => {
  const res = parseIcsDate({
    raw: '20261225T235900',
    params: { TZID: 'Asia/Kolkata' },
  });
  // 23:59 IST == 18:29 UTC
  assert.equal(res.iso, '2026-12-25T18:29:00.000Z');
  assert.equal(res.sourceTz, 'Asia/Kolkata');
});

test('parseIcsDate falls back to VTIMEZONE offset for custom TZID', () => {
  const res = parseIcsDate(
    { raw: '20261226T180000', params: { TZID: 'Custom/SSN+0530' } },
    { timezones: { 'Custom/SSN+0530': { standardOffset: '+0530', daylightOffset: null } } }
  );
  assert.equal(res.iso, '2026-12-26T12:30:00.000Z');
  assert.equal(res.warning, null);
});

test('parseIcsDate handles all-day VALUE=DATE without shifting day', () => {
  const res = parseIcsDate({ raw: '20261228', params: { VALUE: 'DATE' } });
  assert.equal(res.isAllDay, true);
  assert.equal(res.dateOnly, '2026-12-28');
  const d = new Date(res.iso);
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 11);
  assert.equal(d.getDate(), 28);
  assert.equal(d.getHours(), 23);
  assert.equal(d.getMinutes(), 59);
});

test('parseIcsDate returns null for missing or malformed timestamps', () => {
  assert.equal(parseIcsDate(null), null);
  assert.equal(parseIcsDate({ raw: 'not-a-date' }), null);
});

test('expandRRule expands weekly events and respects EXDATE and COUNT', () => {
  const occs = expandRRule(
    '2026-12-22T18:00:00.000Z',
    { FREQ: 'WEEKLY', INTERVAL: '1', COUNT: '4' },
    ['2026-12-29T18:00:00.000Z'],
    { now: new Date('2026-12-22T12:00:00.000Z') }
  );
  assert.deepEqual(occs, [
    '2026-12-22T18:00:00.000Z',
    '2027-01-05T18:00:00.000Z',
    '2027-01-12T18:00:00.000Z',
  ]);
});

test('formatRemainingTime displays upcoming and overdue durations clearly', () => {
  const now = new Date('2026-12-22T12:00:00.000Z');
  assert.equal(formatRemainingTime('2026-12-22T15:30:00.000Z', now), 'Due in 3h 30m');
  assert.equal(formatRemainingTime('2026-12-24T15:00:00.000Z', now), 'Due in 2d 3h');
  assert.equal(formatRemainingTime('2026-12-22T10:00:00.000Z', now), 'Overdue by 2h');
  assert.equal(formatRemainingTime(null, now), 'Deadline missing');
});

test('isSameLocalDay compares local calendar dates properly', () => {
  const a = new Date(2026, 11, 22, 9, 0);
  const b = new Date(2026, 11, 22, 23, 30);
  const c = new Date(2026, 11, 23, 0, 5);
  assert.equal(isSameLocalDay(a, b), true);
  assert.equal(isSameLocalDay(a, c), false);
});
