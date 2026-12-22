/**
 * Secure Auto Login state, page classification, and credential-policy service.
 *
 * SECURITY MODEL:
 * - Plaintext passwords are NEVER stored in chrome.storage.local or anywhere in the extension.
 * - Chrome's native Password Manager holds the encrypted password using OS-level protection
 *   (macOS Keychain / Windows Credential Manager / Linux keyring).
 * - Only non-secret metadata (college email, explicit consent, 42-day change date,
 *   and login state/pause flags) is persisted locally.
 */

import { evaluatePasswordPolicy, evaluatePasswordWarnings, buildPasswordWarningNotification } from './password-policy-service.js';
import { sendAssignmentNotification } from './notification-service.js';
import { ALLOWED_LMS_HOSTS } from '../utils/link-extractor.js';

export const AUTO_LOGIN_STORAGE_KEY = 'autoLoginState';

export const DEFAULT_AUTO_LOGIN_STATE = Object.freeze({
  enabled: false,
  consentGiven: false,
  consentAcceptedAt: null,
  collegeEmail: '',
  lastPasswordUpdatedAt: null,
  loginStatus: 'disabled',
  lastStatusMessage: 'Auto Login is disabled.',
  lastAttemptAt: null,
  lastAuthenticatedAt: null,
  autoSubmitPaused: false,
  pauseReason: null,
  expiryWarningsSent: {},
});

/**
 * Statuses that MUST pause automatic login submissions until user action
 * or a verified manual sign-in clears them.
 */
export const PAUSING_STATUSES = Object.freeze(new Set([
  'incorrect_password',
  'expired_password',
  'password_change_required',
  'account_locked',
  'captcha_required',
  'mfa_required',
  'sso_detected',
]));

/**
 * Human-readable metadata for each Auto Login status.
 */
export const LOGIN_STATUS_LABELS = Object.freeze({
  disabled: 'Disabled',
  ready: 'Ready for Auto Login',
  authenticated: 'Authenticated',
  attempting: 'Attempting login…',
  incorrect_password: 'Incorrect password (paused)',
  expired_password: 'Password expired (paused)',
  password_change_required: 'Password change required (paused)',
  account_locked: 'Account locked (paused)',
  captcha_required: 'CAPTCHA / security check (manual)',
  mfa_required: 'MFA verification required (manual)',
  sso_detected: 'SSO login detected (manual)',
  network_error: 'Network failure',
  server_unavailable: 'LMS server unavailable',
});

/**
 * Validate a college email address lightly before saving.
 * @param {string} rawEmail
 */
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

/**
 * Mask an email for privacy-friendly displays where full address isn't needed.
 * @param {string} email
 */
