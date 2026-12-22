/**
 * 42-day password expiry policy engine for SSN Moodle LMS Auto Login.
 *
 * IMPORTANT: The 42-day calculation is strictly a reminder estimate.
 * The actual LMS response always determines whether a password has expired.
 */

import { isTrustedLmsUrl } from '../utils/link-extractor.js';

export const PASSWORD_CYCLE_DAYS = 42;
export const WARNING_THRESHOLDS_DAYS = Object.freeze([7, 3, 1]);
export const LMS_LOGIN_URL = 'https://lms.ssn.edu.in/login/index.php';
export const LMS_CHANGE_PASSWORD_URL = 'https://lms.ssn.edu.in/login/change_password.php';
export const LMS_HOME_URL = 'https://lms.ssn.edu.in/';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Evaluate the current password status from both the 42-day estimate
 * and any actual LMS response stored in `autoLoginState`.
 *
 * @param {{
 *   lastPasswordUpdatedAt?: string | null,
 *   loginStatus?: string,
 *   expiryWarningsSent?: Record<string, string>
 * }} autoLoginState
 * @param {Date} [now]
 * @returns {{
 *   status: 'up_to_date' | 'password_change_approaching' | 'password_expiry_expected' | 'password_update_required',
 *   label: string,
 *   detail: string,
 *   lastUpdatedAt: string | null,
 *   expectedExpiryAt: string | null,
 *   daysElapsed: number | null,
 *   daysRemaining: number | null,
 *   progressPercent: number,
 *   isEstimate: boolean
 * }}
 */
export function evaluatePasswordPolicy(autoLoginState = {}, now = new Date()) {
  const lmsConfirmedExpired =
    autoLoginState.loginStatus === 'expired_password' ||
    autoLoginState.loginStatus === 'password_change_required';

  const lastUpdatedAt = autoLoginState.lastPasswordUpdatedAt || null;
  const lastMs = lastUpdatedAt ? new Date(lastUpdatedAt).getTime() : Number.NaN;
  const hasValidDate = Number.isFinite(lastMs);

  let expectedExpiryAt = null;
  let daysElapsed = null;
  let daysRemaining = null;
  let progressPercent = 0;

  if (hasValidDate) {
    const expiryMs = lastMs + PASSWORD_CYCLE_DAYS * DAY_MS;
    expectedExpiryAt = new Date(expiryMs).toISOString();
    daysElapsed = Math.max(0, Math.floor((now.getTime() - lastMs) / DAY_MS));
    daysRemaining = Math.ceil((expiryMs - now.getTime()) / DAY_MS);
    progressPercent = Math.max(0, Math.min(100, Math.round(((now.getTime() - lastMs) / (PASSWORD_CYCLE_DAYS * DAY_MS)) * 100)));
  }

  // Actual LMS response always takes priority over the 42-day estimate.
  if (lmsConfirmedExpired) {
    return {
      status: 'password_update_required',
      label: 'Password update required',
      detail: 'SSN LMS reported that your password has expired or must be changed. Auto Login is paused until you update it.',
      lastUpdatedAt,
      expectedExpiryAt,
      daysElapsed,
      daysRemaining,
      progressPercent: 100,
      isEstimate: false,
    };
  }

  if (!hasValidDate) {
    return {
      status: 'password_update_required',
      label: 'Password update required',
      detail: 'Record when you last changed your SSN LMS password to start the 42-day reminder estimate.',
      lastUpdatedAt: null,
      expectedExpiryAt: null,
      daysElapsed: null,
      daysRemaining: null,
      progressPercent: 0,
      isEstimate: true,
    };
  }

  if (daysRemaining <= 0) {
    return {
      status: 'password_expiry_expected',
      label: 'Password expiry expected',
      detail: `Estimated 42-day window passed (${Math.abs(daysRemaining)}d ago). Actual expiry is determined by SSN LMS.`,
      lastUpdatedAt,
      expectedExpiryAt,
      daysElapsed,
      daysRemaining: 0,
      progressPercent: 100,
      isEstimate: true,
    };
  }

  if (daysRemaining <= 7) {
    return {
      status: 'password_change_approaching',
      label: 'Password change approaching',
      detail: `Estimated ${daysRemaining} day(s) remaining in the 42-day password cycle. Plan to update soon.`,
      lastUpdatedAt,
      expectedExpiryAt,
      daysElapsed,
      daysRemaining,
      progressPercent,
      isEstimate: true,
    };
  }

  return {
    status: 'up_to_date',
    label: 'Password up to date',
    detail: `Estimated ${daysRemaining} day(s) remaining before your next 42-day password change.`,
    lastUpdatedAt,
    expectedExpiryAt,
    daysElapsed,
    daysRemaining,
    progressPercent,
    isEstimate: true,
  };
}

/**
 * Make a deduplication key for a password-expiry warning threshold.
 * Automatically resets when `lastPasswordUpdatedAt` changes.
 *
 * @param {string} lastPasswordUpdatedAt
 * @param {number} thresholdDays
 */
export function makePasswordWarningKey(lastPasswordUpdatedAt, thresholdDays) {
  return `${lastPasswordUpdatedAt}::${thresholdDays}d`;
}

