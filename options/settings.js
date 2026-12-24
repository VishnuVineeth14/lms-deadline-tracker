import { formatSyncTimestamp } from '../utils/date-utils.js';

const els = {
  headerLivePill: document.getElementById('headerLivePill'),
  headerLiveText: document.getElementById('headerLiveText'),
  configuredBox: document.getElementById('configuredBox'),
  maskedUrlPreview: document.getElementById('maskedUrlPreview'),
  setupGuideDetails: document.getElementById('setupGuideDetails'),
  navButtons: Array.from(document.querySelectorAll('.nav-item')),
  tabPanels: Array.from(document.querySelectorAll('.tab-panel')),
  urlForm: document.getElementById('urlForm'),
  calendarUrlInput: document.getElementById('calendarUrlInput'),
  toggleVisibilityBtn: document.getElementById('toggleVisibilityBtn'),
  saveSyncBtn: document.getElementById('saveSyncBtn'),
  saveOnlyBtn: document.getElementById('saveOnlyBtn'),
  syncNowBtn: document.getElementById('syncNowBtn'),
  clearBtn: document.getElementById('clearBtn'),
  feedbackBanner: document.getElementById('feedbackBanner'),
  prefsForm: document.getElementById('prefsForm'),
  autoSyncToggle: document.getElementById('autoSyncToggle'),
  syncIntervalSelect: document.getElementById('syncIntervalSelect'),
  notificationsToggle: document.getElementById('notificationsToggle'),
  reminderRulesList: document.getElementById('reminderRulesList'),
  addRuleBtn: document.getElementById('addRuleBtn'),
  savePrefsBtn: document.getElementById('savePrefsBtn'),
  checkRemindersBtn: document.getElementById('checkRemindersBtn'),
  testNotifBtn: document.getElementById('testNotifBtn'),
  prefsFeedback: document.getElementById('prefsFeedback'),
  statusBadge: document.getElementById('statusBadge'),
  diagLastSuccess: document.getElementById('diagLastSuccess'),
  diagNextAutoSync: document.getElementById('diagNextAutoSync'),
  diagNextReminder: document.getElementById('diagNextReminder'),
  diagLastAttempt: document.getElementById('diagLastAttempt'),
  diagTotalEvents: document.getElementById('diagTotalEvents'),
  diagAssignments: document.getElementById('diagAssignments'),
  diagSkipped: document.getElementById('diagSkipped'),
  diagDelta: document.getElementById('diagDelta'),
  errorDetail: document.getElementById('errorDetail'),
  // Auto Login elements
  pwdPolicyBadge: document.getElementById('pwdPolicyBadge'),
  alUpdateAlertBox: document.getElementById('alUpdateAlertBox'),
  alUpdateAlertText: document.getElementById('alUpdateAlertText'),
  autoLoginForm: document.getElementById('autoLoginForm'),
  autoLoginToggle: document.getElementById('autoLoginToggle'),
  autoLoginConsent: document.getElementById('autoLoginConsent'),
  collegeEmailInput: document.getElementById('collegeEmailInput'),
  lmsPasswordInput: document.getElementById('lmsPasswordInput'),
  savedPwdBadge: document.getElementById('savedPwdBadge'),
  toggleAlPwdBtn: document.getElementById('toggleAlPwdBtn'),
  alLastUpdated: document.getElementById('alLastUpdated'),
  alExpectedExpiry: document.getElementById('alExpectedExpiry'),
  alFailedAttempts: document.getElementById('alFailedAttempts'),
  alLoginStatus: document.getElementById('alLoginStatus'),
  alProgressFill: document.getElementById('alProgressFill'),
  alPolicyDetail: document.getElementById('alPolicyDetail'),
  alStatusNote: document.getElementById('alStatusNote'),
  saveAutoLoginBtn: document.getElementById('saveAutoLoginBtn'),
  pauseAutoLoginBtn: document.getElementById('pauseAutoLoginBtn'),
  testLoginBtn: document.getElementById('testLoginBtn'),
  resetLockBtn: document.getElementById('resetLockBtn'),
  clearCredsBtn: document.getElementById('clearCredsBtn'),
  autoLoginFeedback: document.getElementById('autoLoginFeedback'),
};

