import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeReminderKey,
  evaluateDueReminders,
  buildNotificationPayload,
  pruneNotificationHistory,
} from '../services/reminder-service.js';
import { DEFAULT_SETTINGS, normalizeSettings } from '../services/storage-service.js';
import { VERIFIED_LMS_CALENDAR_URL } from '../utils/link-extractor.js';

const BASE_ASSIGNMENT = {
  id: '43429@lms.ssn.edu.in',
  title: 'Bakery Sales Analytics using Hadoop',
  courseName: 'ICS1661-CP (TCP)-CSE-M.Tech-27',
  dueDateIso: '2026-12-29T18:29:00.000Z',
  isAllDay: false,
  deadlineVersion: '2026-12-29T18:29:00.000Z|timed',
  url: null,
  status: 'pending',
};

test('evaluateDueReminders triggers 6-hour reminder at 5h55m before deadline', () => {
  const now = new Date('2026-12-29T12:34:00.000Z'); // 5h55m left
  const res = evaluateDueReminders([BASE_ASSIGNMENT], DEFAULT_SETTINGS, {}, now);

  assert.equal(res.dueReminders.length, 1);
  assert.equal(res.dueReminders[0].rule.minutesBefore, 360);
  assert.equal(res.suppressedKeys.length, 0);
  // Next reminder should be the 3-hour mark (15:29 UTC)
  assert.equal(new Date(res.nextReminderAtMs).toISOString(), '2026-12-29T15:29:00.000Z');
});

test('evaluateDueReminders triggers 3-hour reminder after 6-hour was already sent', () => {
  const now = new Date('2026-12-29T15:34:00.000Z'); // 2h55m left
  const history = {
    [makeReminderKey(BASE_ASSIGNMENT.id, BASE_ASSIGNMENT.deadlineVersion, 360)]: {
      status: 'sent',
      sentAt: '2026-12-29T12:29:00.000Z',
    },
  };
  const res = evaluateDueReminders([BASE_ASSIGNMENT], DEFAULT_SETTINGS, history, now);

  assert.equal(res.dueReminders.length, 1);
  assert.equal(res.dueReminders[0].rule.minutesBefore, 180);
  assert.equal(new Date(res.nextReminderAtMs).toISOString(), '2026-12-29T17:29:00.000Z');
});

test('evaluateDueReminders triggers 1-hour reminder after 6h and 3h were sent', () => {
  const now = new Date('2026-12-29T17:34:00.000Z'); // 55m left
  const history = {
    [makeReminderKey(BASE_ASSIGNMENT.id, BASE_ASSIGNMENT.deadlineVersion, 360)]: { status: 'sent' },
    [makeReminderKey(BASE_ASSIGNMENT.id, BASE_ASSIGNMENT.deadlineVersion, 180)]: { status: 'sent' },
  };
  const res = evaluateDueReminders([BASE_ASSIGNMENT], DEFAULT_SETTINGS, history, now);

  assert.equal(res.dueReminders.length, 1);
  assert.equal(res.dueReminders[0].rule.minutesBefore, 60);
  assert.equal(res.nextReminderAtMs, null);
});

test('missed reminder recovery sends only the most urgent threshold and suppresses older ones', () => {
  const now = new Date('2026-12-29T17:40:00.000Z'); // 49m left; laptop was asleep across 6h, 3h, 1h
  const res = evaluateDueReminders([BASE_ASSIGNMENT], DEFAULT_SETTINGS, {}, now);

  assert.equal(res.dueReminders.length, 1);
  assert.equal(res.dueReminders[0].rule.minutesBefore, 60);
  assert.equal(res.dueReminders[0].isLateRecovery, true);
  assert.deepEqual(res.suppressedKeys, [
    makeReminderKey(BASE_ASSIGNMENT.id, BASE_ASSIGNMENT.deadlineVersion, 360),
    makeReminderKey(BASE_ASSIGNMENT.id, BASE_ASSIGNMENT.deadlineVersion, 180),
  ]);
});

test('completed and overdue assignments do not generate reminders', () => {
  const completed = { ...BASE_ASSIGNMENT, status: 'completed' };
  const soonNow = new Date('2026-12-29T17:30:00.000Z');
  assert.equal(evaluateDueReminders([completed], DEFAULT_SETTINGS, {}, soonNow).dueReminders.length, 0);

  const overdueNow = new Date('2026-12-29T19:00:00.000Z');
  assert.equal(evaluateDueReminders([BASE_ASSIGNMENT], DEFAULT_SETTINGS, {}, overdueNow).dueReminders.length, 0);
});

