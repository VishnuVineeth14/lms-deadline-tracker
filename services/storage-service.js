/**
 * Chrome Storage (local) service.
 * Keeps private LMS calendar URLs, assignments, settings, and notification history
 * strictly local on this device (never synced to the cloud).
 */

export const STORAGE_KEYS = Object.freeze({
  CALENDAR_URL: 'calendarUrl',
  ASSIGNMENTS: 'assignments',
  SYNC_META: 'syncMeta',
  SETTINGS: 'settings',
  NOTIFICATION_HISTORY: 'notificationHistory',
  NOTIFICATION_TARGETS: 'notificationTargets',
});

export const DEFAULT_REMINDER_RULES = Object.freeze([
  { id: 'rem-6h', minutesBefore: 360, enabled: true, label: '6 hours before' },
  { id: 'rem-3h', minutesBefore: 180, enabled: true, label: '3 hours before' },
  { id: 'rem-1h', minutesBefore: 60, enabled: true, label: '1 hour before' },
]);

export const DEFAULT_SETTINGS = Object.freeze({
  autoSyncEnabled: true,
  syncIntervalMinutes: 15,
  notificationsEnabled: true,
  reminderRules: DEFAULT_REMINDER_RULES.map((r) => ({ ...r })),
});

export const DEFAULT_SYNC_DELTA = Object.freeze({
  added: 0,
  updated: 0,
  deleted: 0,
  deadlineChanged: 0,
});

export const DEFAULT_SYNC_META = Object.freeze({
  status: 'idle', // 'idle' | 'syncing' | 'success' | 'error'
  lastSyncAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastErrorCode: null,
  totalEventsParsed: 0,
  assignmentsDetected: 0,
  nonAssignmentsSkipped: 0,
  calendarEmpty: false,
  lastDelta: { ...DEFAULT_SYNC_DELTA },
  lastReminderCheckAt: null,
  nextReminderAt: null,
  nextAutoSyncAt: null,
});

/**
 * Normalize user settings so missing or out-of-range values fall back safely.
 * @param {Partial<typeof DEFAULT_SETTINGS> | null | undefined} raw
 */
export function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const parsedInterval = Number.parseInt(String(src.syncIntervalMinutes ?? DEFAULT_SETTINGS.syncIntervalMinutes), 10);
  const syncIntervalMinutes = Number.isFinite(parsedInterval)
    ? Math.max(1, Math.min(1440, parsedInterval))
    : DEFAULT_SETTINGS.syncIntervalMinutes;

  let reminderRules = DEFAULT_REMINDER_RULES.map((r) => ({ ...r }));
  if (Array.isArray(src.reminderRules) && src.reminderRules.length > 0) {
    const cleaned = [];
    const seenMinutes = new Set();
    for (let i = 0; i < src.reminderRules.length; i += 1) {
      const rule = src.reminderRules[i];
      const minutes = Number.parseInt(String(rule?.minutesBefore), 10);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10080) continue;
      if (seenMinutes.has(minutes)) continue;
      seenMinutes.add(minutes);
      cleaned.push({
        id: typeof rule.id === 'string' && rule.id ? rule.id : `rem-${minutes}m`,
        minutesBefore: minutes,
        enabled: rule.enabled !== false,
        label: formatRuleLabel(minutes),
      });
    }
    if (cleaned.length > 0) {
      cleaned.sort((a, b) => b.minutesBefore - a.minutesBefore);
      reminderRules = cleaned;
    }
  }

  return {
    autoSyncEnabled: src.autoSyncEnabled !== false,
    syncIntervalMinutes,
    notificationsEnabled: src.notificationsEnabled !== false,
    reminderRules,
  };
}

/**
 * Human-readable label for a reminder rule duration.
 * @param {number} minutesBefore
 * @returns {string}
 */
export function formatRuleLabel(minutesBefore) {
  if (minutesBefore % 60 === 0) {
    const hrs = minutesBefore / 60;
    return hrs === 1 ? '1 hour before' : `${hrs} hours before`;
  }
  return `${minutesBefore} min before`;
}