let currentSettingsState = null;
let isBusy = false;

function sendMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false, error: 'No response from background worker.' });
    });
  });
}

function setBanner(el, message, tone = 'info') {
  if (!message) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = message;
  el.className = `feedback ${tone}`;
}

function setBusy(busy) {
  isBusy = busy;
  els.saveSyncBtn.disabled = busy;
  els.saveOnlyBtn.disabled = busy;
  els.syncNowBtn.disabled = busy || !currentSettingsState?.hasCalendarUrl;
  els.clearBtn.disabled = busy;
  els.savePrefsBtn.disabled = busy;
  els.checkRemindersBtn.disabled = busy;
  els.testNotifBtn.disabled = busy;
}

function renderReminderRules(rules) {
  els.reminderRulesList.textContent = '';
  const list = Array.isArray(rules) && rules.length > 0
    ? rules
    : [
        { id: 'rem-6h', minutesBefore: 360, enabled: true },
        { id: 'rem-3h', minutesBefore: 180, enabled: true },
        { id: 'rem-1h', minutesBefore: 60, enabled: true },
      ];

  list.forEach((rule, index) => {
    const row = document.createElement('div');
    row.className = 'rule-item';
    row.dataset.ruleId = rule.id || `rem-${index}`;

    const labelWrap = document.createElement('div');
    labelWrap.className = 'rule-label-wrap';

    const switchLabel = document.createElement('label');
    switchLabel.className = 'switch';
    switchLabel.setAttribute('aria-label', `Toggle reminder ${index + 1}`);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'rule-enabled';
    checkbox.checked = rule.enabled !== false;

    const slider = document.createElement('span');
    slider.className = 'slider';
    switchLabel.append(checkbox, slider);

    const text = document.createElement('span');
    text.className = 'rule-name';
    text.textContent = `Reminder #${index + 1}`;
    labelWrap.append(switchLabel, text);

    const controls = document.createElement('div');
    controls.className = 'rule-controls';

    const valueInput = document.createElement('input');
    valueInput.type = 'number';
    valueInput.min = '1';
    valueInput.max = '10080';
    valueInput.className = 'rule-input rule-value';

    const unitSelect = document.createElement('select');
    unitSelect.className = 'rule-input rule-unit';
    unitSelect.append(new Option('hours', 'hours'), new Option('min', 'minutes'));

    if (rule.minutesBefore % 60 === 0) {
      valueInput.value = String(rule.minutesBefore / 60);
      unitSelect.value = 'hours';
    } else {
      valueInput.value = String(rule.minutesBefore);
      unitSelect.value = 'minutes';
    }

    const suffix = document.createElement('span');
    suffix.textContent = 'before due';

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn-remove-rule';
    removeBtn.title = 'Remove reminder';
    removeBtn.setAttribute('aria-label', 'Remove reminder');
    removeBtn.textContent = '×';
    removeBtn.disabled = list.length <= 1;
    removeBtn.addEventListener('click', () => {
      const updated = collectReminderRules().filter((_, i) => i !== index);
      if (updated.length > 0) renderReminderRules(updated);
    });

    controls.append(valueInput, unitSelect, suffix, removeBtn);
    row.append(labelWrap, controls);
    els.reminderRulesList.append(row);
  });
}

function collectReminderRules() {
  const rows = Array.from(els.reminderRulesList.querySelectorAll('.rule-item'));
  return rows.map((row, index) => {
    const enabled = row.querySelector('.rule-enabled').checked;
    const rawVal = Number.parseInt(row.querySelector('.rule-value').value, 10);
    const unit = row.querySelector('.rule-unit').value;
    const minutesBefore = unit === 'hours' ? rawVal * 60 : rawVal;
    return {
      id: row.dataset.ruleId || `rem-${index}`,
      enabled,
      minutesBefore: Number.isFinite(minutesBefore) ? minutesBefore : Number.NaN,
    };
  });
}

function renderDeltaChips(delta) {
  const d = delta || { added: 0, updated: 0, deleted: 0 };
  els.diagDelta.textContent = '';

  const mk = (cls, text) => {
    const s = document.createElement('span');
    s.className = `delta-chip ${cls}`;
    s.textContent = text;
    return s;
  };
  els.diagDelta.append(
    mk('add', `+${d.added || 0} new`),
    mk('upd', `~${d.updated || 0} upd`),
    mk('del', `-${d.deleted || 0} del`)
  );
}

