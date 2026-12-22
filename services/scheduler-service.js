/**
 * Chrome Alarms scheduler & reminder runner for Manifest V3 reliability.
 * Zero reliance on in-memory timers (no setInterval / setTimeout).
 * Reconstructs alarms cleanly from persisted chrome.storage.local state
 * and triggers an immediate catch-up sync when an auto-sync window was missed.
 */

import {
  evaluateDueReminders,
  buildNotificationPayload,
  pruneNotificationHistory,
} from './reminder-service.js';
import { sendAssignmentNotification } from './notification-service.js';
import {
  getAssignments,
  getSettings,
  getSyncMeta,
  getNotificationHistory,
  setNotificationHistory,
  updateSyncMeta,
  getCalendarUrl,
} from './storage-service.js';

export const ALARM_NAMES = Object.freeze({
  SYNC: 'ssn-lms-sync',
  REMINDER_TICK: 'ssn-lms-reminder-tick',
  REMINDER_HEARTBEAT: 'ssn-lms-reminder-heartbeat',
});

const HEARTBEAT_MINUTES = 5;
const MIN_ONE_SHOT_DELAY_MS = 30_000;
const STALE_ALARM_GRACE_MS = 60_000;

/**
 * Determine whether automatic sync is overdue based on persisted timestamps.
 * Protects against missed alarms caused by device sleep, browser restarts,
 * or extension reloads in chrome://extensions.
 *
 * @param {{ autoSyncEnabled?: boolean, syncIntervalMinutes?: number }} settings
 * @param {{ lastSyncAt?: string | null, lastSuccessAt?: string | null }} syncMeta
 * @param {string | null} calendarUrl
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isAutoSyncOverdue(settings, syncMeta, calendarUrl, now = new Date()) {
  if (!calendarUrl || !settings || settings.autoSyncEnabled === false) return false;
  const intervalMs = Math.max(1, settings.syncIntervalMinutes || 15) * 60_000;
  const lastRef = syncMeta?.lastSyncAt || syncMeta?.lastSuccessAt || null;
  if (!lastRef) return true;
  const lastMs = new Date(lastRef).getTime();
  if (Number.isNaN(lastMs)) return true;
  return now.getTime() - lastMs >= intervalMs;
}

/**
 * Configure or clear the periodic LMS auto-sync alarm based on persisted settings.
 * Recreates the alarm if missing, period changed, or its scheduled time is stale.
 * Also persists `nextAutoSyncAt` so the UI displays the exact next sync time.
 */
export async function syncAutoSyncAlarm(deps = {}) {
  const alarmsApi = deps.alarmsApi || chrome.alarms;
  const loadSettings = deps.getSettings || getSettings;
  const loadCalendarUrl = deps.getCalendarUrl || getCalendarUrl;
  const patchSyncMeta = deps.updateSyncMeta || updateSyncMeta;
  const nowMs = (deps.now ? deps.now() : new Date()).getTime();

  const [settings, calendarUrl] = await Promise.all([loadSettings(), loadCalendarUrl()]);
  const existing = await alarmsApi.get(ALARM_NAMES.SYNC);

  if (!calendarUrl || !settings.autoSyncEnabled) {
    if (existing) await alarmsApi.clear(ALARM_NAMES.SYNC);
    await patchSyncMeta({ nextAutoSyncAt: null });
    return { scheduled: false, intervalMinutes: null, nextAutoSyncAt: null };
  }

  const desiredMinutes = Math.max(1, settings.syncIntervalMinutes || 15);
  const existingStale =
    existing &&
    typeof existing.scheduledTime === 'number' &&
    existing.scheduledTime < nowMs - STALE_ALARM_GRACE_MS;

  if (existing && existing.periodInMinutes === desiredMinutes && !existingStale) {
    const nextAutoSyncAt =
      typeof existing.scheduledTime === 'number'
        ? new Date(existing.scheduledTime).toISOString()
        : new Date(nowMs + desiredMinutes * 60_000).toISOString();
    await patchSyncMeta({ nextAutoSyncAt });
    return { scheduled: true, intervalMinutes: desiredMinutes, reused: true, nextAutoSyncAt };
  }

  await alarmsApi.create(ALARM_NAMES.SYNC, {
    delayInMinutes: desiredMinutes,
    periodInMinutes: desiredMinutes,
  });

  const created = await alarmsApi.get(ALARM_NAMES.SYNC);
  const nextAutoSyncAt =
    created && typeof created.scheduledTime === 'number'
      ? new Date(created.scheduledTime).toISOString()
      : new Date(nowMs + desiredMinutes * 60_000).toISOString();

  await patchSyncMeta({ nextAutoSyncAt });
  return { scheduled: true, intervalMinutes: desiredMinutes, reused: false, nextAutoSyncAt };
}

/**
 * Ensure the lightweight heartbeat alarm exists while notifications or auto-sync are enabled.
 * Acts as a safety net for recovering missed syncs or reminders after sleep/wake.
 */
export async function syncHeartbeatAlarm(deps = {}) {
  const alarmsApi = deps.alarmsApi || chrome.alarms;
  const loadSettings = deps.getSettings || getSettings;
  const settings = await loadSettings();
  const existing = await alarmsApi.get(ALARM_NAMES.REMINDER_HEARTBEAT);

  if (!settings.notificationsEnabled && !settings.autoSyncEnabled) {
    if (existing) await alarmsApi.clear(ALARM_NAMES.REMINDER_HEARTBEAT);
    return { scheduled: false };
  }

  if (!existing || existing.periodInMinutes !== HEARTBEAT_MINUTES) {
    await alarmsApi.create(ALARM_NAMES.REMINDER_HEARTBEAT, {
      delayInMinutes: HEARTBEAT_MINUTES,
      periodInMinutes: HEARTBEAT_MINUTES,
    });
  }
  return { scheduled: true };
}

