import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAssignmentsFromCalendar,
  computeAssignmentDelta,
  setAssignmentStatus,
} from '../services/assignment-service.js';
import {
  ALARM_NAMES,
  isAutoSyncOverdue,
  syncAutoSyncAlarm,
  runReminderCheck,
  ensureAlarmsAndRecover,
} from '../services/scheduler-service.js';
import {
  sendAssignmentNotification,
  handleNotificationClick,
} from '../services/notification-service.js';
import { DEFAULT_SETTINGS } from '../services/storage-service.js';
import { parseIcs } from '../utils/ics-parser.js';

function createMockAlarms() {
  const map = new Map();
  return {
    map,
    async get(name) {
      return map.get(name) || undefined;
    },
    async create(name, info) {
      map.set(name, { name, ...info });
    },
    async clear(name) {
      return map.delete(name);
    },
  };
}

function createMockNotifications() {
  const created = [];
  const cleared = [];
  return {
    created,
    cleared,
    create(id, options, cb) {
      created.push({ id, options });
      if (cb) cb(id);
    },
    clear(id) {
      cleared.push(id);
    },
  };
}

test('computeAssignmentDelta detects new, updated deadline, and deleted assignments', () => {
  const prev = [
    { id: 'a1', deadlineVersion: '2026-12-25T10:00:00.000Z|timed', sourceHash: 'h1' },
    { id: 'a2', deadlineVersion: '2026-12-26T10:00:00.000Z|timed', sourceHash: 'h2' },
  ];
  const next = [
    { id: 'a1', deadlineVersion: '2026-12-27T10:00:00.000Z|timed', sourceHash: 'h1-new' }, // deadline changed
    { id: 'a3', deadlineVersion: '2026-12-28T10:00:00.000Z|timed', sourceHash: 'h3' }, // added
  ];
  const delta = computeAssignmentDelta(prev, next);
  assert.equal(delta.added, 1);
  assert.equal(delta.updated, 1);
  assert.equal(delta.deadlineChanged, 1);
  assert.equal(delta.deleted, 1);
  assert.deepEqual(delta.addedIds, ['a3']);
  assert.deepEqual(delta.deadlineChangedIds, ['a1']);
  assert.deepEqual(delta.deletedIds, ['a2']);
});