function renderState(settingsState, { syncInputs = true } = {}) {
  currentSettingsState = settingsState;
  const hasUrl = Boolean(settingsState?.hasCalendarUrl);
  const meta = settingsState?.syncMeta || {};
  const prefs = settingsState?.settings || {};

  els.configuredBox.classList.toggle('hidden', !hasUrl);
  els.clearBtn.classList.toggle('hidden', !hasUrl);
  els.syncNowBtn.disabled = isBusy || !hasUrl;
  els.maskedUrlPreview.textContent = settingsState?.maskedCalendarUrl || '';
  if (els.setupGuideDetails && syncInputs) {
    els.setupGuideDetails.open = !hasUrl;
  }

  if (syncInputs) {
    els.autoSyncToggle.checked = prefs.autoSyncEnabled !== false;
    els.syncIntervalSelect.value = String(prefs.syncIntervalMinutes || 15);
    if (els.syncIntervalSelect.value !== String(prefs.syncIntervalMinutes || 15)) {
      els.syncIntervalSelect.value = '15';
    }
    els.notificationsToggle.checked = prefs.notificationsEnabled !== false;
    renderReminderRules(prefs.reminderRules);
  }

  const status = !hasUrl ? 'idle' : meta.status || 'idle';
  const labels = {
    idle: hasUrl ? 'Ready to sync' : 'Not configured',
    syncing: 'Syncing…',
    success: meta.calendarEmpty ? 'Synced (Empty)' : 'Synced',
    error: 'Sync failed',
  };
  els.statusBadge.textContent = labels[status] || 'Idle';
  els.statusBadge.className = `status-pill ${status}`;

  // Header live status pill
  els.headerLivePill.className = `header-pill ${status}`;
  if (!hasUrl) {
    els.headerLiveText.textContent = 'Not connected';
  } else if (status === 'syncing') {
    els.headerLiveText.textContent = 'Syncing now…';
  } else if (status === 'error') {
    els.headerLiveText.textContent = 'Sync error';
  } else if (prefs.autoSyncEnabled !== false && meta.nextAutoSyncAt) {
    els.headerLiveText.textContent = `Auto-sync ON • Next ${formatSyncTimestamp(meta.nextAutoSyncAt)}`;
  } else if (prefs.autoSyncEnabled !== false) {
    els.headerLiveText.textContent = `Auto-sync ON (${prefs.syncIntervalMinutes || 15}m)`;
  } else {
    els.headerLiveText.textContent = 'Manual sync mode';
  }

  els.diagLastSuccess.textContent = formatSyncTimestamp(meta.lastSuccessAt);
  els.diagNextAutoSync.textContent =
    hasUrl && prefs.autoSyncEnabled !== false && meta.nextAutoSyncAt
      ? formatSyncTimestamp(meta.nextAutoSyncAt)
      : hasUrl && prefs.autoSyncEnabled === false
        ? 'Disabled'
        : 'Not scheduled';
  els.diagNextReminder.textContent = meta.nextReminderAt
    ? formatSyncTimestamp(meta.nextReminderAt)
    : 'None scheduled';
  els.diagLastAttempt.textContent = meta.lastSyncAt ? formatSyncTimestamp(meta.lastSyncAt) : 'Never';
  els.diagTotalEvents.textContent = String(meta.totalEventsParsed || 0);
  els.diagAssignments.textContent = String(meta.assignmentsDetected || 0);
  els.diagSkipped.textContent = String(meta.nonAssignmentsSkipped || 0);
  renderDeltaChips(meta.lastDelta);

  if (meta.status === 'error' && meta.lastError) {
    els.errorDetail.textContent = meta.lastError;
    els.errorDetail.classList.remove('hidden');
  } else {
    els.errorDetail.classList.add('hidden');
    els.errorDetail.textContent = '';
  }
}

async function loadState({ syncInputs = true } = {}) {
  const res = await sendMessage({ type: 'GET_SETTINGS_STATE' });
  if (res.ok) {
    renderState(res, { syncInputs });
  } else {
    setBanner(els.feedbackBanner, res.error || 'Could not load saved settings.', 'error');
  }
}