/**
 * Schedule the next exact one-shot reminder alarm from `nextReminderAtMs`.
 */
export async function scheduleNextReminderAlarm(nextReminderAtMs, deps = {}) {
  const alarmsApi = deps.alarmsApi || chrome.alarms;
  const nowMs = (deps.now ? deps.now() : new Date()).getTime();

  if (!nextReminderAtMs || !Number.isFinite(nextReminderAtMs)) {
    await alarmsApi.clear(ALARM_NAMES.REMINDER_TICK);
    return null;
  }

  const when = Math.max(nowMs + MIN_ONE_SHOT_DELAY_MS, nextReminderAtMs);
  await alarmsApi.create(ALARM_NAMES.REMINDER_TICK, { when });
  return new Date(when).toISOString();
}

/**
 * Evaluate persisted assignments against reminder rules, emit due notifications
 * (deduplicated via persisted history), record suppressed missed thresholds,
 * prune old history, and schedule the next reminder alarm.
 */
export async function runReminderCheck(deps = {}) {
  const now = deps.now ? deps.now() : new Date();
  const loadAssignments = deps.getAssignments || getAssignments;
  const loadSettings = deps.getSettings || getSettings;
  const loadHistory = deps.getNotificationHistory || getNotificationHistory;
  const saveHistory = deps.setNotificationHistory || setNotificationHistory;
  const patchSyncMeta = deps.updateSyncMeta || updateSyncMeta;
  const sendNotif = deps.sendNotification || sendAssignmentNotification;
  const alarmsApi = deps.alarmsApi || chrome.alarms;

  const [assignments, settings, rawHistory] = await Promise.all([
    loadAssignments(),
    loadSettings(),
    loadHistory(),
  ]);

  const history = { ...rawHistory };
  const evaluation = evaluateDueReminders(assignments, settings, history, now);

  const sentIds = [];
  const sentKeys = [];
  const errors = [];

  // Record superseded older missed thresholds immediately so they never fire late.
  for (const suppressedKey of evaluation.suppressedKeys) {
    history[suppressedKey] = {
      status: 'suppressed',
      sentAt: now.toISOString(),
      reason: 'superseded_by_more_urgent_reminder',
    };
  }

  for (const reminder of evaluation.dueReminders) {
    const payload = buildNotificationPayload(reminder, now);
    try {
      await sendNotif(payload);
      history[reminder.key] = {
        status: 'sent',
        notificationId: payload.notificationId,
        sentAt: now.toISOString(),
        assignmentId: reminder.assignment.id,
        deadlineVersion: reminder.assignment.deadlineVersion,
        minutesBefore: reminder.rule.minutesBefore,
        isLateRecovery: reminder.isLateRecovery,
      };
      sentIds.push(payload.notificationId);
      sentKeys.push(reminder.key);
    } catch (err) {
      errors.push(err?.message || 'Notification delivery failed');
    }
  }

  const prunedHistory = pruneNotificationHistory(history, assignments, now);
  if (
    evaluation.suppressedKeys.length > 0 ||
    sentKeys.length > 0 ||
    Object.keys(prunedHistory).length !== Object.keys(rawHistory).length
  ) {
    await saveHistory(prunedHistory);
  }

  const nextReminderAt = await scheduleNextReminderAlarm(evaluation.nextReminderAtMs, {
    alarmsApi,
    now: () => now,
  });

  await patchSyncMeta({
    lastReminderCheckAt: now.toISOString(),
    nextReminderAt,
  });

  return {
    checkedAt: now.toISOString(),
    sentCount: sentIds.length,
    sentIds,
    sentKeys,
    suppressedCount: evaluation.suppressedKeys.length,
    nextReminderAt,
    errors,
  };
}

/**
 * Idempotent full alarm & reminder bootstrap.
 * Called on chrome.runtime.onInstalled, chrome.runtime.onStartup, and worker boot.
 * Triggers an immediate catch-up sync if the last sync is overdue.
 */
export async function ensureAlarmsAndRecover(deps = {}) {
  const now = deps.now ? deps.now() : new Date();
  const loadSettings = deps.getSettings || getSettings;
  const loadSyncMeta = deps.getSyncMeta || getSyncMeta;
  const loadCalendarUrl = deps.getCalendarUrl || getCalendarUrl;
  const triggerSync = deps.onOverdueSync || null;

  await syncAutoSyncAlarm({ ...deps, now: () => now });
  await syncHeartbeatAlarm(deps);

  const [settings, syncMeta, calendarUrl] = await Promise.all([
    loadSettings(),
    loadSyncMeta(),
    loadCalendarUrl(),
  ]);

  let caughtUpSync = false;
  if (triggerSync && isAutoSyncOverdue(settings, syncMeta, calendarUrl, now)) {
    caughtUpSync = true;
    await triggerSync();
    await syncAutoSyncAlarm({ ...deps, now: () => new Date() });
  }

  const reminderResult = await runReminderCheck({ ...deps, now: () => now });
  return { ...reminderResult, caughtUpSync };
}
