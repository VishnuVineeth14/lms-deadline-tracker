import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIcs } from '../utils/ics-parser.js';
import {
  buildAssignmentsFromCalendar,
  computeDashboardStats,
  filterAssignments,
  getUrgencyLevel,
} from '../services/assignment-service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('buildAssignmentsFromCalendar extracts real SSN Moodle sample and skips non-assignments', () => {
  const parsed = parseIcs(fixture('ssn-moodle-sample.ics'));
  const now = new Date('2026-12-22T12:00:00.000Z');
  const { assignments, stats } = buildAssignmentsFromCalendar(parsed, { now });

  assert.equal(stats.totalEventsParsed, 6);
  assert.equal(stats.assignmentsDetected, 3);
  assert.equal(stats.nonAssignmentsSkipped, 3);

  // Verify the exact SSN event the user shared
  const hadoop = assignments.find((a) => a.uid === '43429@lms.ssn.edu.in');
  assert.ok(hadoop);
  assert.equal(hadoop.title, 'Bakery Sales Analytics using Hadoop');
  assert.equal(hadoop.courseName, 'ICS1661-CP (TCP)-CSE-M.Tech-27');
  assert.equal(hadoop.dueDateIso, '2026-12-29T18:29:00.000Z');
  assert.equal(hadoop.deadlineSource, 'DTSTART');
  assert.equal(hadoop.url, null); // Never fabricated!

  // Quiz window should resolve to DTEND (close time)
  const quiz = assignments.find((a) => a.uid === '50002@lms.ssn.edu.in');
  assert.ok(quiz);
  assert.equal(quiz.title, 'Unit 3 Quiz');
  assert.equal(quiz.dueDateIso, '2026-12-23T12:30:00.000Z');
  assert.equal(quiz.deadlineSource, 'DTEND');
  assert.equal(quiz.url, 'https://lms.ssn.edu.in/mod/quiz/view.php?id=2211');

  // Sorted nearest deadline first
  assert.equal(assignments[0].uid, '50002@lms.ssn.edu.in');
  assert.equal(assignments[1].uid, '50001@lms.ssn.edu.in');
  assert.equal(assignments[2].uid, '43429@lms.ssn.edu.in');
});

test('buildAssignmentsFromCalendar handles edge cases, deduplication, cancellation, and RRULE', () => {
  const parsed = parseIcs(fixture('moodle-edge-cases.ics'));
  const now = new Date('2026-12-22T12:00:00.000Z');
  const { assignments } = buildAssignmentsFromCalendar(parsed, { now });

  // Cancelled event excluded
  assert.equal(assignments.find((a) => a.uid === 'edge-cancelled@lms.ssn.edu.in'), undefined);

  // Duplicate UID keeps higher SEQUENCE
  const dup = assignments.find((a) => a.uid === 'edge-dup@lms.ssn.edu.in');
  assert.equal(dup.title, 'Duplicate Assignment v2');
  assert.equal(dup.dueDateIso, '2026-12-30T10:00:00.000Z');

  // Missing summary and deadline handled gracefully
  const missing = assignments.find((a) => a.uid === 'edge-missing@lms.ssn.edu.in');
  assert.ok(missing);
  assert.equal(missing.title, 'Untitled Assignment');
  assert.equal(missing.missingTitle, true);
  assert.equal(missing.courseName, null);
  assert.equal(missing.dueDateIso, null);

  // All-day event keeps DTSTART date rather than exclusive DTEND next day
  const allDay = assignments.find((a) => a.uid === 'edge-allday@lms.ssn.edu.in');
  assert.equal(allDay.isAllDay, true);
  assert.equal(allDay.dateOnly, '2026-12-28');
  assert.equal(allDay.deadlineSource, 'DTSTART');

  // Recurring weekly assignment expands to 3 instances (4 minus 1 EXDATE)
  const recurring = assignments.filter((a) => a.uid === 'edge-recurring@lms.ssn.edu.in');
  assert.equal(recurring.length, 3);
});

test('buildAssignmentsFromCalendar preserves completed status on re-sync', () => {
  const parsed = parseIcs(fixture('ssn-moodle-sample.ics'));
  const now = new Date('2026-12-22T12:00:00.000Z');
  const existing = [
    {
      id: '43429@lms.ssn.edu.in',
      status: 'completed',
      completedAt: '2026-12-22T11:00:00.000Z',
      firstSeenAt: '2026-12-20T09:00:00.000Z',
    },
  ];
  const { assignments } = buildAssignmentsFromCalendar(parsed, {
    existingAssignments: existing,
    now,
  });
  const hadoop = assignments.find((a) => a.uid === '43429@lms.ssn.edu.in');
  assert.equal(hadoop.status, 'completed');
  assert.equal(hadoop.firstSeenAt, '2026-12-20T09:00:00.000Z');
});

test('urgency levels, stats, and filters match requirements', () => {
  const now = new Date('2026-12-22T12:00:00.000Z');
  const items = [
    { id: '1', title: 'Late', status: 'pending', dueDateIso: '2026-12-22T10:00:00.000Z' },
    { id: '2', title: 'Urgent', status: 'pending', dueDateIso: '2026-12-22T15:00:00.000Z' },
    { id: '3', title: 'Soon', status: 'pending', dueDateIso: '2026-12-23T06:00:00.000Z' },
    { id: '4', title: 'Later', status: 'pending', dueDateIso: '2026-12-28T12:00:00.000Z' },
    { id: '5', title: 'Done', status: 'completed', dueDateIso: '2026-12-22T11:00:00.000Z' },
  ];

  assert.equal(getUrgencyLevel(items[0], now), 'overdue');
  assert.equal(getUrgencyLevel(items[1], now), 'urgent');
  assert.equal(getUrgencyLevel(items[2], now), 'approaching');
  assert.equal(getUrgencyLevel(items[3], now), 'upcoming');
  assert.equal(getUrgencyLevel(items[4], now), 'completed');

  const stats = computeDashboardStats(items, now);
  assert.equal(stats.pending, 4);
  assert.equal(stats.overdue, 1);
  assert.equal(stats.completed, 1);
  assert.equal(stats.upcoming, 3);
  assert.ok(stats.dueToday >= 1);

  assert.equal(filterAssignments(items, 'overdue', now).length, 1);
  assert.equal(filterAssignments(items, 'completed', now).length, 1);
  assert.equal(filterAssignments(items, 'pending', now).length, 4);
  assert.equal(filterAssignments(items, 'all', now).length, 5);
});
