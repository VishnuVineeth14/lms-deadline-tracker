/**
 * Auto Login state, page classification, 5-failed-attempt expiry detection,
 * and local credential storage service.
 *
 * STORAGE NOTE (honest disclosure):
 * - Credentials are stored locally inside `chrome.storage.local` on this device only.
 * - They are NEVER synced to Chrome cloud sync, sent to any server, or written to console logs.
 * - However, `chrome.storage.local` is local file storage on disk (not OS-keychain encrypted).
 *   Avoid saving passwords on shared/public computers, and use Pause / Clear when needed.
 */

import {
  MAX_FAILED_LOGIN_ATTEMPTS,
  evaluatePasswordPolicy,
  evaluatePasswordWarnings,
  buildPasswordWarningNotification,
} from './password-policy-service.js';
import { sendAssignmentNotification } from './notification-service.js';
import { ALLOWED_LMS_HOSTS } from '../utils/link-extractor.js';

export const AUTO_LOGIN_STORAGE_KEY = 'autoLoginState';
export const AUTO_LOGIN_CREDS_KEY = 'autoLoginCredentials';

export const DEFAULT_AUTO_LOGIN_STATE = Object.freeze({
  enabled: false,
  manualPaused: false,
  consentGiven: false,
  consentAcceptedAt: null,
  collegeEmail: '',
  lastPasswordUpdatedAt: null,
  loginStatus: 'disabled',
  lastStatusMessage: 'Auto Login is disabled.',
  lastAttemptAt: null,
  lastAuthenticatedAt: null,
  failedLoginAttempts: 0,
  autoSubmitPaused: false,
  pauseReason: null,
  showUpdatePopup: false,
  expiryWarningsSent: {},
});

export const PAUSING_STATUSES = Object.freeze(new Set([
  'expired_password',
  'password_change_required',
  'account_locked',
  'captcha_required',
  'mfa_required',
  'sso_detected',
]));

export const LOGIN_STATUS_LABELS = Object.freeze({
  disabled: 'Disabled',
  paused: 'Paused by user',
  ready: 'Ready for Auto Login',
  authenticated: 'Authenticated',
  attempting: 'Attempting login…',
  incorrect_password: 'Login failed',
  expired_password: 'Password expired (update needed)',
  password_change_required: 'Password change required',
  account_locked: 'Account locked (paused)',
  captcha_required: 'CAPTCHA / security check (manual)',
  mfa_required: 'MFA verification required (manual)',
  sso_detected: 'SSO login detected (manual)',
  network_error: 'Network failure',
  server_unavailable: 'LMS server unavailable',
});

export function validateCollegeEmail(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!email) {
    return { valid: false, error: 'Please enter your SSN college email address.' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, error: 'Please enter a valid email address (e.g., name@ssn.edu.in).' };
  }
  return { valid: true, email };
}