test('disabled reminder rule and global notification toggle are respected', () => {
  const now = new Date('2026-12-29T15:30:00.000Z'); // 2h59m left
  const customSettings = normalizeSettings({
    notificationsEnabled: true,
    reminderRules: [
      { id: 'rem-6h', minutesBefore: 360, enabled: false },
      { id: 'rem-3h', minutesBefore: 180, enabled: false },
      { id: 'rem-1h', minutesBefore: 60, enabled: true },
    ],
  });
  const res = evaluateDueReminders([BASE_ASSIGNMENT], customSettings, {}, now);
  assert.equal(res.dueReminders.length, 0);
  assert.equal(new Date(res.nextReminderAtMs).toISOString(), '2026-12-29T17:29:00.000Z');

  const offSettings = { ...DEFAULT_SETTINGS, notificationsEnabled: false };
  assert.equal(evaluateDueReminders([BASE_ASSIGNMENT], offSettings, {}, now).dueReminders.length, 0);
});

test('deadline change produces a new deadlineVersion and re-enables reminders', () => {
  const oldKey = makeReminderKey(BASE_ASSIGNMENT.id, BASE_ASSIGNMENT.deadlineVersion, 60);
  const history = { [oldKey]: { status: 'sent' } };

  const moved = {
    ...BASE_ASSIGNMENT,
    dueDateIso: '2026-12-30T18:29:00.000Z',
    deadlineVersion: '2026-12-30T18:29:00.000Z|timed',
  };
  const now = new Date('2026-12-30T17:35:00.000Z');
  const res = evaluateDueReminders([moved], DEFAULT_SETTINGS, history, now);

  assert.equal(res.dueReminders.length, 1);
  assert.equal(res.dueReminders[0].rule.minutesBefore, 60);
});

test('buildNotificationPayload uses direct URL when available and verified LMS fallback otherwise', () => {
  const now = new Date('2026-12-29T12:29:00.000Z');
  const fallbackPayload = buildNotificationPayload(
    { assignment: BASE_ASSIGNMENT, rule: { minutesBefore: 360 }, key: 'k1', msRemaining: 360 * 60_000 },
    now
  );
  assert.equal(fallbackPayload.options.title, 'SSN Assignment Reminder');
  assert.ok(fallbackPayload.options.message.includes('Bakery Sales Analytics using Hadoop'));
  assert.ok(fallbackPayload.options.message.includes('ICS1661-CP (TCP)-CSE-M.Tech-27'));
  assert.equal(fallbackPayload.target.url, VERIFIED_LMS_CALENDAR_URL);
  assert.equal(fallbackPayload.target.isFallback, true);
  assert.equal(fallbackPayload.options.buttons[0].title, 'Open LMS Calendar');

  const directAssignment = {
    ...BASE_ASSIGNMENT,
    url: 'https://lms.ssn.edu.in/mod/assign/view.php?id=1234',
  };
  const directPayload = buildNotificationPayload(
    { assignment: directAssignment, rule: { minutesBefore: 60 }, key: 'k2', msRemaining: 60 * 60_000 },
    now
  );
  assert.equal(directPayload.target.url, 'https://lms.ssn.edu.in/mod/assign/view.php?id=1234');
  assert.equal(directPayload.target.isFallback, false);
  assert.equal(directPayload.options.buttons[0].title, 'Open Assignment');
  assert.equal(directPayload.options.priority, 2);
});

test('pruneNotificationHistory keeps active and recent entries, drops stale removed entries', () => {
  const now = new Date('2026-12-29T12:00:00.000Z');
  const history = {
    '43429@lms.ssn.edu.in::v1::60': { sentAt: '2026-09-01T00:00:00.000Z' }, // active ID -> keep
    'old-removed::v1::60': { sentAt: '2026-10-01T00:00:00.000Z' }, // stale & removed -> drop
    'recent-removed::v1::60': { sentAt: '2026-12-20T00:00:00.000Z' }, // recent -> keep
  };
  const pruned = pruneNotificationHistory(history, [BASE_ASSIGNMENT], now);
  assert.ok(pruned['43429@lms.ssn.edu.in::v1::60']);
  assert.ok(pruned['recent-removed::v1::60']);
  assert.equal(pruned['old-removed::v1::60'], undefined);
});