/**
 * Produce a privacy-safe masked preview of the stored calendar URL.
 * Never exposes query parameters such as authtoken or userid.
 * @param {string | null} rawUrl
 * @returns {string}
 */
export function maskCalendarUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    const hasQuery = Boolean(parsed.search);
    return `${parsed.origin}${parsed.pathname}${hasQuery ? '?[hidden]' : ''}`;
  } catch {
    return '[Configured URL hidden]';
  }
}

export class StorageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StorageError';
    this.code = 'STORAGE_ERROR';
  }
}

/** @param {string[]} keys */
async function storageGet(keys) {
  try {
    return await chrome.storage.local.get(keys);
  } catch (err) {
    const detail = String(err?.message || '');
    throw new StorageError(
      detail.includes('quota')
        ? 'Local Chrome storage is full. Try removing old calendar data in Settings.'
        : 'Unable to read saved extension data from local Chrome storage.'
    );
  }
}

/** @param {Record<string, any>} data */
async function storageSet(data) {
  try {
    await chrome.storage.local.set(data);
  } catch (err) {
    const detail = String(err?.message || '');
    throw new StorageError(
      detail.includes('quota')
        ? 'Local Chrome storage quota exceeded. Clear stored calendar data in Settings and sync again.'
        : 'Unable to save extension data to local Chrome storage.'
    );
  }
}

/** @returns {Promise<string | null>} */
export async function getCalendarUrl() {
  const data = await storageGet([STORAGE_KEYS.CALENDAR_URL]);
  const url = data[STORAGE_KEYS.CALENDAR_URL];
  return typeof url === 'string' && url.trim() ? url.trim() : null;
}

/** @param {string} url */
export async function setCalendarUrl(url) {
  await storageSet({ [STORAGE_KEYS.CALENDAR_URL]: url.trim() });
}

export async function removeCalendarUrl() {
  await chrome.storage.local.remove([STORAGE_KEYS.CALENDAR_URL]);
}

/** @returns {Promise<Array<Record<string, any>>>} */
export async function getAssignments() {
  const data = await storageGet([STORAGE_KEYS.ASSIGNMENTS]);
  return Array.isArray(data[STORAGE_KEYS.ASSIGNMENTS]) ? data[STORAGE_KEYS.ASSIGNMENTS] : [];
}

/** @param {Array<Record<string, any>>} assignments */
export async function setAssignments(assignments) {
  await storageSet({ [STORAGE_KEYS.ASSIGNMENTS]: assignments });
}

/** @returns {Promise<typeof DEFAULT_SYNC_META>} */
export async function getSyncMeta() {
  const data = await storageGet([STORAGE_KEYS.SYNC_META]);
  const raw = data[STORAGE_KEYS.SYNC_META] || {};
  return {
    ...DEFAULT_SYNC_META,
    ...raw,
    lastDelta: { ...DEFAULT_SYNC_DELTA, ...(raw.lastDelta || {}) },
  };
}

/** @param {Partial<typeof DEFAULT_SYNC_META>} patch */
export async function updateSyncMeta(patch) {
  const current = await getSyncMeta();
  const next = {
    ...current,
    ...patch,
    lastDelta: patch.lastDelta
      ? { ...DEFAULT_SYNC_DELTA, ...patch.lastDelta }
      : current.lastDelta,
  };
  await storageSet({ [STORAGE_KEYS.SYNC_META]: next });
  return next;
}

/** @returns {Promise<ReturnType<typeof normalizeSettings>>} */
export async function getSettings() {
  const data = await storageGet([STORAGE_KEYS.SETTINGS]);
  return normalizeSettings(data[STORAGE_KEYS.SETTINGS]);
}