export function maskEmail(email) {
  if (!email || !email.includes('@')) return '';
  const [local, domain] = email.split('@');
  if (local.length <= 2) return `${local[0] || ''}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

export function normalizeAutoLoginState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled = Boolean(src.enabled && src.consentGiven);
  const manualPaused = Boolean(src.manualPaused);
  const failedLoginAttempts = Math.max(0, Number.parseInt(String(src.failedLoginAttempts ?? 0), 10) || 0);
  const loginStatus = typeof src.loginStatus === 'string' && LOGIN_STATUS_LABELS[src.loginStatus]
    ? src.loginStatus
    : !enabled
      ? 'disabled'
      : manualPaused
        ? 'paused'
        : 'ready';

  return {
    enabled,
    manualPaused,
    consentGiven: Boolean(src.consentGiven),
    consentAcceptedAt: typeof src.consentAcceptedAt === 'string' ? src.consentAcceptedAt : null,
    collegeEmail: typeof src.collegeEmail === 'string' ? src.collegeEmail.trim() : '',
    lastPasswordUpdatedAt:
      typeof src.lastPasswordUpdatedAt === 'string' ? src.lastPasswordUpdatedAt : null,
    loginStatus,
    lastStatusMessage:
      typeof src.lastStatusMessage === 'string' && src.lastStatusMessage
        ? src.lastStatusMessage
        : LOGIN_STATUS_LABELS[loginStatus] || 'Ready.',
    lastAttemptAt: typeof src.lastAttemptAt === 'string' ? src.lastAttemptAt : null,
    lastAuthenticatedAt:
      typeof src.lastAuthenticatedAt === 'string' ? src.lastAuthenticatedAt : null,
    failedLoginAttempts,
    autoSubmitPaused: Boolean(src.autoSubmitPaused),
    pauseReason: typeof src.pauseReason === 'string' ? src.pauseReason : null,
    showUpdatePopup: Boolean(src.showUpdatePopup),
    expiryWarningsSent:
      src.expiryWarningsSent && typeof src.expiryWarningsSent === 'object' && !Array.isArray(src.expiryWarningsSent)
        ? { ...src.expiryWarningsSent }
        : {},
  };
}

/**
 * Decide whether the extension may attempt Auto Login right now.
 * Blocks when disabled, manually paused, missing consent/email/password,
 * paused by security/expiry, or after 5 failed attempts.
 */
export function canAttemptAutoLogin(state, hasPassword = true) {
  if (!state.consentGiven) {
    return { allowed: false, reason: 'Explicit user consent is required before Auto Login can run.' };
  }
  if (!state.enabled) {
    return { allowed: false, reason: 'Auto Login is currently disabled.' };
  }
  if (state.manualPaused) {
    return { allowed: false, reason: 'Auto Login is paused. Click Resume Auto Login to enable it again.' };
  }
  if (!state.collegeEmail) {
    return { allowed: false, reason: 'No college email is configured.' };
  }
  if (!hasPassword) {
    return { allowed: false, reason: 'No LMS password is saved yet. Enter your password to enable Auto Login.' };
  }
  if (state.failedLoginAttempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
    return {
      allowed: false,
      reason: `Auto Login stopped after ${state.failedLoginAttempts} failed attempts. Password is treated as expired — please update your email and password.`,
    };
  }
  if (state.autoSubmitPaused) {
    return {
      allowed: false,
      reason: state.lastStatusMessage || 'Auto Login is paused until you resolve the login issue.',
    };
  }
  if (PAUSING_STATUSES.has(state.loginStatus)) {
    return {
      allowed: false,
      reason: state.lastStatusMessage || LOGIN_STATUS_LABELS[state.loginStatus] || 'Paused.',
    };
  }
  return { allowed: true, reason: 'OK' };
}

/**
 * Increment failed login attempt counter.
 * Once it reaches MAX_FAILED_LOGIN_ATTEMPTS (5), treat the password as expired,
 * pause Auto Login, and flag `showUpdatePopup = true`.
 */
export function recordFailedLoginAttempt(state) {
  const attempts = (state.failedLoginAttempts || 0) + 1;
  const expired = attempts >= MAX_FAILED_LOGIN_ATTEMPTS;

  if (expired) {
    return {
      failedLoginAttempts: attempts,
      loginStatus: 'expired_password',
      autoSubmitPaused: true,
      pauseReason: 'expired_password',
      showUpdatePopup: true,
      lastStatusMessage: `Login failed ${attempts} times. Password is assumed expired — please update your email and password.`,
      reachedMaxAttempts: true,
    };
  }

  const remaining = MAX_FAILED_LOGIN_ATTEMPTS - attempts;
  return {
    failedLoginAttempts: attempts,
    loginStatus: 'incorrect_password',
    autoSubmitPaused: false,
    pauseReason: null,
    showUpdatePopup: false,
    lastStatusMessage: `Login attempt ${attempts}/${MAX_FAILED_LOGIN_ATTEMPTS} failed. ${remaining} attempt(s) left before password is marked expired.`,
    reachedMaxAttempts: false,
  };
}

/**
 * Classify a zero-credential DOM/URL snapshot from the SSN LMS content script.
 */
export function classifyAuthPage(snapshot = {}) {
  const urlStr = String(snapshot.url || '');
  let parsedUrl = null;
  try {
    parsedUrl = new URL(urlStr);
  } catch {
    parsedUrl = null;
  }

  const host = (parsedUrl?.hostname || '').toLowerCase();
  const path = (parsedUrl?.pathname || '').toLowerCase();
  const title = String(snapshot.title || '').toLowerCase();
  const errText = String(snapshot.errorText || '').toLowerCase();
  const body = String(snapshot.bodyTextSample || '').toLowerCase();
  const combinedError = `${errText} ${title} ${body}`;

  if (snapshot.isOffline) {
    return {
      kind: 'network_error',
      message: 'Network connection appears offline. Auto Login will retry once you are back online.',
      shouldPause: false,
      shouldNotifyExpired: false,
      isAuthFailure: false,
    };
  }

  if (parsedUrl && host && !ALLOWED_LMS_HOSTS.some((h) => host === h.toLowerCase())) {
    return {
      kind: 'sso_detected',
      message: 'Redirected to an external SSO provider. Please complete sign-in manually.',
      shouldPause: true,
      shouldNotifyExpired: false,
      isAuthFailure: false,
    };
  }

  if (
    snapshot.hasCaptcha ||
    path.includes('/cdn-cgi/challenge') ||
    /attention required!?\s*\|\s*cloudflare|verify you are human|are you a robot|just a moment\.\.\./i.test(combinedError)
  ) {
    return {
      kind: 'captcha_required',
      message: 'Security challenge (CAPTCHA / Cloudflare) detected. Please complete verification manually.',
      shouldPause: true,
      shouldNotifyExpired: false,
      isAuthFailure: false,
    };
  }

  if (
    /502 bad gateway|503 service|504 gateway|service unavailable|site is undergoing maintenance|database connection failed/i.test(combinedError) ||
    snapshot.httpLikeError
  ) {
    return {
      kind: 'server_unavailable',
      message: 'SSN LMS server appears temporarily unavailable. Please try again later.',
      shouldPause: false,
      shouldNotifyExpired: false,
      isAuthFailure: false,
    };
  }

  if (
    snapshot.hasChangePasswordForm ||
    path.includes('/login/change_password') ||
    /you must change your password|change your password to continue|password change required|force password change/i.test(combinedError)
  ) {
    return {
      kind: 'password_change_required',
      message: 'SSN LMS requires a password change. Update your email and password after changing it on the LMS.',
      shouldPause: true,
      shouldNotifyExpired: true,
      isAuthFailure: false,
    };
  }

  if (
    /account (has been |is )?(temporarily )?locked|too many (failed )?login attempts|account suspended|maximum login attempts/i.test(combinedError)
  ) {
    return {
      kind: 'account_locked',
      message: 'Your LMS account appears locked or suspended. Auto Login is paused — wait or contact SSN IT.',
      shouldPause: true,
      shouldNotifyExpired: false,
      isAuthFailure: false,
    };
  }

  if (
    /password (has |is )?expired|password.*out of date|expired password|42[- ]?day.*password/i.test(combinedError)
  ) {
    return {
      kind: 'expired_password',
      message: 'SSN LMS reported your password has expired. Update your email and password to resume Auto Login.',
      shouldPause: true,
      shouldNotifyExpired: true,
      isAuthFailure: false,
    };
  }

  if (
    snapshot.hasMfaField ||
    /two[- ]factor|multi[- ]factor|verification code|enter (the )?otp|authenticator app|2fa code/i.test(combinedError)
  ) {
    return {
      kind: 'mfa_required',
      message: 'Multi-factor authentication (MFA / OTP) is required. Please complete it manually.',
      shouldPause: true,
      shouldNotifyExpired: false,
      isAuthFailure: false,
    };
  }

  if (
    /invalid login|incorrect password|wrong (username|password|credentials)|login failed|authentication failed|please try again/i.test(errText) ||
    (snapshot.hasPasswordField && /invalid login|incorrect password|wrong username or password/i.test(body))
  ) {
    return {
      kind: 'incorrect_password',
      message: 'Incorrect email or password rejected by SSN LMS.',
      shouldPause: false, // Handled by 5-attempt counter!
      shouldNotifyExpired: false,
      isAuthFailure: true,
    };
  }

  if (snapshot.hasLoggedInIndicator && !snapshot.hasPasswordField) {
    return {
      kind: 'already_authenticated',
      message: 'Session is already authenticated on SSN LMS.',
      shouldPause: false,
      shouldNotifyExpired: false,
      isAuthFailure: false,
    };
  }

  if (!snapshot.hasPasswordField && snapshot.hasSsoOption) {
    return {
      kind: 'sso_detected',
      message: 'SSN LMS is showing an SSO sign-in option. Please complete SSO login manually.',
      shouldPause: true,
      shouldNotifyExpired: false,
      isAuthFailure: false,
    };
  }

  if (snapshot.hasPasswordField && snapshot.hasUsernameField) {
    return {
      kind: 'login_page',
      message: 'SSN LMS login page detected.',
      shouldPause: false,
      shouldNotifyExpired: false,
      isAuthFailure: false,
    };
  }

  return {
    kind: 'unknown',
    message: 'Unrecognized LMS page state; no automatic action taken.',
    shouldPause: false,
    shouldNotifyExpired: false,
    isAuthFailure: false,
  };
}

/** Retrieve metadata (never includes password string!). */
export async function getAutoLoginState() {
  const data = await chrome.storage.local.get([AUTO_LOGIN_STORAGE_KEY]);
  return normalizeAutoLoginState(data[AUTO_LOGIN_STORAGE_KEY]);
}

/** Persist metadata (always strips any accidental password key!). */
export async function setAutoLoginState(patch) {
  const current = await getAutoLoginState();
  const merged = { ...current, ...(patch || {}) };
  delete merged.password;
  delete merged.currentPassword;
  delete merged.newPassword;
  const normalized = normalizeAutoLoginState(merged);
  await chrome.storage.local.set({ [AUTO_LOGIN_STORAGE_KEY]: normalized });
  return normalized;
}

/**
 * Save college email + LMS password strictly in `chrome.storage.local`.
 * Never synced to Chrome cloud or sent anywhere outside https://lms.ssn.edu.in/.
 */
export async function saveLocalCredentials(email, password) {
  await chrome.storage.local.set({
    [AUTO_LOGIN_CREDS_KEY]: {
      email: String(email || '').trim(),
      password: String(password || ''),
      savedAt: new Date().toISOString(),
    },
  });
}

/** Retrieve locally stored credentials (use ONLY inside background login fulfillment). */
export async function getLocalCredentials() {
  const data = await chrome.storage.local.get([AUTO_LOGIN_CREDS_KEY]);
  const creds = data[AUTO_LOGIN_CREDS_KEY];
  if (!creds || typeof creds !== 'object') return { email: '', password: '' };
  return {
    email: typeof creds.email === 'string' ? creds.email : '',
    password: typeof creds.password === 'string' ? creds.password : '',
  };
}

/** Remove locally stored password and metadata. */
export async function clearAutoLoginState() {
  const cleared = normalizeAutoLoginState({ ...DEFAULT_AUTO_LOGIN_STATE });
  await chrome.storage.local.remove([AUTO_LOGIN_CREDS_KEY]);
  await chrome.storage.local.set({ [AUTO_LOGIN_STORAGE_KEY]: cleared });
  return cleared;
}

/**
 * Build safe UI payload for Popup & Settings.
 * NEVER sends the stored plaintext password to UI pages — only `hasPassword: boolean`!
 */
export function buildAutoLoginView(state, hasPassword = false, now = new Date()) {
  const normalized = normalizeAutoLoginState(state);
  const policy = evaluatePasswordPolicy({ ...normalized, hasPassword }, now);
  return {
    ...normalized,
    hasPassword: Boolean(hasPassword),
    maxFailedAttempts: MAX_FAILED_LOGIN_ATTEMPTS,
    statusLabel: normalized.manualPaused && normalized.enabled
      ? 'Paused by user'
      : LOGIN_STATUS_LABELS[normalized.loginStatus] || normalized.loginStatus,
    passwordPolicy: policy,
    credentialStorageMode: 'chrome_storage_local',
  };
}

export async function checkAndSendPasswordExpiryWarnings(deps = {}) {
  const now = deps.now ? deps.now() : new Date();
  const loadState = deps.getAutoLoginState || getAutoLoginState;
  const saveState = deps.setAutoLoginState || setAutoLoginState;
  const sendNotif = deps.sendNotification || sendAssignmentNotification;

  const state = await loadState();
  const { dueWarning, suppressedKeys } = evaluatePasswordWarnings(state, now);

  if (!dueWarning && suppressedKeys.length === 0) {
    return { sent: false, suppressedCount: 0 };
  }

  const nextSent = { ...(state.expiryWarningsSent || {}) };
  for (const key of suppressedKeys) {
    nextSent[key] = now.toISOString();
  }

  let sent = false;
  if (dueWarning) {
    const payload = buildPasswordWarningNotification(dueWarning, now);
    await sendNotif(payload);
    nextSent[dueWarning.key] = now.toISOString();
    sent = true;
  }

  await saveState({ expiryWarningsSent: nextSent });
  return {
    sent,
    thresholdDays: dueWarning?.thresholdDays || null,
    suppressedCount: suppressedKeys.length,
  };
}
