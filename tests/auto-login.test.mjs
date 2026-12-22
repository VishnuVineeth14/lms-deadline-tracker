import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD_CYCLE_DAYS,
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
  classifyAuthPage,
  checkAndSendPasswordExpiryWarnings,
} from '../services/auto-login-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

test('1 & 2: consent required, email validated, plaintext password stripped, valid state allows auto-login', () => {
  assert.equal(validateCollegeEmail('').valid, false);
  assert.equal(validateCollegeEmail('not-an-email').valid, false);
  assert.equal(validateCollegeEmail('Student@SSN.edu.in').email, 'student@ssn.edu.in');

  // Cannot enable without explicit consent
  const noConsent = normalizeAutoLoginState({
    enabled: true,
    consentGiven: false,
    collegeEmail: 'student@ssn.edu.in',
    password: 'NEVER_STORE_PLAINTEXT',
  });
  assert.equal(noConsent.enabled, false);
  assert.equal('password' in noConsent, false);
  assert.equal(canAttemptAutoLogin(noConsent).allowed, false);

  // With consent and email -> allowed
  const ready = normalizeAutoLoginState({
    enabled: true,
    consentGiven: true,
    collegeEmail: 'student@ssn.edu.in',
    loginStatus: 'ready',
  });
  assert.equal(ready.enabled, true);
  assert.equal(canAttemptAutoLogin(ready).allowed, true);
});

test('3: already authenticated session clears login attempt without submitting', () => {
  const res = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/my/',
    title: 'Dashboard | SSN LMS',
    hasPasswordField: false,
    hasUsernameField: false,
    hasLoggedInIndicator: true,
  });
  assert.equal(res.kind, 'already_authenticated');
  assert.equal(res.shouldPause, false);
});

test('4: 42-day password policy computes statuses and 7d/3d/1d warnings with anti-spam suppression', () => {
  const start = new Date('2026-11-01T09:00:00.000Z');
  const baseState = {
    enabled: true,
    consentGiven: true,
    collegeEmail: 's@ssn.edu.in',
    lastPasswordUpdatedAt: start.toISOString(),
    loginStatus: 'ready',
    expiryWarningsSent: {},
  };

  // Day 10 -> 32 days remaining -> up to date
  const day10 = new Date(start.getTime() + 10 * DAY_MS);
  const p10 = evaluatePasswordPolicy(baseState, day10);
  assert.equal(p10.status, 'up_to_date');
  assert.equal(p10.daysRemaining, PASSWORD_CYCLE_DAYS - 10);
  assert.equal(evaluatePasswordWarnings(baseState, day10).dueWarning, null);

  // Day 35 -> 7 days remaining -> approaching + 7d warning
  const day35 = new Date(start.getTime() + 35 * DAY_MS);
  const w7 = evaluatePasswordWarnings(baseState, day35);
  assert.equal(w7.policy.status, 'password_change_approaching');
  assert.equal(w7.dueWarning.thresholdDays, 7);

  // Day 39 -> 3 days remaining (after 7d sent) -> 3d warning
  const day39 = new Date(start.getTime() + 39 * DAY_MS);
  const with7Sent = {
    ...baseState,
    expiryWarningsSent: { [w7.dueWarning.key]: day35.toISOString() },
  };
  const w3 = evaluatePasswordWarnings(with7Sent, day39);
  assert.equal(w3.dueWarning.thresholdDays, 3);

  // Day 41 -> 1 day remaining (offline across 7d & 3d) -> only 1d fires, 7d & 3d suppressed
  const day41 = new Date(start.getTime() + 41 * DAY_MS);
  const w1 = evaluatePasswordWarnings(baseState, day41);
  assert.equal(w1.dueWarning.thresholdDays, 1);
  assert.equal(w1.suppressedKeys.length, 2);

  // Day 43 -> estimated expiry passed (still marked estimate!)
  const day43 = new Date(start.getTime() + 43 * DAY_MS);
  const p43 = evaluatePasswordPolicy(baseState, day43);
  assert.equal(p43.status, 'password_expiry_expected');
  assert.equal(p43.isEstimate, true);
  assert.equal(p43.daysRemaining, 0);
});

test('5: expired password and password-change-required pause auto-login & notify with Open LMS link', () => {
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

  const changeReq = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/login/change_password.php',
    title: 'Change password',
    hasChangePasswordForm: true,
  });
  assert.equal(changeReq.kind, 'password_change_required');
  assert.equal(changeReq.shouldPause, true);
  assert.equal(changeReq.shouldNotifyExpired, true);

  // LMS response overrides 42-day estimate!
  const policy = evaluatePasswordPolicy(
    {
      lastPasswordUpdatedAt: new Date().toISOString(), // Day 0!
      loginStatus: 'expired_password',
    },
    new Date()
  );
  assert.equal(policy.status, 'password_update_required');
  assert.equal(policy.isEstimate, false);

  const notif = buildPasswordExpiredNotification('expired_password', new Date('2026-12-22T12:00:00Z'));
  assert.equal(notif.options.title, 'Update Password — SSN LMS');
  assert.equal(notif.options.buttons[0].title, 'Open LMS');
  assert.equal(notif.target.url, LMS_CHANGE_PASSWORD_URL);
});

