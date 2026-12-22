/**
 * Manifest V3 background service worker for SSN Assignment Reminder.
 * Coordinates:
 * - Periodic and manual SSN Moodle LMS calendar sync via chrome.alarms
 * - Delta detection (added / updated / deadlineChanged / deleted)
 * - Configurable deadline reminders (default 6h / 3h / 1h) with duplicate prevention
 * - Clickable desktop notifications (direct URL or verified LMS calendar fallback)
 * - Assignment completion management (excluding completed items from reminders)
 * - Service worker restart & missed-reminder recovery
 */

import { fetchAndParseCalendar, CalendarFetchError } from '../services/calendar-service.js';
import {
  buildAssignmentsFromCalendar,
  setAssignmentStatus,
} from '../services/assignment-service.js';
import {
  getCalendarUrl,
  setCalendarUrl,
  getAssignments,
  setAssignments,
  getSettings,
  getSyncMeta,
  updateSyncMeta,
  saveSettings,
  clearStoredCalendarData,
  getSafeDashboardState,
  getSafeSettingsState,
} from '../services/storage-service.js';
import {
  ALARM_NAMES,
  isAutoSyncOverdue,
  syncAutoSyncAlarm,
  syncHeartbeatAlarm,
  runReminderCheck,
  ensureAlarmsAndRecover,
} from '../services/scheduler-service.js';
import {
  handleNotificationClick,
  handleNotificationClosed,
  sendAssignmentNotification,
} from '../services/notification-service.js';
import { buildNotificationPayload } from '../services/reminder-service.js';
import { validateCalendarUrl, isTrustedLmsUrl, redactSensitiveUrl } from '../utils/link-extractor.js';

/** @type {Promise<any> | null} */
let activeSyncPromise = null;

/**
 * Execute a full calendar sync against the saved private SSN LMS URL.
 * Updates delta stats, recalculates reminders, and deduplicates concurrent syncs.
 */
async function performSync() {
  if (activeSyncPromise) return activeSyncPromise;

  activeSyncPromise = (async () => {
    const calendarUrl = await getCalendarUrl();
    if (!calendarUrl) {
      const errorMsg = 'No SSN LMS calendar URL is configured. Open Settings to add your export link.';
      const syncMeta = await updateSyncMeta({
        status: 'error',
        lastSyncAt: new Date().toISOString(),
        lastError: errorMsg,
        lastErrorCode: 'MISSING_URL',
      });
      await syncAutoSyncAlarm();
      return { ok: false, error: errorMsg, code: 'MISSING_URL', syncMeta };
    }

    await updateSyncMeta({ status: 'syncing', lastError: null, lastErrorCode: null });

    try {
      const parsed = await fetchAndParseCalendar(calendarUrl);
      const existingAssignments = await getAssignments();
      const { assignments, stats, delta } = buildAssignmentsFromCalendar(parsed, {
        existingAssignments,
        now: new Date(),
      });

      await setAssignments(assignments);
      await updateSyncMeta({
        status: 'success',
        lastSyncAt: parsed.fetchedAt,
        lastSuccessAt: parsed.fetchedAt,
        lastError: null,
        lastErrorCode: null,
        totalEventsParsed: stats.totalEventsParsed,
        assignmentsDetected: stats.assignmentsDetected,
        nonAssignmentsSkipped: stats.nonAssignmentsSkipped,
        calendarEmpty: parsed.isEmpty,
        lastDelta: {
          added: delta.added,
          updated: delta.updated,
          deleted: delta.deleted,
          deadlineChanged: delta.deadlineChanged,
        },
      });

      // Keep nextAutoSyncAt accurate and immediately evaluate reminders.
      await syncAutoSyncAlarm();
      const reminderResult = await runReminderCheck();
      const syncMeta = (await getSafeDashboardState()).syncMeta;

      return { ok: true, assignments, delta, reminderResult, syncMeta };
    } catch (err) {
      const code = err instanceof CalendarFetchError ? err.code : 'SYNC_ERROR';
      const safeMessage = redactSensitiveUrl(
        err?.message || 'Calendar synchronization failed unexpectedly.',
        calendarUrl
      );
      const syncMeta = await updateSyncMeta({
        status: 'error',
        lastSyncAt: new Date().toISOString(),
        lastError: safeMessage,
        lastErrorCode: code,
      });
      return { ok: false, error: safeMessage, code, syncMeta };
    }
  })();

  try {
    return await activeSyncPromise;
  } finally {
    activeSyncPromise = null;
  }
}

/**
 * Toggle an assignment between completed and pending and refresh reminder alarms.
 * @param {string} assignmentId
 * @param {'completed' | 'pending'} status
 */
async function updateAssignmentCompletion(assignmentId, status) {
  const existing = await getAssignments();
  const { found, assignments } = setAssignmentStatus(existing, assignmentId, status, new Date());
  if (!found) {
    return { ok: false, error: 'Assignment not found.' };
  }

  await setAssignments(assignments);
  await runReminderCheck();
  const dashboardState = await getSafeDashboardState();
  return { ok: true, ...dashboardState };
}