async function handleSaveUrl(syncNow) {
  if (isBusy) return;
  const rawUrl = els.calendarUrlInput.value.trim();

  if (!rawUrl) {
    setBanner(els.feedbackBanner, 'Paste your exported SSN LMS calendar URL first.', 'warning');
    return;
  }

  setBusy(true);
  setBanner(els.feedbackBanner, syncNow ? 'Saving URL and syncing calendar…' : 'Saving URL…', 'info');

  const res = await sendMessage({
    type: 'SAVE_CALENDAR_URL',
    url: rawUrl,
    syncNow,
  });

  setBusy(false);

  if (res.settingsState) {
    renderState(res.settingsState, { syncInputs: false });
  }

  if (res.ok) {
    els.calendarUrlInput.value = '';
    els.calendarUrlInput.type = 'password';
    els.toggleVisibilityBtn.textContent = 'Show';

    if (syncNow) {
      const meta = res.syncMeta || res.settingsState?.syncMeta || {};
      if (meta.calendarEmpty) {
        setBanner(els.feedbackBanner, 'Calendar URL saved and synced, but 0 events were found.', 'warning');
      } else {
        setBanner(
          els.feedbackBanner,
          `Synced successfully: ${meta.assignmentsDetected || 0} assignment(s) found from ${meta.totalEventsParsed || 0} event(s).`,
          'success'
        );
      }
    } else {
      setBanner(els.feedbackBanner, 'Calendar URL saved securely in local Chrome storage.', 'success');
    }
  } else {
    setBanner(els.feedbackBanner, res.error || 'Could not save or sync the calendar URL.', 'error');
  }
}

async function handleManualSync() {
  if (isBusy || !currentSettingsState?.hasCalendarUrl) return;
  setBusy(true);
  setBanner(els.feedbackBanner, 'Syncing calendar from SSN LMS…', 'info');

  const res = await sendMessage({ type: 'SYNC_NOW' });
  const fresh = await sendMessage({ type: 'GET_SETTINGS_STATE' });
  setBusy(false);

  if (fresh.ok) renderState(fresh, { syncInputs: false });

  if (res.ok) {
    const meta = res.syncMeta || {};
    const d = meta.lastDelta || { added: 0, updated: 0, deleted: 0 };
    if (meta.calendarEmpty) {
      setBanner(els.feedbackBanner, 'Sync complete: the calendar feed currently has 0 events.', 'warning');
    } else {
      setBanner(
        els.feedbackBanner,
        `Sync complete: ${meta.assignmentsDetected || 0} assignment(s) (+${d.added || 0} new, ~${d.updated || 0} updated, -${d.deleted || 0} removed).`,
        'success'
      );
    }
  } else {
    setBanner(els.feedbackBanner, res.error || 'Synchronization failed.', 'error');
  }
}

async function handleSavePreferences(e) {
  e.preventDefault();
  if (isBusy) return;

  const collectedRules = collectReminderRules();
  const invalidRule = collectedRules.find(
    (r) => !Number.isFinite(r.minutesBefore) || r.minutesBefore < 1 || r.minutesBefore > 10080
  );
  if (invalidRule) {
    setBanner(
      els.prefsFeedback,
      'Each reminder must be between 1 minute and 7 days (168 hours) before the deadline.',
      'warning'
    );
    return;
  }

  const seenMinutes = new Set();
  for (const r of collectedRules) {
    if (seenMinutes.has(r.minutesBefore)) {
      setBanner(
        els.prefsFeedback,
        'Duplicate reminder times found. Please choose unique intervals before saving.',
        'warning'
      );
      return;
    }
    seenMinutes.add(r.minutesBefore);
  }

  const settings = {
    autoSyncEnabled: els.autoSyncToggle.checked,
    syncIntervalMinutes: Number.parseInt(els.syncIntervalSelect.value, 10) || 15,
    notificationsEnabled: els.notificationsToggle.checked,
    reminderRules: collectedRules,
  };

  setBusy(true);
  const res = await sendMessage({ type: 'SAVE_PREFERENCES', settings });
  setBusy(false);

  if (res.ok && res.settingsState) {
    renderState(res.settingsState, { syncInputs: true });
    setBanner(els.prefsFeedback, 'Preferences saved and Chrome alarms rescheduled.', 'success');
  } else {
    setBanner(els.prefsFeedback, res.error || 'Could not save preferences.', 'error');
  }
}

