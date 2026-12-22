/**
 * 42-day password expiry policy engine for SSN Moodle LMS Auto Login.
 *
 * NOTE:
 * - Reaching 5 consecutive failed login attempts or an explicit LMS expiry
 *   response marks the password as expired and pauses Auto Login.
 * - Optional 42-day tracking remains available internally from the date
 *   the user saved/updated their password.
 */

import { isTrustedLmsUrl } from '../utils/link-extractor.js';

export const PASSWORD_CYCLE_DAYS = 42;
export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const WARNING_THRESHOLDS_DAYS = Object.freeze([7, 3, 1]);
export const LMS_LOGIN_URL = 'https://lms.ssn.edu.in/login/index.php';
export const LMS_CHANGE_PASSWORD_URL = 'https://lms.ssn.edu.in/login/change_password.php';
export const LMS_HOME_URL = 'https://lms.ssn.edu.in/';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Evaluate the current password status from LMS responses, failed-attempt count,
 * and the optional 42-day cycle starting from the last save/update date.
 */
export function evaluatePasswordPolicy(autoLoginState = {}, now = new Date()) {
  const failedAttempts = Number.isFinite(autoLoginState.failedLoginAttempts)
    ? autoLoginState.failedLoginAttempts
    : 0;
  const expiredByAttempts = failedAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
  const lmsConfirmedExpired =
    expiredByAttempts ||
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
    progressPercent = Math.max(
      0,
      Math.min(100, Math.round(((now.getTime() - lastMs) / (PASSWORD_CYCLE_DAYS * DAY_MS)) * 100))
    );
  }

  if (lmsConfirmedExpired) {
    return {
      status: 'password_update_required',
      label: 'Password update required',
      detail: expiredByAttempts
        ? `Login failed ${failedAttempts} times. Password is treated as expired — please update your email and password.`
        : 'SSN LMS reported that your password has expired or must be changed. Update your email and password to resume.',
      lastUpdatedAt,
      expectedExpiryAt,
      daysElapsed,
      daysRemaining,
      progressPercent: 100,
      isEstimate: false,
      expiredByAttempts,
    };
  }

  if (!hasValidDate) {
    return {
      status: 'up_to_date',
      label: autoLoginState.hasPassword ? 'Credentials saved' : 'Not configured',
      detail: autoLoginState.hasPassword
        ? 'Your credentials are saved locally in chrome.storage.local. Auto Login stops after 5 failed attempts.'
        : 'Enter your SSN college email and LMS password to enable Auto Login.',
      lastUpdatedAt: null,
      expectedExpiryAt: null,
      daysElapsed: null,
      daysRemaining: null,
      progressPercent: 0,
      isEstimate: true,
      expiredByAttempts: false,
    };
  }

  if (daysRemaining <= 0) {
    return {
      status: 'password_expiry_expected',
      label: 'Password expiry expected',
      detail: `Estimated 42-day cycle passed (${Math.abs(daysRemaining)}d ago). Actual expiry is determined by SSN LMS or 5 failed attempts.`,
      lastUpdatedAt,
      expectedExpiryAt,
      daysElapsed,
      daysRemaining: 0,
      progressPercent: 100,
      isEstimate: true,
      expiredByAttempts: false,
    };
  }

  if (daysRemaining <= 7) {
    return {
      status: 'password_change_approaching',
      label: 'Password change approaching',
      detail: `Estimated ${daysRemaining} day(s) remaining in the 42-day password cycle.`,
      lastUpdatedAt,
      expectedExpiryAt,
      daysElapsed,
      daysRemaining,
      progressPercent,
      isEstimate: true,
      expiredByAttempts: false,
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
    expiredByAttempts: false,
  };
}

export function makePasswordWarningKey(lastPasswordUpdatedAt, thresholdDays) {
  return `${lastPasswordUpdatedAt}::${thresholdDays}d`;
}

export function evaluatePasswordWarnings(autoLoginState = {}, now = new Date()) {
  const policy = evaluatePasswordPolicy(autoLoginState, now);

  if (
    !autoLoginState.enabled ||
    autoLoginState.manualPaused ||
    !policy.lastUpdatedAt ||
    policy.daysRemaining === null ||
    policy.status === 'password_update_required' ||
    policy.daysRemaining <= 0
  ) {
    return { dueWarning: null, suppressedKeys: [], policy };
  }

  const sent = autoLoginState.expiryWarningsSent || {};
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

function getIconUrl() {
  if (typeof chrome !== 'undefined' && typeof chrome.runtime?.getURL === 'function') {
    return chrome.runtime.getURL('assets/icons/icon128.png');
  }
  return 'assets/icons/icon128.png';
}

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
      message: `Your SSN LMS password is estimated to expire in ${warning.daysRemaining} ${dayWord}. Update it on the official LMS and in extension Settings.`,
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

export function buildPasswordExpiredNotification(reason, now = new Date(), failedAttempts = 0) {
  const targetUrl = isTrustedLmsUrl(LMS_CHANGE_PASSWORD_URL)
    ? LMS_CHANGE_PASSWORD_URL
    : LMS_HOME_URL;

  let message =
    'SSN LMS reported your password has expired. Auto Login is paused — update your email and password in the extension.';
  if (reason === 'password_change_required') {
    message =
      'SSN LMS requires a password change. Auto Login is paused — change it on SSN LMS, then update your saved credentials.';
  } else if (failedAttempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
    message = `Auto Login failed ${failedAttempts} times. Your password is likely expired — click Open LMS or update your email and password in the extension.`;
  }

  return {
    notificationId: `ssn-pwd-expired::${now.getTime()}`,
    options: {
      type: 'basic',
      iconUrl: getIconUrl(),
      title: 'Update Email & Password — SSN LMS',
      message,
      contextMessage: 'Auto Login paused after failure',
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
