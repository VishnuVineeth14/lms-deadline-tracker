/**
 * Pure reminder scheduling & duplicate-prevention engine.
 * Designed to be 100% deterministic and testable with injected clocks.
 */

import { formatDueDate, formatRemainingTime } from '../utils/date-utils.js';
import { isTrustedLmsUrl, VERIFIED_LMS_CALENDAR_URL } from '../utils/link-extractor.js';

const HISTORY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Stable deduplication key tied to assignment ID, deadline version, and reminder interval.
 * Changing an assignment's deadline automatically produces a new deadlineVersion,
 * resetting reminders cleanly without clearing unrelated history.
 *
 * @param {string} assignmentId
 * @param {string} deadlineVersion
 * @param {number} minutesBefore
 * @returns {string}
 */
export function makeReminderKey(assignmentId, deadlineVersion, minutesBefore) {
  return `${assignmentId}::${deadlineVersion || 'none'}::${minutesBefore}`;
}

/**
 * Return enabled reminder rules sorted from earliest (largest minutesBefore)
 * to most urgent (smallest minutesBefore).
 * @param {{ notificationsEnabled?: boolean, reminderRules?: Array<{ minutesBefore: number, enabled: boolean }> }} settings
 */
export function getEnabledReminderRules(settings) {
  if (!settings || settings.notificationsEnabled === false) return [];
  if (!Array.isArray(settings.reminderRules)) return [];
  return settings.reminderRules
    .filter((r) => r && r.enabled !== false && Number.isFinite(r.minutesBefore) && r.minutesBefore > 0)
    .sort((a, b) => b.minutesBefore - a.minutesBefore);
}

/**
 * Evaluate which reminders should fire right now, which missed older thresholds
 * should be suppressed (anti-spam), and when the next future reminder is due.
 *
 * @param {Array<Record<string, any>>} assignments
 * @param {{ notificationsEnabled?: boolean, reminderRules?: Array<any> }} settings
 * @param {Record<string, any>} history
 * @param {Date} [now]
 * @returns {{
 *   dueReminders: Array<{
 *     assignment: Record<string, any>,
 *     rule: { id?: string, minutesBefore: number, enabled: boolean, label?: string },
 *     key: string,
 *     suppressedKeys: string[],
 *     triggerAtMs: number,
 *     msRemaining: number,
 *     isLateRecovery: boolean
 *   }>,
 *   suppressedKeys: string[],
 *   nextReminderAtMs: number | null
 * }}
 */
export function evaluateDueReminders(assignments, settings, history = {}, now = new Date()) {
  const rules = getEnabledReminderRules(settings);
  if (rules.length === 0) {
    return { dueReminders: [], suppressedKeys: [], nextReminderAtMs: null };
  }

  const nowMs = now.getTime();
  const dueReminders = [];
  const allSuppressedKeys = [];
  let nextReminderAtMs = null;

  for (const assignment of assignments || []) {
    if (!assignment || assignment.status === 'completed') continue;
    if (!assignment.dueDateIso) continue;

    const dueMs = new Date(assignment.dueDateIso).getTime();
    if (Number.isNaN(dueMs)) continue;

    // Skip already-overdue deadlines; reminders are strictly before submission.
    const msRemaining = dueMs - nowMs;
    if (msRemaining <= 0) continue;

    const dlVersion = assignment.deadlineVersion || `${assignment.dueDateIso}|${assignment.isAllDay ? 'allday' : 'timed'}`;
    const crossedUnseen = [];

    for (const rule of rules) {
      const triggerAtMs = dueMs - rule.minutesBefore * 60_000;
      const key = makeReminderKey(assignment.id, dlVersion, rule.minutesBefore);

      if (history[key]) continue;

      if (triggerAtMs <= nowMs) {
        crossedUnseen.push({ rule, key, triggerAtMs });
      } else if (nextReminderAtMs === null || triggerAtMs < nextReminderAtMs) {
        nextReminderAtMs = triggerAtMs;
      }
    }

    if (crossedUnseen.length === 0) continue;

    // Rules are sorted descending by minutesBefore, so the last element is the most urgent.
    const mostUrgent = crossedUnseen[crossedUnseen.length - 1];
    const suppressedKeys = crossedUnseen.slice(0, -1).map((entry) => entry.key);
    allSuppressedKeys.push(...suppressedKeys);

    // Consider a reminder a late recovery if fired more than 5 minutes after its scheduled instant.
    const isLateRecovery = nowMs - mostUrgent.triggerAtMs > 5 * 60_000;

    dueReminders.push({
      assignment,
      rule: mostUrgent.rule,
      key: mostUrgent.key,
      suppressedKeys,
      triggerAtMs: mostUrgent.triggerAtMs,
      msRemaining,
      isLateRecovery,
    });
  }

  // Sort urgent reminders first when multiple fire in the same tick.
  dueReminders.sort((a, b) => a.msRemaining - b.msRemaining);

  return {
    dueReminders,
    suppressedKeys: allSuppressedKeys,
    nextReminderAtMs,
  };
}