async function handleCheckRemindersNow() {
  if (isBusy) return;
  setBusy(true);
  const res = await sendMessage({ type: 'CHECK_REMINDERS_NOW' });
  setBusy(false);

  if (res.settingsState) {
    renderState(res.settingsState, { syncInputs: false });
  }
  if (res.ok) {
    const r = res.reminderResult || {};
    setBanner(
      els.prefsFeedback,
      `Reminder check finished: ${r.sentCount || 0} notification(s) sent, ${r.suppressedCount || 0} older missed reminder(s) skipped.`,
      'info'
    );
  } else {
    setBanner(els.prefsFeedback, res.error || 'Reminder check failed.', 'error');
  }
}

async function handleSendTestNotification() {
  if (isBusy) return;
  setBusy(true);
  const res = await sendMessage({ type: 'SEND_TEST_NOTIFICATION' });
  setBusy(false);

  if (res.ok) {
    setBanner(
      els.prefsFeedback,
      `Test notification sent! No fake assignment was added to your dashboard. Clicking it opens ${res.preview?.targetUrl || 'SSN LMS Calendar'}.`,
      'success'
    );
  } else {
    setBanner(
      els.prefsFeedback,
      res.error || 'Could not display test notification. Check Chrome notification permissions in your OS settings (Windows or macOS).',
      'error'
    );
  }
}

async function handleClear() {
  if (isBusy) return;
  const confirmed = window.confirm(
    'Remove your saved SSN LMS calendar URL, stored assignments, and reminder history from this device?'
  );
  if (!confirmed) return;

  setBusy(true);
  const res = await sendMessage({ type: 'CLEAR_CALENDAR_URL' });
  setBusy(false);

  if (res.ok && res.settingsState) {
    els.calendarUrlInput.value = '';
    renderState(res.settingsState, { syncInputs: false });
    setBanner(els.feedbackBanner, 'Saved calendar URL and stored data have been removed.', 'info');
  } else {
    setBanner(els.feedbackBanner, res.error || 'Could not clear stored data.', 'error');
  }
}

// ---- Secure Auto Login UI Helpers ----
function formatShortDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

function isoToDateInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function renderAutoLogin(al, { syncInputs = true } = {}) {
  if (!al) return;
  const policy = al.passwordPolicy || {};
  const maxAttempts = al.maxFailedAttempts || 5;

  if (syncInputs) {
    els.autoLoginToggle.checked = Boolean(al.enabled);
    els.autoLoginConsent.checked = Boolean(al.consentGiven);
    els.collegeEmailInput.value = al.collegeEmail || '';
    els.lmsPasswordInput.value = '';
    els.lmsPasswordInput.type = 'password';
    els.toggleAlPwdBtn.textContent = 'Show';
  }

  els.savedPwdBadge.classList.toggle('hidden', !al.hasPassword);
  els.lmsPasswordInput.placeholder = al.hasPassword
    ? '•••••••• (leave blank to keep saved)'
    : 'Enter LMS password';

  const badgeClass = {
    up_to_date: 'success',
    password_change_approaching: 'warning',
    password_expiry_expected: 'error',
    password_update_required: 'error',
  }[policy.status] || 'idle';
  els.pwdPolicyBadge.textContent = policy.label || 'Not configured';
  els.pwdPolicyBadge.className = `status-pill ${badgeClass}`;

  els.alLoginStatus.textContent = al.statusLabel || 'Disabled';
  els.alFailedAttempts.textContent = `${al.failedLoginAttempts || 0} / ${maxAttempts}`;
  els.alLastUpdated.textContent = formatShortDate(policy.lastUpdatedAt) || 'Not recorded';
  els.alExpectedExpiry.textContent = formatShortDate(policy.expectedExpiryAt) || 'Not set';

  const pct = Number.isFinite(policy.progressPercent) ? policy.progressPercent : 0;
  els.alProgressFill.style.width = `${pct}%`;
  els.alProgressFill.className = `pwd-progress-fill ${
    policy.status === 'password_change_approaching'
      ? 'approaching'
      : policy.status === 'password_expiry_expected' || policy.status === 'password_update_required'
        ? 'expired'
        : ''
  }`.trim();
  els.alPolicyDetail.textContent =
    policy.detail || 'Auto Login pauses after 5 failed attempts and prompts you to update your credentials.';

  els.pauseAutoLoginBtn.textContent = al.manualPaused ? 'Resume Auto Login' : 'Pause Auto Login';
  els.pauseAutoLoginBtn.className = al.manualPaused ? 'btn-primary' : 'btn-secondary';
  els.pauseAutoLoginBtn.disabled = !al.enabled;

  els.alUpdateAlertBox.classList.toggle('hidden', !al.showUpdatePopup);
  if (al.showUpdatePopup) {
    els.alUpdateAlertText.textContent =
      al.lastStatusMessage || 'Auto Login failed 5 times. Please update your email and password below.';
  }

  els.resetLockBtn.classList.toggle('hidden', !al.autoSubmitPaused && (al.failedLoginAttempts || 0) === 0);

  if (al.manualPaused && al.enabled) {
    setBanner(els.alStatusNote, 'Auto Login is paused. It will not run until you click Resume Auto Login.', 'info');
  } else if (al.autoSubmitPaused || al.loginStatus === 'network_error' || al.loginStatus === 'server_unavailable') {
    setBanner(
      els.alStatusNote,
      al.lastStatusMessage || 'Auto Login is currently paused.',
      al.autoSubmitPaused ? 'warning' : 'error'
    );
  } else if (al.loginStatus === 'authenticated') {
    setBanner(els.alStatusNote, al.lastStatusMessage || 'Authenticated on SSN LMS.', 'success');
  } else {
    setBanner(els.alStatusNote, '', 'info');
  }
}