test('6, 7 & 8: checkAndSendPasswordExpiryWarnings deduplicates and resets after password update', async () => {
  const start = new Date('2026-11-01T09:00:00.000Z');
  let store = normalizeAutoLoginState({
    enabled: true,
    consentGiven: true,
    collegeEmail: 's@ssn.edu.in',
    lastPasswordUpdatedAt: start.toISOString(),
    loginStatus: 'ready',
    expiryWarningsSent: {},
  });
  const sent = [];

  const deps = (nowDate) => ({
    now: () => nowDate,
    getAutoLoginState: async () => store,
    setAutoLoginState: async (patch) => {
      store = normalizeAutoLoginState({ ...store, ...patch });
      return store;
    },
    sendNotification: async (payload) => { sent.push(payload); },
  });

  // 7 days left -> sends once
  const d35 = new Date(start.getTime() + 35 * DAY_MS);
  const r1 = await checkAndSendPasswordExpiryWarnings(deps(d35));
  assert.equal(r1.sent, true);
  assert.equal(r1.thresholdDays, 7);
  assert.equal(sent.length, 1);

  // Same day retry -> duplicate blocked
  const r2 = await checkAndSendPasswordExpiryWarnings(deps(d35));
  assert.equal(r2.sent, false);
  assert.equal(sent.length, 1);

  // Simulate user confirming password update on day 42 -> resets warnings & resumes
  store = normalizeAutoLoginState({
    ...store,
    lastPasswordUpdatedAt: new Date(start.getTime() + 42 * DAY_MS).toISOString(),
    autoSubmitPaused: false,
    expiryWarningsSent: {},
    loginStatus: 'ready',
  });
  assert.equal(canAttemptAutoLogin(store).allowed, true);
  const rAfter = await checkAndSendPasswordExpiryWarnings(deps(new Date(start.getTime() + 43 * DAY_MS)));
  assert.equal(rAfter.sent, false); // back to 41 days remaining
});

test('9: incorrect password is distinguished from expired password and pauses auto-login', () => {
  const wrong = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/login/index.php',
    title: 'SSN-LMS: Log in',
    hasPasswordField: true,
    hasUsernameField: true,
    errorText: 'Invalid login, please try again',
  });
  assert.equal(wrong.kind, 'incorrect_password');
  assert.equal(wrong.shouldPause, true);
  assert.equal(wrong.shouldNotifyExpired, false);

  const pausedState = normalizeAutoLoginState({
    enabled: true,
    consentGiven: true,
    collegeEmail: 's@ssn.edu.in',
    loginStatus: 'incorrect_password',
    autoSubmitPaused: true,
  });
  assert.equal(canAttemptAutoLogin(pausedState).allowed, false);
});

test('10: network failure and server unavailable are handled cleanly without permanently locking', () => {
  const offline = classifyAuthPage({ url: 'https://lms.ssn.edu.in/login/index.php', isOffline: true });
  assert.equal(offline.kind, 'network_error');
  assert.equal(offline.shouldPause, false);

  const serverDown = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/',
    title: '503 Service Unavailable',
    bodyTextSample: 'Site is undergoing maintenance.',
  });
  assert.equal(serverDown.kind, 'server_unavailable');
  assert.equal(serverDown.shouldPause, false);
});

test('11: CAPTCHA/Cloudflare, MFA, account locked, and SSO pause auto-login immediately', () => {
  const cf = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/login/index.php',
    title: 'Attention Required! | Cloudflare',
    bodyTextSample: 'Sorry, you have been blocked',
  });
  assert.equal(cf.kind, 'captcha_required');
  assert.equal(cf.shouldPause, true);

  const mfa = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/login/index.php',
    hasMfaField: true,
    bodyTextSample: 'Enter the verification code from your authenticator app.',
  });
  assert.equal(mfa.kind, 'mfa_required');
  assert.equal(mfa.shouldPause, true);

  const locked = classifyAuthPage({
    url: 'https://lms.ssn.edu.in/login/index.php',
    errorText: 'Your account has been temporarily locked due to too many failed login attempts.',
  });
  assert.equal(locked.kind, 'account_locked');
  assert.equal(locked.shouldPause, true);

  const sso = classifyAuthPage({
    url: 'https://accounts.google.com/o/oauth2/auth',
    hasPasswordField: true,
    hasUsernameField: true,
  });
  assert.equal(sso.kind, 'sso_detected');
  assert.equal(sso.shouldPause, true);

  const warnPayload = buildPasswordWarningNotification({ thresholdDays: 3, daysRemaining: 3, key: 'k' });
  assert.equal(warnPayload.options.buttons[0].title, 'Open LMS');
});