/**
 * Format a clean, student-friendly notification payload and verified click target.
 * Never fabricates an assignment URL — falls back to the verified SSN LMS calendar
 * page when the ICS event omitted a direct URL.
 *
 * @param {{ assignment: Record<string, any>, rule: { minutesBefore: number }, key: string, msRemaining: number }} reminder
 * @param {Date} [now]
 */
export function buildNotificationPayload(reminder, now = new Date()) {
  const { assignment, rule, key } = reminder;
  const remainingText = formatRemainingTime(assignment.dueDateIso, now).replace(/^Due in /i, '');
  const dueText = formatDueDate(assignment.dueDateIso, assignment.isAllDay);

  const courseSuffix = assignment.courseName ? ` (${assignment.courseName})` : '';
  const message = `Your "${assignment.title}"${courseSuffix} assignment is due in ${remainingText}.`;

  const hasDirectUrl = isTrustedLmsUrl(assignment.url);
  const targetUrl = hasDirectUrl ? assignment.url : VERIFIED_LMS_CALENDAR_URL;
  const isFallback = !hasDirectUrl;

  const urgencyLabel =
    rule.minutesBefore <= 60
      ? 'Final reminder'
      : rule.minutesBefore <= 180
        ? 'Urgent reminder'
        : 'Upcoming deadline';

  const priority = rule.minutesBefore <= 180 ? 2 : 1;

  // deterministic, safe Chrome notification ID
  const notificationId = `ssn-rem::${key}`;

  // Resolve extension-absolute icon URL when running in Chrome (prevents relative path errors in MV3 workers).
  const iconUrl =
    typeof chrome !== 'undefined' && typeof chrome.runtime?.getURL === 'function'
      ? chrome.runtime.getURL('assets/icons/icon128.png')
      : 'assets/icons/icon128.png';

  return {
    notificationId,
    options: {
      type: 'basic',
      iconUrl,
      title: 'SSN Assignment Reminder',
      message,
      contextMessage: `${urgencyLabel} • Due ${dueText}`,
      priority,
      requireInteraction: rule.minutesBefore <= 60,
      buttons: [
        { title: hasDirectUrl ? 'Open Assignment' : 'Open LMS Calendar' },
      ],
    },
    target: {
      assignmentId: assignment.id,
      deadlineVersion: assignment.deadlineVersion,
      minutesBefore: rule.minutesBefore,
      title: assignment.title,
      url: targetUrl,
      isFallback,
      sentAt: now.toISOString(),
    },
  };
}

/**
 * Prune stale notification history entries (> 30 days old) for deleted/expired assignments
 * so chrome.storage.local stays small over semesters.
 *
 * @param {Record<string, any>} history
 * @param {Array<Record<string, any>>} assignments
 * @param {Date} [now]
 */
export function pruneNotificationHistory(history, assignments, now = new Date()) {
  const activeIds = new Set((assignments || []).map((a) => a.id));
  const cutoffMs = now.getTime() - HISTORY_RETENTION_MS;
  const next = {};

  for (const [key, entry] of Object.entries(history || {})) {
    const sentMs = entry?.sentAt ? new Date(entry.sentAt).getTime() : 0;
    const idPrefix = key.split('::')[0];
    if (activeIds.has(idPrefix) || sentMs >= cutoffMs) {
      next[key] = entry;
    }
  }

  return next;
}