async function loadAutoLoginState({ syncInputs = true } = {}) {
  const res = await sendMessage({ type: 'GET_AUTO_LOGIN_STATE' });
  if (res.ok && res.autoLogin) {
    renderAutoLogin(res.autoLogin, { syncInputs });
  }
}

async function handleSaveAutoLogin(e) {
  e.preventDefault();
  const enabled = els.autoLoginToggle.checked;
  const consentGiven = els.autoLoginConsent.checked;
  const collegeEmail = els.collegeEmailInput.value.trim();
  const password = els.lmsPasswordInput.value;

  if (enabled && !consentGiven) {
    setBanner(
      els.autoLoginFeedback,
      'Please check the consent box before enabling Auto Login.',
      'warning'
    );
    return;
  }

  const res = await sendMessage({
    type: 'SAVE_AUTO_LOGIN_SETTINGS',
    enabled,
    consentGiven,
    collegeEmail,
    password,
  });

  if (res.ok && res.autoLogin) {
    renderAutoLogin(res.autoLogin, { syncInputs: true });
    setBanner(
      els.autoLoginFeedback,
      enabled
        ? 'Credentials saved locally in chrome.storage.local. Auto Login is ready!'
        : 'Auto Login settings saved (currently disabled).',
      'success'
    );
  } else {
    setBanner(els.autoLoginFeedback, res.error || 'Could not save Auto Login settings.', 'error');
  }
}

// Live-refresh diagnostics immediately whenever background auto-sync updates storage.
if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.syncMeta || changes.assignments || changes.calendarUrl) {
      loadState({ syncInputs: false });
    }
    if (changes.autoLoginState) {
      loadAutoLoginState({ syncInputs: false });
    }
  });
}

els.autoLoginForm.addEventListener('submit', handleSaveAutoLogin);

els.toggleAlPwdBtn.addEventListener('click', () => {
  const showing = els.lmsPasswordInput.type === 'text';
  els.lmsPasswordInput.type = showing ? 'password' : 'text';
  els.toggleAlPwdBtn.textContent = showing ? 'Show' : 'Hide';
});

els.pauseAutoLoginBtn.addEventListener('click', async () => {
  const res = await sendMessage({ type: 'TOGGLE_PAUSE_AUTO_LOGIN' });
  if (res.ok && res.autoLogin) {
    renderAutoLogin(res.autoLogin, { syncInputs: false });
    setBanner(
      els.autoLoginFeedback,
      res.autoLogin.manualPaused
        ? 'Auto Login paused — it will not run until you resume it.'
        : 'Auto Login resumed.',
      'info'
    );
  }
});