/**
 * Determine whether a 7-day, 3-day, or 1-day warning notification should be sent now.
 * Anti-spam: if multiple thresholds were crossed while offline, only emits the most urgent
 * threshold and returns older crossed keys to suppress.
 *
 * @param {Record<string, any>} autoLoginState
 * @param {Date} [now]
 * @returns {{
 *   dueWarning: { thresholdDays: number, daysRemaining: number, key: string, expectedExpiryAt: string } | null,
 *   suppressedKeys: string[],
 *   policy: ReturnType<typeof evaluatePasswordPolicy>
 * }}
 */
export function evaluatePasswordWarnings(autoLoginState = {}, now = new Date()) {
  const policy = evaluatePasswordPolicy(autoLoginState, now);

  if (
    !autoLoginState.enabled ||
    !policy.lastUpdatedAt ||
    policy.daysRemaining === null ||
    policy.status === 'password_update_required' ||
    policy.daysRemaining <= 0
  ) {
    return { dueWarning: null, suppressedKeys: [], policy };
  }

  const sent = autoLoginState.expiryWarningsSent || {};
  // Thresholds ordered from earliest (7d) to most urgent (1d).
  const crossedUnseen = [];
  for (const thresholdDays of WARNING_THRESHOLDS_DAYS) {
    const key = makePasswordWarningKey(policy.lastUpdatedAt, thresholdDays);
    if (sent[key]) continue;
    if (policy.daysRemaining <= thresholdDays) {
      crossedUnseen.push({ thresholdDays, key });
    }
  }

  if (crossedUnseen.length === 0) {
    return { dueWarning: null, suppressedKeys: [], policy };
  }

  const mostUrgent = crossedUnseen[crossedUnseen.length - 1];
  const suppressedKeys = crossedUnseen.slice(0, -1).map((c) => c.key);

  return {
    dueWarning: {
      thresholdDays: mostUrgent.thresholdDays,
      daysRemaining: policy.daysRemaining,
      key: mostUrgent.key,
      expectedExpiryAt: policy.expectedExpiryAt,
    },
    suppressedKeys,
    policy,
  };
}

/**
 * Resolve notification icon URL safely in both Chrome MV3 and Node tests.
 */
function getIconUrl() {
  if (typeof chrome !== 'undefined' && typeof chrome.runtime?.getURL === 'function') {
    return chrome.runtime.getURL('assets/icons/icon128.png');
  }
  return 'assets/icons/icon128.png';
}

/**
 * Build a Chrome notification payload for an approaching 42-day password change.
 * @param {{ thresholdDays: number, daysRemaining: number, key: string }} warning
 * @param {Date} [now]
 */
export function buildPasswordWarningNotification(warning, now = new Date()) {
  const dayWord = warning.daysRemaining === 1 ? 'day' : 'days';
  const urgency = warning.thresholdDays <= 1 ? 'Final warning' : 'Password reminder';
  const targetUrl = isTrustedLmsUrl(LMS_CHANGE_PASSWORD_URL)
    ? LMS_CHANGE_PASSWORD_URL
    : LMS_HOME_URL;

  return {
    notificationId: `ssn-pwd-warn::${warning.thresholdDays}d::${now.getTime()}`,
    options: {
      type: 'basic',
      iconUrl: getIconUrl(),
      title: 'SSN LMS Password Change Reminder',
      message: `Your SSN LMS password is estimated to expire in ${warning.daysRemaining} ${dayWord}. Update it on the official LMS before it locks Auto Login.`,
      contextMessage: `${urgency} • 42-day cycle estimate`,
      priority: warning.thresholdDays <= 1 ? 2 : 1,
      buttons: [{ title: 'Open LMS' }],
    },
    target: {
      assignmentId: null,
      title: 'SSN LMS Password Change',
      url: targetUrl,
      isFallback: false,
      kind: 'password_warning',
      sentAt: now.toISOString(),
    },
  };
}

/**
 * Build a Chrome notification payload when SSN LMS confirms the password expired.
 * @param {'expired_password' | 'password_change_required'} reason
 * @param {Date} [now]
 */
export function buildPasswordExpiredNotification(reason, now = new Date()) {
  const targetUrl = isTrustedLmsUrl(LMS_CHANGE_PASSWORD_URL)
    ? LMS_CHANGE_PASSWORD_URL
    : LMS_HOME_URL;

  const message =
    reason === 'password_change_required'
      ? 'SSN LMS requires you to change your password. Auto Login is paused — click Open LMS to update it manually, then confirm in Settings.'
      : 'SSN LMS reported your password has expired. Auto Login is paused — change your password on SSN LMS, then update it in Settings.';

  return {
    notificationId: `ssn-pwd-expired::${now.getTime()}`,
    options: {
      type: 'basic',
      iconUrl: getIconUrl(),
      title: 'Update Password — SSN LMS',
      message,
      contextMessage: 'Auto Login paused for your security',
      priority: 2,
      requireInteraction: true,
      buttons: [{ title: 'Open LMS' }],
    },
    target: {
      assignmentId: null,
      title: 'Update SSN LMS Password',
      url: targetUrl,
      isFallback: false,
      kind: 'password_expired',
      sentAt: now.toISOString(),
    },
  };
}