/** @param {Partial<typeof DEFAULT_SETTINGS>} patch */
export async function saveSettings(patch) {
  const current = await getSettings();
  const next = normalizeSettings({ ...current, ...patch });
  await storageSet({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

/**
 * Retrieve persisted notification history map.
 * Keys: "<assignmentId>::<deadlineVersion>::<minutesBefore>"
 * @returns {Promise<Record<string, any>>}
 */
export async function getNotificationHistory() {
  const data = await storageGet([STORAGE_KEYS.NOTIFICATION_HISTORY]);
  const val = data[STORAGE_KEYS.NOTIFICATION_HISTORY];
  return val && typeof val === 'object' && !Array.isArray(val) ? val : {};
}

/** @param {Record<string, any>} history */
export async function setNotificationHistory(history) {
  await storageSet({ [STORAGE_KEYS.NOTIFICATION_HISTORY]: history });
}

/**
 * Retrieve persisted notification click target map.
 * Keys: Chrome notificationId -> { assignmentId, url, isFallback, title, sentAt }
 * @returns {Promise<Record<string, any>>}
 */
export async function getNotificationTargets() {
  const data = await storageGet([STORAGE_KEYS.NOTIFICATION_TARGETS]);
  const val = data[STORAGE_KEYS.NOTIFICATION_TARGETS];
  return val && typeof val === 'object' && !Array.isArray(val) ? val : {};
}

/** @param {Record<string, any>} targets */
export async function setNotificationTargets(targets) {
  await storageSet({ [STORAGE_KEYS.NOTIFICATION_TARGETS]: targets });
}

/**
 * Clear stored calendar data and notification history (preserves user settings).
 */
export async function clearStoredCalendarData() {
  await chrome.storage.local.remove([
    STORAGE_KEYS.CALENDAR_URL,
    STORAGE_KEYS.ASSIGNMENTS,
    STORAGE_KEYS.NOTIFICATION_HISTORY,
    STORAGE_KEYS.NOTIFICATION_TARGETS,
  ]);
  await storageSet({ [STORAGE_KEYS.SYNC_META]: { ...DEFAULT_SYNC_META } });
}

/**
 * Safe state payload for the popup dashboard (never includes the raw calendar URL).
 */
export async function getSafeDashboardState() {
  const data = await storageGet([
    STORAGE_KEYS.CALENDAR_URL,
    STORAGE_KEYS.ASSIGNMENTS,
    STORAGE_KEYS.SYNC_META,
    STORAGE_KEYS.SETTINGS,
  ]);
  const hasCalendarUrl =
    typeof data[STORAGE_KEYS.CALENDAR_URL] === 'string' &&
    data[STORAGE_KEYS.CALENDAR_URL].trim().length > 0;
  const rawMeta = data[STORAGE_KEYS.SYNC_META] || {};
  return {
    hasCalendarUrl,
    assignments: Array.isArray(data[STORAGE_KEYS.ASSIGNMENTS]) ? data[STORAGE_KEYS.ASSIGNMENTS] : [],
    syncMeta: {
      ...DEFAULT_SYNC_META,
      ...rawMeta,
      lastDelta: { ...DEFAULT_SYNC_DELTA, ...(rawMeta.lastDelta || {}) },
    },
    settings: normalizeSettings(data[STORAGE_KEYS.SETTINGS]),
  };
}

/**
 * Safe state payload for the Settings page (URL is masked so tokens are not exposed).
 */
export async function getSafeSettingsState() {
  const data = await storageGet([
    STORAGE_KEYS.CALENDAR_URL,
    STORAGE_KEYS.SYNC_META,
    STORAGE_KEYS.SETTINGS,
  ]);
  const rawUrl =
    typeof data[STORAGE_KEYS.CALENDAR_URL] === 'string'
      ? data[STORAGE_KEYS.CALENDAR_URL].trim()
      : '';
  const rawMeta = data[STORAGE_KEYS.SYNC_META] || {};
  return {
    hasCalendarUrl: rawUrl.length > 0,
    maskedCalendarUrl: maskCalendarUrl(rawUrl),
    syncMeta: {
      ...DEFAULT_SYNC_META,
      ...rawMeta,
      lastDelta: { ...DEFAULT_SYNC_DELTA, ...(rawMeta.lastDelta || {}) },
    },
    settings: normalizeSettings(data[STORAGE_KEYS.SETTINGS]),
  };
}