els.testLoginBtn.addEventListener('click', async () => {
  const res = await sendMessage({ type: 'TEST_AUTO_LOGIN' });
  if (res.ok) {
    setBanner(
      els.autoLoginFeedback,
      'Opened SSN LMS login page in a new tab to test Auto Login.',
      'info'
    );
  } else {
    if (res.autoLogin) renderAutoLogin(res.autoLogin, { syncInputs: false });
    setBanner(els.autoLoginFeedback, res.error || 'Auto Login cannot run right now.', 'warning');
  }
});

els.resetLockBtn.addEventListener('click', async () => {
  const res = await sendMessage({ type: 'RESET_AUTO_LOGIN_LOCK' });
  if (res.ok && res.autoLogin) {
    renderAutoLogin(res.autoLogin, { syncInputs: false });
    setBanner(els.autoLoginFeedback, 'Lock & failed attempt counter reset.', 'info');
  }
});

els.clearCredsBtn.addEventListener('click', async () => {
  const confirmed = window.confirm(
    'Clear your saved college email, password, and Auto Login state from local storage?'
  );
  if (!confirmed) return;
  const res = await sendMessage({ type: 'CLEAR_AUTO_LOGIN_CREDENTIALS' });
  if (res.ok && res.autoLogin) {
    renderAutoLogin(res.autoLogin, { syncInputs: true });
    setBanner(els.autoLoginFeedback, 'Saved credentials cleared and Auto Login disabled.', 'info');
  }
});

els.toggleVisibilityBtn.addEventListener('click', () => {
  const showing = els.calendarUrlInput.type === 'text';
  els.calendarUrlInput.type = showing ? 'password' : 'text';
  els.toggleVisibilityBtn.textContent = showing ? 'Show' : 'Hide';
});

els.urlForm.addEventListener('submit', (e) => {
  e.preventDefault();
  handleSaveUrl(true);
});

els.saveOnlyBtn.addEventListener('click', () => handleSaveUrl(false));
els.syncNowBtn.addEventListener('click', handleManualSync);
els.clearBtn.addEventListener('click', handleClear);
els.prefsForm.addEventListener('submit', handleSavePreferences);
els.checkRemindersBtn.addEventListener('click', handleCheckRemindersNow);
els.testNotifBtn.addEventListener('click', handleSendTestNotification);
els.addRuleBtn.addEventListener('click', () => {
  const current = collectReminderRules().filter(
    (r) => Number.isFinite(r.minutesBefore) && r.minutesBefore >= 1
  );
  if (current.length >= 6) {
    setBanner(els.prefsFeedback, 'You can configure up to 6 reminder timings.', 'warning');
    return;
  }
  const used = new Set(current.map((r) => r.minutesBefore));
  const candidateMinutes = [1440, 720, 360, 180, 120, 60, 30, 15].find((m) => !used.has(m)) || 30;
  current.push({ id: `rem-${Date.now()}`, minutesBefore: candidateMinutes, enabled: true });
  renderReminderRules(current);
});

// ---- Tab Navigation (remembers last active tab for this browser session) ----
const TAB_STORAGE_KEY = 'ssn_settings_active_tab';

function activateTab(tabName) {
  const valid = new Set(els.tabPanels.map((p) => p.dataset.panel));
  const next = valid.has(tabName) ? tabName : 'calendar';
  for (const btn of els.navButtons) {
    btn.classList.toggle('active', btn.dataset.tab === next);
  }
  for (const panel of els.tabPanels) {
    panel.classList.toggle('active', panel.dataset.panel === next);
  }
  try {
    sessionStorage.setItem(TAB_STORAGE_KEY, next);
  } catch {
    // Ignore sessionStorage restrictions.
  }
}

for (const btn of els.navButtons) {
  btn.addEventListener('click', () => activateTab(btn.dataset.tab));
}

try {
  activateTab(sessionStorage.getItem(TAB_STORAGE_KEY) || 'calendar');
} catch {
  activateTab('calendar');
}

loadState({ syncInputs: true });
loadAutoLoginState({ syncInputs: true });
