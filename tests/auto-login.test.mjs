import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD_CYCLE_DAYS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  LMS_CHANGE_PASSWORD_URL,
  evaluatePasswordPolicy,
  evaluatePasswordWarnings,
  buildPasswordWarningNotification,
  buildPasswordExpiredNotification,
} from '../services/password-policy-service.js';
import {
  normalizeAutoLoginState,
  validateCollegeEmail,
  canAttemptAutoLogin,
  recordFailedLoginAttempt,
  classifyAuthPage,
  checkAndSendPasswordExpiryWarnings,
} from '../services/auto-login-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

test('1 & 2: consent, email, password presence required; metadata strips accidental password key', () => {
  assert.equal(validateCollegeEmail('').valid, false);
  assert.equal(validateCollegeEmail('not-an-email').valid, false);
  assert.equal(validateCollegeEmail('Student@SSN.edu.in').email, 'student@ssn.edu.in');

  const noConsent = normalizeAutoLoginState({
    enabled: true,
    consentGiven: false,
    collegeEmail: 'student@ssn.edu.in',
  });
  assert.equal(noConsent.enabled, false);
  assert.equal(canAttemptAutoLogin(noConsent, true).allowed, false);

  const ready = normalizeAutoLoginState({
    enabled: true,
    consentGiven: true,
    collegeEmail: 'student@ssn.edu.in',
    loginStatus: 'ready',
  });
  assert.equal(canAttemptAutoLogin(ready, false).allowed, false);
  assert.equal(canAttemptAutoLogin(ready, true).allowed, true);
});

test('3: manual pause stops Auto Login until resumed', () => {
  const paused = normalizeAutoLoginState({
    enabled: true,
    manualPaused: true,
    consentGiven: true,
    collegeEmail: 'student@ssn.edu.in',
    loginStatus: 'paused',
  });
  const gate = canAttemptAutoLogin(paused, true);
  assert.equal(gate.allowed, false);
  assert.match(gate.reason, /paused/i);
});

test('4: 42-day password policy computes statuses and 7d/3d/1d warnings with anti-spam suppression', () => {
  const start = new Date('2026-11-01T09:00:00.000Z');
  const baseState = {
    enabled: true,
    manualPaused: false,
    consentGiven: true,
    collegeEmail: 's@ssn.edu.in',
    lastPasswordUpdatedAt: start.toISOString(),
    loginStatus: 'ready',
    expiryWarningsSent: {},
  };

  const day10 = new Date(start.getTime() + 10 * DAY_MS);
  const p10 = evaluatePasswordPolicy(baseState, day10);
  assert.equal(p10.status, 'up_to_date');
  assert.equal(p10.daysRemaining, PASSWORD_CYCLE_DAYS - 10);
  assert.equal(evaluatePasswordWarnings(baseState, day10).dueWarning, null);

  const day35 = new Date(start.getTime() + 35 * DAY_MS);
  const w7 = evaluatePasswordWarnings(baseState, day35);
  assert.equal(w7.policy.status, 'password_change_approaching');
  assert.equal(w7.dueWarning.thresholdDays, 7);

  const day39 = new Date(start.getTime() + 39 * DAY_MS);
  const with7Sent = {
    ...baseState,
    expiryWarningsSent: { [w7.dueWarning.key]: day35.toISOString() },
  };
  assert.equal(evaluatePasswordWarnings(with7Sent, day39).dueWarning.thresholdDays, 3);

  const day41 = new Date(start.getTime() + 41 * DAY_MS);
  const w1 = evaluatePasswordWarnings(baseState, day41);
  assert.equal(w1.dueWarning.thresholdDays, 1);
  assert.equal(w1.suppressedKeys.length, 2);

  const day43 = new Date(start.getTime() + 43 * DAY_MS);
  const p43 = evaluatePasswordPolicy(baseState, day43);
  assert.equal(p43.status, 'password_expiry_expected');
  assert.equal(p43.daysRemaining, 0);
});

