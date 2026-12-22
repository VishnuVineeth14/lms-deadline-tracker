import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getUniqueCourses,
  queryAssignments,
  buildAssignmentsFromCalendar,
} from '../services/assignment-service.js';
import { normalizeSettings, maskCalendarUrl } from '../services/storage-service.js';
import { parseIcs } from '../utils/ics-parser.js';

const NOW = new Date(2026, 11, 22, 10, 0, 0); // Dec 22, 2026 10:00 local

const SAMPLE = [
  {
    id: '1',
    title: 'Hadoop Bakery Analytics',
    courseName: 'ICS1661-Cloud Computing',
    description: 'Cluster job report',
    dueDateIso: new Date(2026, 11, 22, 23, 59, 0).toISOString(), // Today
    status: 'pending',
  },
  {
    id: '2',
    title: 'Neural Network Lab',
    courseName: 'ICS1664-Deep Learning',
    description: 'PyTorch model',
    dueDateIso: new Date(2026, 11, 23, 8, 0, 0).toISOString(), // Within 24h
    status: 'pending',
  },
  {
    id: '3',
    title: 'Compiler Design Task',
    courseName: 'ICS1661-Cloud Computing',
    description: 'Parser worksheet',
    dueDateIso: new Date(2026, 11, 26, 18, 0, 0).toISOString(), // Within 7d
    status: 'pending',
  },
  {
    id: '4',
    title: 'Old Ethics Essay',
    courseName: null,
    description: '',
    dueDateIso: new Date(2026, 11, 21, 23, 59, 0).toISOString(), // Overdue
    status: 'pending',
  },
  {
    id: '5',
    title: 'Done Security Quiz',
    courseName: 'ICS1702-Security',
    description: '',
    dueDateIso: new Date(2026, 11, 22, 12, 0, 0).toISOString(), // Today but completed
    status: 'completed',
  },
];

test('getUniqueCourses returns sorted unique non-empty course names', () => {
  assert.deepEqual(getUniqueCourses(SAMPLE), [
    'ICS1661-Cloud Computing',
    'ICS1664-Deep Learning',
    'ICS1702-Security',
  ]);
});

test('queryAssignments filters by search query across title, course, and description', () => {
  assert.deepEqual(
    queryAssignments(SAMPLE, { query: 'hadoop' }, NOW).map((a) => a.id),
    ['1']
  );
  assert.deepEqual(
    queryAssignments(SAMPLE, { query: 'ICS1661' }, NOW).map((a) => a.id),
    ['1', '3']
  );
  assert.deepEqual(
    queryAssignments(SAMPLE, { query: 'pytorch' }, NOW).map((a) => a.id),
    ['2']
  );
});

test('queryAssignments filters by course including unspecified course', () => {
  assert.deepEqual(
    queryAssignments(SAMPLE, { course: 'ICS1661-Cloud Computing' }, NOW).map((a) => a.id),
    ['1', '3']
  );
  assert.deepEqual(
    queryAssignments(SAMPLE, { course: '__unspecified__' }, NOW).map((a) => a.id),
    ['4']
  );
});

test('queryAssignments filters by deadline window and combines criteria', () => {
  assert.deepEqual(
    queryAssignments(SAMPLE, { status: 'pending', deadline: 'today' }, NOW).map((a) => a.id),
    ['1']
  );
  assert.deepEqual(
    queryAssignments(SAMPLE, { status: 'pending', deadline: '24h' }, NOW).map((a) => a.id),
    ['1', '2']
  );
  assert.deepEqual(
    queryAssignments(SAMPLE, { status: 'pending', deadline: '7d' }, NOW).map((a) => a.id),
    ['1', '2', '3']
  );
  assert.deepEqual(
    queryAssignments(SAMPLE, { deadline: 'overdue' }, NOW).map((a) => a.id),
    ['4']
  );
  assert.deepEqual(
    queryAssignments(
      SAMPLE,
      { status: 'pending', course: 'ICS1661-Cloud Computing', deadline: 'today', query: 'bakery' },
      NOW
    ).map((a) => a.id),
    ['1']
  );
});

test('normalizeSettings clamps sync intervals, deduplicates reminder rules, and rejects invalid values', () => {
  const s = normalizeSettings({
    syncIntervalMinutes: 0,
    reminderRules: [
      { id: 'a', minutesBefore: 60, enabled: true },
      { id: 'b', minutesBefore: 60, enabled: false }, // duplicate -> dropped
      { id: 'c', minutesBefore: 360, enabled: true },
      { id: 'd', minutesBefore: -10, enabled: true }, // invalid -> dropped
      { id: 'e', minutesBefore: 99999, enabled: true }, // out of range -> dropped
    ],
  });
  assert.equal(s.syncIntervalMinutes, 1);
  assert.equal(s.reminderRules.length, 2);
  assert.deepEqual(
    s.reminderRules.map((r) => r.minutesBefore),
    [360, 60]
  );
});

test('maskCalendarUrl hides query tokens safely', () => {
  const masked = maskCalendarUrl(
    'https://lms.ssn.edu.in/calendar/export_execute.php?userid=99&authtoken=secret123'
  );
  assert.equal(masked, 'https://lms.ssn.edu.in/calendar/export_execute.php?[hidden]');
  assert.equal(masked.includes('secret123'), false);
  assert.equal(masked.includes('userid'), false);
});

test('large calendar (500 events) parses and normalizes quickly', () => {
  const blocks = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
  for (let i = 0; i < 500; i += 1) {
    const isAssign = i % 2 === 0;
    const day = String((i % 28) + 1).padStart(2, '0');
    blocks.push(
      'BEGIN:VEVENT',
      `UID:bulk-${i}@lms.ssn.edu.in`,
      `SUMMARY:${isAssign ? `Assignment ${i} is due` : `Lecture ${i}`}`,
      `DTSTART:202612${day}T182900Z`,
      `DTEND:202612${day}T182900Z`,
      `CATEGORIES:CS${i % 5}-Course`,
      'END:VEVENT'
    );
  }
  blocks.push('END:VCALENDAR');

  const start = Date.now();
  const parsed = parseIcs(blocks.join('\r\n'));
  const { assignments, stats } = buildAssignmentsFromCalendar(parsed, { now: NOW });
  const elapsedMs = Date.now() - start;

  assert.equal(stats.totalEventsParsed, 500);
  assert.equal(assignments.length, 250);
  assert.equal(stats.nonAssignmentsSkipped, 250);
  assert.ok(elapsedMs < 1500, `Expected <1500ms, got ${elapsedMs}ms`);
});