test('setAssignmentStatus toggles completion without mutating original array and sync preserves it', () => {
  const baseIcs = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:100@lms.ssn.edu.in
SUMMARY:Test Assignment is due
DTSTART:20261229T182900Z
DTEND:20261229T182900Z
CATEGORIES:CS101
END:VEVENT
END:VCALENDAR`;
  const now = new Date('2026-12-22T12:00:00.000Z');
  const first = buildAssignmentsFromCalendar(parseIcs(baseIcs), { now });

  const done = setAssignmentStatus(first.assignments, '100@lms.ssn.edu.in', 'completed', now);
  assert.equal(done.found, true);
  assert.equal(first.assignments[0].status, 'pending'); // immutable
  assert.equal(done.assignments[0].status, 'completed');

  // Re-sync with an updated deadline preserves completed status while surfacing deadlineChanged delta
  const movedIcs = baseIcs.replaceAll('20261229T182900Z', '20261230T182900Z');
  const resync = buildAssignmentsFromCalendar(parseIcs(movedIcs), {
    existingAssignments: done.assignments,
    now,
  });
  assert.equal(resync.assignments[0].status, 'completed');
  assert.equal(resync.delta.deadlineChanged, 1);

  const restored = setAssignmentStatus(resync.assignments, '100@lms.ssn.edu.in', 'pending', now);
  assert.equal(restored.assignments[0].status, 'pending');
  assert.equal(restored.assignments[0].completedAt, null);
});

test('syncAutoSyncAlarm schedules 15m default, reuses unchanged, updates changed, and clears when disabled', async () => {
  const alarmsApi = createMockAlarms();
  let settings = { ...DEFAULT_SETTINGS, autoSyncEnabled: true, syncIntervalMinutes: 15 };
  let url = 'https://lms.ssn.edu.in/calendar/export_execute.php?userid=1&authtoken=t';

  const first = await syncAutoSyncAlarm({
    alarmsApi,
    getSettings: async () => settings,
    getCalendarUrl: async () => url,
    updateSyncMeta: async () => ({}),
  });
  assert.equal(first.scheduled, true);
  assert.equal(first.intervalMinutes, 15);
  assert.equal(alarmsApi.map.get(ALARM_NAMES.SYNC).periodInMinutes, 15);
  assert.ok(first.nextAutoSyncAt);

  const second = await syncAutoSyncAlarm({
    alarmsApi,
    getSettings: async () => settings,
    getCalendarUrl: async () => url,
    updateSyncMeta: async () => ({}),
  });
  assert.equal(second.reused, true);

  settings = { ...settings, syncIntervalMinutes: 30 };
  const third = await syncAutoSyncAlarm({
    alarmsApi,
    getSettings: async () => settings,
    getCalendarUrl: async () => url,
    updateSyncMeta: async () => ({}),
  });
  assert.equal(third.reused, false);
  assert.equal(alarmsApi.map.get(ALARM_NAMES.SYNC).periodInMinutes, 30);

  settings = { ...settings, autoSyncEnabled: false };
  const fourth = await syncAutoSyncAlarm({
    alarmsApi,
    getSettings: async () => settings,
    getCalendarUrl: async () => url,
    updateSyncMeta: async () => ({}),
  });
  assert.equal(fourth.scheduled, false);
  assert.equal(alarmsApi.map.has(ALARM_NAMES.SYNC), false);
});

test('isAutoSyncOverdue and ensureAlarmsAndRecover trigger catch-up sync when last sync is stale', async () => {
  const url = 'https://lms.ssn.edu.in/calendar/export_execute.php?userid=1&authtoken=t';
  const settings = { ...DEFAULT_SETTINGS, autoSyncEnabled: true, syncIntervalMinutes: 15 };
  const now = new Date('2026-12-22T13:35:00.000Z'); // 24m after 13:11

  assert.equal(isAutoSyncOverdue(settings, { lastSyncAt: '2026-12-22T13:11:00.000Z' }, url, now), true);
  assert.equal(isAutoSyncOverdue(settings, { lastSyncAt: '2026-12-22T13:25:00.000Z' }, url, now), false);
  assert.equal(isAutoSyncOverdue({ ...settings, autoSyncEnabled: false }, { lastSyncAt: '2026-12-22T12:00:00.000Z' }, url, now), false);

  const alarmsApi = createMockAlarms();
  let syncCalls = 0;
  let meta = { lastSyncAt: '2026-12-22T13:11:00.000Z' };

  const res = await ensureAlarmsAndRecover({
    now: () => now,
    alarmsApi,
    getSettings: async () => settings,
    getSyncMeta: async () => meta,
    getCalendarUrl: async () => url,
    getAssignments: async () => [],
    getNotificationHistory: async () => ({}),
    setNotificationHistory: async () => {},
    updateSyncMeta: async (p) => { meta = { ...meta, ...p }; return meta; },
    onOverdueSync: async () => {
      syncCalls += 1;
      meta = { ...meta, lastSyncAt: now.toISOString() };
    },
  });

  assert.equal(res.caughtUpSync, true);
  assert.equal(syncCalls, 1);
  assert.ok(meta.nextAutoSyncAt);
});

test('runReminderCheck prevents duplicates across ticks & simulated service worker restarts', async () => {
  const alarmsApi = createMockAlarms();
  const notificationsApi = createMockNotifications();
  const openedTabs = [];
  const tabsApi = { create: async ({ url }) => openedTabs.push(url) };

  // Simulated persistent chrome.storage.local
  let historyStore = {};
  let targetsStore = {};
  let syncMetaStore = {};
  const assignments = [
    {
      id: 'assign-1@lms.ssn.edu.in',
      title: 'Hadoop Report',
      courseName: 'ICS1661',
      dueDateIso: '2026-12-29T18:29:00.000Z',
      deadlineVersion: '2026-12-29T18:29:00.000Z|timed',
      url: 'https://lms.ssn.edu.in/mod/assign/view.php?id=555',
      status: 'pending',
    },
  ];

  const makeDeps = (nowIso) => ({
    now: () => new Date(nowIso),
    alarmsApi,
    getAssignments: async () => assignments,
    getSettings: async () => DEFAULT_SETTINGS,
    getSyncMeta: async () => syncMetaStore,
    getCalendarUrl: async () => 'https://lms.ssn.edu.in/calendar/export_execute.php?u=1',
    getNotificationHistory: async () => ({ ...historyStore }),
    setNotificationHistory: async (h) => { historyStore = { ...h }; },
    updateSyncMeta: async (p) => { syncMetaStore = { ...syncMetaStore, ...p }; return syncMetaStore; },
    sendNotification: (payload) =>
      sendAssignmentNotification(payload, {
        notificationsApi,
        getTargets: async () => ({ ...targetsStore }),
        setTargets: async (t) => { targetsStore = { ...t }; },
      }),
  });

  // First tick at 5h50m before deadline -> sends 6h reminder
  const run1 = await runReminderCheck(makeDeps('2026-12-29T12:39:00.000Z'));
  assert.equal(run1.sentCount, 1);
  assert.equal(notificationsApi.created.length, 1);

  // Repeat tick & simulated worker restart via ensureAlarmsAndRecover -> ZERO duplicates
  const run2 = await ensureAlarmsAndRecover(makeDeps('2026-12-29T12:44:00.000Z'));
  assert.equal(run2.sentCount, 0);
  assert.equal(notificationsApi.created.length, 1);
  assert.ok(alarmsApi.map.has(ALARM_NAMES.SYNC));
  assert.ok(alarmsApi.map.has(ALARM_NAMES.REMINDER_HEARTBEAT));
  assert.ok(alarmsApi.map.has(ALARM_NAMES.REMINDER_TICK));

  // Click notification after restart -> opens direct trusted assignment URL & cleans up
  const notifId = notificationsApi.created[0].id;
  const clickRes = await handleNotificationClick(notifId, {
    notificationsApi,
    tabsApi,
    getTargets: async () => ({ ...targetsStore }),
    setTargets: async (t) => { targetsStore = { ...t }; },
  });
  assert.equal(clickRes.opened, true);
  assert.deepEqual(openedTabs, ['https://lms.ssn.edu.in/mod/assign/view.php?id=555']);
  assert.ok(notificationsApi.cleared.includes(notifId));
  assert.equal(targetsStore[notifId], undefined);
});

test('handleNotificationClick blocks untrusted external URLs', async () => {
  const notificationsApi = createMockNotifications();
  const openedTabs = [];
  let targetsStore = {
    'evil-notif': { url: 'https://phishing.example.com/login', isFallback: false },
  };
  const res = await handleNotificationClick('evil-notif', {
    notificationsApi,
    tabsApi: { create: async ({ url }) => openedTabs.push(url) },
    getTargets: async () => ({ ...targetsStore }),
    setTargets: async (t) => { targetsStore = { ...t }; },
  });
  assert.equal(res.opened, false);
  assert.equal(res.reason, 'UNTRUSTED_URL');
  assert.equal(openedTabs.length, 0);
});

test('sendAssignmentNotification reports denied permission clearly and retries without buttons when rejected', async () => {
  const deniedApi = {
    getPermissionLevel: (cb) => cb('denied'),
    create: () => { throw new Error('Should not be called'); },
  };
  await assert.rejects(
    () =>
      sendAssignmentNotification(
        { notificationId: 'n1', options: { type: 'basic', title: 'T', message: 'M' }, target: {} },
        { notificationsApi: deniedApi, getTargets: async () => ({}), setTargets: async () => {} }
      ),
    /blocked for Chrome/i
  );

  const calls = [];
  const fallbackApi = {
    getPermissionLevel: (cb) => cb('granted'),
    create(id, opts, cb) {
      calls.push(opts);
      if (opts.buttons) {
        throw new Error('Adding buttons to notifications is not supported');
      }
      cb(id);
    },
  };
  await sendAssignmentNotification(
    {
      notificationId: 'n2',
      options: {
        type: 'basic',
        iconUrl: 'assets/icons/icon128.png',
        title: 'T',
        message: 'M',
        buttons: [{ title: 'Open Assignment' }],
        requireInteraction: true,
      },
      target: { url: 'https://lms.ssn.edu.in/calendar/view.php' },
    },
    { notificationsApi: fallbackApi, getTargets: async () => ({}), setTargets: async () => {} }
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[1].buttons, undefined);
});