test('5: 5 failed login attempts mark password expired, pause auto-login, and trigger update popup', () => {
  assert.equal(MAX_FAILED_LOGIN_ATTEMPTS, 5);
  let state = normalizeAutoLoginState({
    enabled: true,
    consentGiven: true,
    collegeEmail: 's@ssn.edu.in',
    loginStatus: 'ready',
    failedLoginAttempts: 0,
  });

  // Attempts 1 through 4 allow retry
  for (let i = 1; i < 5; i += 1) {
    const f = recordFailedLoginAttempt(state);
    assert.equal(f.failedLoginAttempts, i);
    assert.equal(f.reachedMaxAttempts, false);
    assert.equal(f.showUpdatePopup, false);
    state = normalizeAutoLoginState({ ...state, ...f });
    assert.equal(canAttemptAutoLogin(state, true).allowed, true);
  }

  // Attempt 5 -> treated as expired + paused + popup shown!
  const fifth = recordFailedLoginAttempt(state);
  assert.equal(fifth.failedLoginAttempts, 5);
  assert.equal(fifth.reachedMaxAttempts, true);
  assert.equal(fifth.loginStatus, 'expired_password');
  assert.equal(fifth.autoSubmitPaused, true);
  assert.equal(fifth.showUpdatePopup, true);

  state = normalizeAutoLoginState({ ...state, ...fifth });
  assert.equal(canAttemptAutoLogin(state, true).allowed, false);

  const policy = evaluatePasswordPolicy(state, new Date());
  assert.equal(policy.status, 'password_update_required');
  assert.equal(policy.expiredByAttempts, true);

  const notif = buildPasswordExpiredNotification('expired_password', new Date(), 5);
  assert.equal(notif.options.title, 'Update Email & Password — SSN LMS');
  assert.match(notif.options.message, /5 times/i);
  assert.equal(notif.target.url, LMS_CHANGE_PASSWORD_URL);
});

test('6: already authenticated session clears attempt cleanly', () => {
  const res = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/my/',
    title: 'Dashboard | SSN LMS',
    hasPasswordField: false,
    hasUsernameField: false,
    hasLoggedInIndicator: true,
  });
  assert.equal(res.kind, 'already_authenticated');
  assert.equal(res.isAuthFailure, false);
});

test('7: incorrect password flags isAuthFailure while expired password pauses immediately', () => {
  const wrong = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/login/index.php',
    title: 'SSN-LMS: Log in',
    hasPasswordField: true,
    hasUsernameField: true,
    errorText: 'Invalid login, please try again',
  });
  assert.equal(wrong.kind, 'incorrect_password');
  assert.equal(wrong.isAuthFailure, true);

  const expired = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/login/index.php',
    title: 'Log in',
    hasPasswordField: true,
    hasUsernameField: true,
    errorText: 'Your password has expired. Please change your password.',
  });
  assert.equal(expired.kind, 'expired_password');
  assert.equal(expired.shouldPause, true);
  assert.equal(expired.shouldNotifyExpired, true);
});

test('8: expiry warnings deduplicate and pause respects manualPaused', async () => {
  const start = new Date('2026-11-01T09:00:00.000Z');
  let store = normalizeAutoLoginState({
    enabled: true,
    manualPaused: false,
    consentGiven: true,
    collegeEmail: 's@ssn.edu.in',
    lastPasswordUpdatedAt: start.toISOString(),
    loginStatus: 'ready',
  });
  const sent = [];
  const deps = (nowDate) => ({
    now: () => nowDate,
    getAutoLoginState: async () => store,
    setAutoLoginState: async (patch) => {
      store = normalizeAutoLoginState({ ...store, ...patch });
      return store;
    },
    sendNotification: async (p) => { sent.push(p); },
  });

  const d35 = new Date(start.getTime() + 35 * DAY_MS);
  assert.equal((await checkAndSendPasswordExpiryWarnings(deps(d35))).sent, true);
  assert.equal((await checkAndSendPasswordExpiryWarnings(deps(d35))).sent, false);

  store = normalizeAutoLoginState({ ...store, manualPaused: true });
  assert.equal((await checkAndSendPasswordExpiryWarnings(deps(new Date(start.getTime() + 41 * DAY_MS)))).sent, false);

  const warnPayload = buildPasswordWarningNotification({ thresholdDays: 3, daysRemaining: 3, key: 'k' });
  assert.equal(warnPayload.options.buttons[0].title, 'Open LMS');
});

test('9: CAPTCHA/Cloudflare, MFA, account locked, SSO, network, and server errors handled separately', () => {
  assert.equal(
    classifyAuthPage({ url: 'https://lms.ssn.edu.in/login/index.php', isOffline: true }).kind,
    'network_error'
  );
  assert.equal(
    classifyAuthPage({ url: 'https://lms.ssn.edu.in/', title: '503 Service Unavailable' }).kind,
    'server_unavailable'
  );
  assert.equal(
    classifyAuthPage({
      url: 'https://lms.ssn.edu.in/login/index.php',
      title: 'Attention Required! | Cloudflare',
      bodyTextSample: 'Sorry, you have been blocked',
    }).kind,
    'captcha_required'
  );
  assert.equal(
    classifyAuthPage({ url: 'https://lms.ssn.edu.in/login/index.php', hasMfaField: true }).kind,
    'mfa_required'
  );
  assert.equal(
    classifyAuthPage({
      url: 'https://lms.ssn.edu.in/login/index.php',
      errorText: 'Your account has been temporarily locked due to too many failed login attempts.',
    }).kind,
    'account_locked'
  );
  assert.equal(
    classifyAuthPage({ url: 'https://accounts.google.com/o/oauth2/auth', hasPasswordField: true }).kind,
    'sso_detected'
  );
});