export function maskEmail(email) {
  if (!email || !email.includes('@')) return '';
  const [local, domain] = email.split('@');
  if (local.length <= 2) return `${local[0] || ''}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
}

/**
 * Normalize persisted Auto Login metadata. Strips any accidental `password` property
 * so a plaintext password can NEVER be saved in Chrome Storage.
 * @param {Record<string, any> | null | undefined} raw
 */
export function normalizeAutoLoginState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const enabled = Boolean(src.enabled && src.consentGiven);
  const loginStatus = typeof src.loginStatus === 'string' && LOGIN_STATUS_LABELS[src.loginStatus]
    ? src.loginStatus
    : enabled
      ? 'ready'
      : 'disabled';

  return {
    enabled,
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
    autoSubmitPaused: Boolean(src.autoSubmitPaused),
    pauseReason: typeof src.pauseReason === 'string' ? src.pauseReason : null,
    expiryWarningsSent:
      src.expiryWarningsSent && typeof src.expiryWarningsSent === 'object' && !Array.isArray(src.expiryWarningsSent)
        ? { ...src.expiryWarningsSent }
        : {},
  };
}

/**
 * Decide whether the content script is allowed to attempt an automatic login submit.
 * Strictly blocks repeated attempts on expired, incorrect, locked, or challenged states.
 *
 * @param {ReturnType<typeof normalizeAutoLoginState>} state
 * @returns {{ allowed: boolean, reason: string }}
 */
export function canAttemptAutoLogin(state) {
  if (!state.consentGiven) {
    return { allowed: false, reason: 'Explicit user consent is required before Auto Login can run.' };
  }
  if (!state.enabled) {
    return { allowed: false, reason: 'Auto Login is currently disabled.' };
  }
  if (!state.collegeEmail) {
    return { allowed: false, reason: 'No college email is configured in Settings.' };
  }
  if (state.autoSubmitPaused) {
    return {
      allowed: false,
      reason: state.lastStatusMessage || 'Auto Login is paused until you resolve the previous login issue.',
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
 * Classify a zero-credential DOM/URL snapshot sent from the SSN LMS content script.
 * Handles Moodle themes flexibly without assuming one fixed form ID.
 * Distinguishes expired passwords from incorrect passwords wherever exposed.
 *
 * @param {{
 *   url?: string,
 *   title?: string,
 *   bodyTextSample?: string,
 *   hasPasswordField?: boolean,
 *   hasUsernameField?: boolean,
 *   hasLoggedInIndicator?: boolean,
 *   hasCaptcha?: boolean,
 *   hasMfaField?: boolean,
 *   hasSsoOption?: boolean,
 *   hasChangePasswordForm?: boolean,
 *   errorText?: string,
 *   isOffline?: boolean,
 *   httpLikeError?: string
 * }} snapshot
 * @returns {{ kind: string, message: string, shouldPause: boolean, shouldNotifyExpired: boolean }}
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

  // 1. Offline / network error
  if (snapshot.isOffline) {
    return {
      kind: 'network_error',
      message: 'Network connection appears offline. Auto Login will retry once you are back online.',
      shouldPause: false,
      shouldNotifyExpired: false,
    };
  }

  // 2. External SSO host (Google, Microsoft, SAML, etc.) — never auto-fill third-party SSO pages
  if (parsedUrl && host && !ALLOWED_LMS_HOSTS.some((h) => host === h.toLowerCase())) {
    return {
      kind: 'sso_detected',
      message: 'Redirected to an external SSO provider. Please complete sign-in manually.',
      shouldPause: true,
      shouldNotifyExpired: false,
    };
  }

  // 3. CAPTCHA / Cloudflare challenge — never attempt to bypass anti-bot protections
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
    };
  }

  // 4. LMS server unavailable / maintenance
  if (
    /502 bad gateway|503 service|504 gateway|service unavailable|site is undergoing maintenance|database connection failed/i.test(combinedError) ||
    snapshot.httpLikeError
  ) {
    return {
      kind: 'server_unavailable',
      message: 'SSN LMS server appears temporarily unavailable. Please try again later.',
      shouldPause: false,
      shouldNotifyExpired: false,
    };
  }

  // 5. Mandatory password-change-required page
  if (
    snapshot.hasChangePasswordForm ||
    path.includes('/login/change_password') ||
    /you must change your password|change your password to continue|password change required|force password change/i.test(combinedError)
  ) {
    return {
      kind: 'password_change_required',
      message: 'SSN LMS requires a password change. Auto Login is paused until you update it manually.',
      shouldPause: true,
      shouldNotifyExpired: true,
    };
  }

  // 6. Account locked / suspended
  if (
    /account (has been |is )?(temporarily )?locked|too many (failed )?login attempts|account suspended|maximum login attempts/i.test(combinedError)
  ) {
    return {
      kind: 'account_locked',
      message: 'Your LMS account appears locked or suspended. Auto Login is paused — contact SSN IT or wait before retrying.',
      shouldPause: true,
      shouldNotifyExpired: false,
    };
  }

  // 7. Expired password response (distinct from incorrect password!)
  if (
    /password (has |is )?expired|password.*out of date|expired password|42[- ]?day.*password/i.test(combinedError)
  ) {
    return {
      kind: 'expired_password',
      message: 'SSN LMS reported that your password has expired. Auto Login is paused until you change and update it.',
      shouldPause: true,
      shouldNotifyExpired: true,
    };
  }

  // 8. MFA / Two-Factor / OTP challenge
  if (
    snapshot.hasMfaField ||
    /two[- ]factor|multi[- ]factor|verification code|enter (the )?otp|authenticator app|2fa code/i.test(combinedError)
  ) {
    return {
      kind: 'mfa_required',
      message: 'Multi-factor authentication (MFA / OTP) is required. Please complete it manually.',
      shouldPause: true,
      shouldNotifyExpired: false,
    };
  }

  // 9. Incorrect password / invalid login error (checked before generic login_page!)
  if (
    /invalid login|incorrect password|wrong (username|password|credentials)|login failed|authentication failed|please try again/i.test(errText) ||
    (snapshot.hasPasswordField && /invalid login|incorrect password|wrong username or password/i.test(body))
  ) {
    return {
      kind: 'incorrect_password',
      message: 'Incorrect email or password rejected by SSN LMS. Auto Login is paused to prevent account lockout.',
      shouldPause: true,
      shouldNotifyExpired: false,
    };
  }

  // 10. Already authenticated session (Moodle logged-in UI markers, no password form)
  if (snapshot.hasLoggedInIndicator && !snapshot.hasPasswordField) {
    return {
      kind: 'already_authenticated',
      message: 'Session is already authenticated on SSN LMS.',
      shouldPause: false,
      shouldNotifyExpired: false,
    };
  }

  // 11. SSO-only login page (no standard password input, only SSO button)
  if (!snapshot.hasPasswordField && snapshot.hasSsoOption) {
    return {
      kind: 'sso_detected',
      message: 'SSN LMS is showing an SSO sign-in option. Please complete SSO login manually.',
      shouldPause: true,
      shouldNotifyExpired: false,
    };
  }

  // 12. Standard login page with password input
  if (snapshot.hasPasswordField && snapshot.hasUsernameField) {
    return {
      kind: 'login_page',
      message: 'SSN LMS login page detected.',
      shouldPause: false,
      shouldNotifyExpired: false,
    };
  }

  return {
    kind: 'unknown',
    message: 'Unrecognized LMS page state; no automatic action taken.',
    shouldPause: false,
    shouldNotifyExpired: false,
  };
}

/**
 * Retrieve persisted Auto Login metadata from chrome.storage.local.
 */
export async function getAutoLoginState() {
  const data = await chrome.storage.local.get([AUTO_LOGIN_STORAGE_KEY]);
  return normalizeAutoLoginState(data[AUTO_LOGIN_STORAGE_KEY]);
}

/**
 * Persist sanitized Auto Login metadata (strips any accidental password key!).
 */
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
 * Clear all Auto Login metadata (college email, consent, status, policy dates).
 */
export async function clearAutoLoginState() {
  const cleared = normalizeAutoLoginState({ ...DEFAULT_AUTO_LOGIN_STATE });
  await chrome.storage.local.set({ [AUTO_LOGIN_STORAGE_KEY]: cleared });
  return cleared;
}

/**
 * Build the safe UI payload for the Settings page (includes 42-day policy calculation).
 */
export function buildAutoLoginView(state, now = new Date()) {
  const normalized = normalizeAutoLoginState(state);
  const policy = evaluatePasswordPolicy(normalized, now);
  return {
    ...normalized,
    statusLabel: LOGIN_STATUS_LABELS[normalized.loginStatus] || normalized.loginStatus,
    passwordPolicy: policy,
    credentialStorageMode: 'chrome_password_manager',
  };
}

/**
 * Check 42-day password expiry estimate and emit 7d / 3d / 1d warning notifications.
 * Deduplicated via persisted `expiryWarningsSent` map.
 */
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