/**
 * Route messages from popup and settings pages.
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'GET_DASHBOARD_STATE': {
        const state = await getSafeDashboardState();
        sendResponse({ ok: true, ...state });
        break;
      }
      case 'GET_SETTINGS_STATE': {
        const state = await getSafeSettingsState();
        sendResponse({ ok: true, ...state });
        break;
      }
      case 'SAVE_CALENDAR_URL': {
        const validation = validateCalendarUrl(message.url || '');
        if (!validation.valid || !validation.normalizedUrl) {
          sendResponse({ ok: false, error: validation.error, code: 'INVALID_URL' });
          break;
        }
        await setCalendarUrl(validation.normalizedUrl);
        await syncAutoSyncAlarm();
        await syncHeartbeatAlarm();

        if (message.syncNow) {
          const syncResult = await performSync();
          const settingsState = await getSafeSettingsState();
          sendResponse({ ...syncResult, settingsState });
        } else {
          const settingsState = await getSafeSettingsState();
          sendResponse({ ok: true, settingsState });
        }
        break;
      }
      case 'SAVE_PREFERENCES': {
        const updatedSettings = await saveSettings(message.settings || {});
        await syncAutoSyncAlarm();
        await syncHeartbeatAlarm();
        await runReminderCheck();
        const settingsState = await getSafeSettingsState();
        sendResponse({ ok: true, settings: updatedSettings, settingsState });
        break;
      }
      case 'CLEAR_CALENDAR_URL': {
        await clearStoredCalendarData();
        await syncAutoSyncAlarm();
        await runReminderCheck();
        const settingsState = await getSafeSettingsState();
        sendResponse({ ok: true, settingsState });
        break;
      }
      case 'SYNC_NOW': {
        const syncResult = await performSync();
        sendResponse(syncResult);
        break;
      }
      case 'TOGGLE_ASSIGNMENT_STATUS': {
        const targetStatus = message.status === 'completed' ? 'completed' : 'pending';
        const result = await updateAssignmentCompletion(message.id, targetStatus);
        sendResponse(result);
        break;
      }
      case 'CHECK_REMINDERS_NOW': {
        const reminderResult = await runReminderCheck();
        const settingsState = await getSafeSettingsState();
        sendResponse({ ok: true, reminderResult, settingsState });
        break;
      }
      case 'SEND_TEST_NOTIFICATION': {
        const now = new Date();
        const dueDate = new Date(now.getTime() + 60 * 60_000); // 1 hour from now
        const testAssignment = {
          id: `test-notification-${now.getTime()}`,
          title: '[TEST] Sample Assignment Reminder',
          courseName: 'TEST-COURSE (Sample Only)',
          dueDateIso: dueDate.toISOString(),
          isAllDay: false,
          deadlineVersion: `${dueDate.toISOString()}|timed`,
          url: null, // Uses verified SSN LMS Calendar fallback
          status: 'pending',
        };
        const payload = buildNotificationPayload(
          {
            assignment: testAssignment,
            rule: { minutesBefore: 60 },
            key: `test-${now.getTime()}`,
            msRemaining: 60 * 60_000,
          },
          now
        );
        payload.options.title = 'SSN Assignment Reminder (Test)';
        await sendAssignmentNotification(payload);
        sendResponse({
          ok: true,
          notificationId: payload.notificationId,
          preview: {
            title: payload.options.title,
            message: payload.options.message,
            contextMessage: payload.options.contextMessage,
            button: payload.options.buttons[0].title,
            targetUrl: payload.target.url,
          },
        });
        break;
      }
      case 'OPEN_ASSIGNMENT_URL': {
        const url = message.url;
        if (!isTrustedLmsUrl(url)) {
          sendResponse({
            ok: false,
            error: 'Refused to open an untrusted or missing assignment URL.',
          });
          break;
        }
        await chrome.tabs.create({ url });
        sendResponse({ ok: true });
        break;
      }
      default:
        sendResponse({ ok: false, error: 'Unknown extension message.' });
    }
  })().catch((err) => {
    const safeMsg = redactSensitiveUrl(err?.message || 'An internal extension error occurred.');
    sendResponse({ ok: false, error: safeMsg || 'An internal extension error occurred.' });
  });

  // Keep message channel open for async response.
  return true;
});

/**
 * Alarm handler (periodic auto-sync, reminder tick, and missed-sync/reminder heartbeat).
 */
chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm?.name) return;
  if (alarm.name === ALARM_NAMES.SYNC) {
    performSync().catch(() => {});
  } else if (alarm.name === ALARM_NAMES.REMINDER_TICK) {
    runReminderCheck().catch(() => {});
  } else if (alarm.name === ALARM_NAMES.REMINDER_HEARTBEAT) {
    (async () => {
      const [settings, syncMeta, calendarUrl] = await Promise.all([
        getSettings(),
        getSyncMeta(),
        getCalendarUrl(),
      ]);
      if (isAutoSyncOverdue(settings, syncMeta, calendarUrl, new Date())) {
        await performSync();
      } else {
        await syncAutoSyncAlarm();
      }
      await runReminderCheck();
    })().catch(() => {});
  }
});

/**
 * Notification click handlers (body click + action button click).
 * Target URLs are restored from chrome.storage.local so this survives SW restarts.
 */
chrome.notifications.onClicked.addListener((notificationId) => {
  handleNotificationClick(notificationId).catch(() => {});
});

chrome.notifications.onButtonClicked.addListener((notificationId) => {
  handleNotificationClick(notificationId).catch(() => {});
});

chrome.notifications.onClosed.addListener((notificationId) => {
  handleNotificationClosed(notificationId).catch(() => {});
});

/**
 * Lifecycle recovery hooks for Manifest V3 service worker restarts.
 */
chrome.runtime.onInstalled.addListener(() => {
  ensureAlarmsAndRecover({ onOverdueSync: performSync }).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarmsAndRecover({ onOverdueSync: performSync }).catch(() => {});
});

// Idempotent recovery whenever Chrome wakes the worker (also catches up overdue syncs).
ensureAlarmsAndRecover({ onOverdueSync: performSync }).catch(() => {});
