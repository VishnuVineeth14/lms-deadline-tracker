import {
  computeDashboardStats,
  getUniqueCourses,
  queryAssignments,
  getUrgencyLevel,
} from '../services/assignment-service.js';
import {
  formatDueDate,
  formatRemainingTime,
  formatSyncTimestamp,
} from '../utils/date-utils.js';
import { VERIFIED_LMS_CALENDAR_URL } from '../utils/link-extractor.js';

const URGENCY_LABELS = {
  overdue: 'Overdue',
  urgent: 'Urgent',
  approaching: 'Soon',
  upcoming: 'Upcoming',
  completed: 'Completed',
};

const state = {
  hasCalendarUrl: false,
  assignments: [],
  syncMeta: null,
  settings: null,
  autoLogin: null,
  activeView: 'dashboard', // 'dashboard' | 'autologin'
  activeFilter: 'all',
  searchQuery: '',
  courseFilter: 'all',
  deadlineFilter: 'all',
  isSyncing: false,
};

const els = {
  syncSubtitle: document.getElementById('syncSubtitle'),
  autoLoginBtn: document.getElementById('autoLoginBtn'),
  syncBtn: document.getElementById('syncBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  dashboardView: document.getElementById('dashboardView'),
  autoLoginView: document.getElementById('autoLoginView'),
  backToDashboardBtn: document.getElementById('backToDashboardBtn'),
  alertBanner: document.getElementById('alertBanner'),
  statPending: document.getElementById('statPending'),
  statToday: document.getElementById('statToday'),
  statCompleted: document.getElementById('statCompleted'),
  statOverdue: document.getElementById('statOverdue'),
  statUpcoming: document.getElementById('statUpcoming'),
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  courseFilter: document.getElementById('courseFilter'),
  deadlineFilter: document.getElementById('deadlineFilter'),
  countAll: document.getElementById('countAll'),
  countPending: document.getElementById('countPending'),
  countCompleted: document.getElementById('countCompleted'),
  countOverdue: document.getElementById('countOverdue'),
  assignmentList: document.getElementById('assignmentList'),
  footerSummary: document.getElementById('footerSummary'),
  openLmsFooterBtn: document.getElementById('openLmsFooterBtn'),
  filterButtons: Array.from(document.querySelectorAll('.filter-pill')),
  // Auto Login popup controls
  alPolicyBadge: document.getElementById('alPolicyBadge'),
  alForm: document.getElementById('alForm'),
  alEnabledToggle: document.getElementById('alEnabledToggle'),
  alConsentCheckbox: document.getElementById('alConsentCheckbox'),
  alEmailInput: document.getElementById('alEmailInput'),
  alLastDateInput: document.getElementById('alLastDateInput'),
  alLastUpdatedVal: document.getElementById('alLastUpdatedVal'),
  alExpectedVal: document.getElementById('alExpectedVal'),
  alDaysLeftVal: document.getElementById('alDaysLeftVal'),
  alLoginStatusVal: document.getElementById('alLoginStatusVal'),
  alProgressFill: document.getElementById('alProgressFill'),
  alPolicyDetail: document.getElementById('alPolicyDetail'),
  alSaveBtn: document.getElementById('alSaveBtn'),
  alTestBtn: document.getElementById('alTestBtn'),
  alUpdateBtn: document.getElementById('alUpdateBtn'),
  alClearBtn: document.getElementById('alClearBtn'),
  alResetLockBtn: document.getElementById('alResetLockBtn'),
  alUpdateDrawer: document.getElementById('alUpdateDrawer'),
  alOpenLmsPwdBtn: document.getElementById('alOpenLmsPwdBtn'),
  alOpenPmBtn: document.getElementById('alOpenPmBtn'),
  alConfirmCheckbox: document.getElementById('alConfirmCheckbox'),
  alConfirmBtn: document.getElementById('alConfirmBtn'),
  alCancelUpdateBtn: document.getElementById('alCancelUpdateBtn'),
  alFeedback: document.getElementById('alFeedback'),
};

function setAlert(message, tone = 'error') {
  if (!message) {
    els.alertBanner.classList.add('hidden');
    els.alertBanner.textContent = '';
    els.alertBanner.className = 'alert hidden';
    return;
  }
  els.alertBanner.textContent = message;
  els.alertBanner.className = `alert ${tone === 'error' ? '' : tone}`.trim();
}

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

function openSettings() {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  } else {
    chrome.tabs.create({ url: chrome.runtime.getURL('options/settings.html') });
  }
}

async function openTrustedUrl(url) {
  const res = await sendMessage({ type: 'OPEN_ASSIGNMENT_URL', url });
  if (!res.ok) {
    setAlert(res.error || 'Could not open assignment link.', 'error');
  }
}

function hasActiveFacetFilter() {
  return (
    Boolean(state.searchQuery.trim()) ||
    state.courseFilter !== 'all' ||
    state.deadlineFilter !== 'all'
  );
}

function resetFacetFilters() {
  state.searchQuery = '';
  state.courseFilter = 'all';
  state.deadlineFilter = 'all';
  els.searchInput.value = '';
  els.clearSearchBtn.classList.add('hidden');
  els.courseFilter.value = 'all';
  els.deadlineFilter.value = 'all';
  render();
}

function renderCourseOptions() {
  const previous = state.courseFilter;
  const courses = getUniqueCourses(state.assignments);
  const hasUnspecified = state.assignments.some((a) => !a.courseName || !a.courseName.trim());

  els.courseFilter.textContent = '';
  els.courseFilter.append(new Option('All courses', 'all'));
  for (const course of courses) {
    els.courseFilter.append(new Option(course, course));
  }
  if (hasUnspecified) {
    els.courseFilter.append(new Option('Unspecified course', '__unspecified__'));
  }

  const validValues = new Set(Array.from(els.courseFilter.options).map((o) => o.value));
  state.courseFilter = validValues.has(previous) ? previous : 'all';
  els.courseFilter.value = state.courseFilter;
}

function renderStatsAndSubtitle() {
  const now = new Date();
  const stats = computeDashboardStats(state.assignments, now);

  els.statPending.textContent = String(stats.pending);
  els.statToday.textContent = String(stats.dueToday);
  els.statCompleted.textContent = String(stats.completed);
  els.statOverdue.textContent = String(stats.overdue);
  els.statUpcoming.textContent = String(stats.upcoming);

  els.countAll.textContent = String(stats.total);
  els.countPending.textContent = String(stats.pending);
  els.countCompleted.textContent = String(stats.completed);
  els.countOverdue.textContent = String(stats.overdue);

  const meta = state.syncMeta || {};
  els.syncSubtitle.textContent = '';
  const dot = document.createElement('span');

  let dotTone = 'idle';
  let subtitleText = 'Not synced yet';
  if (state.isSyncing || meta.status === 'syncing') {
    dotTone = 'syncing';
    subtitleText = 'Syncing SSN LMS calendar…';
  } else if (!state.hasCalendarUrl) {
    dotTone = 'idle';
    subtitleText = 'Calendar not configured';
  } else if (meta.status === 'error') {
    dotTone = 'error';
    subtitleText = meta.lastSuccessAt
      ? `Sync error • Last OK ${formatSyncTimestamp(meta.lastSuccessAt)}`
      : 'Sync error — check Settings';
  } else if (meta.lastSuccessAt) {
    dotTone = 'ok';
    subtitleText = `Synced ${formatSyncTimestamp(meta.lastSuccessAt)}`;
  }

  dot.className = `status-dot ${dotTone}`;
  els.syncSubtitle.append(dot, document.createTextNode(subtitleText));

  if (meta.status === 'error' && meta.lastError) {
    setAlert(meta.lastError, 'error');
  } else if (meta.status === 'success' && meta.calendarEmpty) {
    setAlert('Your LMS calendar feed is currently empty (0 events found).', 'warning');
  } else {
    setAlert('', 'info');
  }

  const autoSync = state.settings?.autoSyncEnabled !== false;
  const interval = state.settings?.syncIntervalMinutes || 15;
  els.footerSummary.textContent = state.hasCalendarUrl
    ? autoSync
      ? `Auto-sync: every ${interval}m • Sorted by deadline`
      : 'Manual sync • Sorted by deadline'
    : 'Sorted by nearest deadline';
}

function createEmptyState(title, description, buttonLabel, onClick) {
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';

  const h = document.createElement('p');
  h.className = 'empty-title';
  h.textContent = title;

  const p = document.createElement('p');
  p.className = 'empty-desc';
  p.textContent = description;

  wrap.append(h, p);

  if (buttonLabel && typeof onClick === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-primary';
    btn.textContent = buttonLabel;
    btn.addEventListener('click', onClick);
    wrap.append(btn);
  }

  return wrap;
}

function createSectionHeading(label, count, tone) {
  const div = document.createElement('div');
  div.className = `section-heading ${tone}`;

  const text = document.createElement('span');
  text.textContent = label;

  const num = document.createElement('span');
  num.textContent = String(count);

  div.append(text, num);
  return div;
}

function createAssignmentCard(item, now) {
  const urgency = getUrgencyLevel(item, now);
  const isCompleted = item.status === 'completed';
  const card = document.createElement('article');
  card.className = `card urgency-${urgency}`;

  const top = document.createElement('div');
  top.className = 'card-top';

  const title = document.createElement('h2');
  title.className = 'card-title';
  title.textContent = item.title || 'Untitled Assignment';

  const badge = document.createElement('span');
  badge.className = `status-badge ${urgency}`;
  badge.textContent = URGENCY_LABELS[urgency] || 'Upcoming';

  top.append(title, badge);

  const course = document.createElement('div');
  course.className = item.courseName ? 'card-course' : 'card-course missing';
  course.textContent = item.courseName || 'Course not specified in calendar';

  const meta = document.createElement('div');
  meta.className = 'card-meta';

  const due = document.createElement('span');
  due.className = 'due-date';
  due.textContent = `Due: ${formatDueDate(item.dueDateIso, item.isAllDay)}`;

  const remaining = document.createElement('span');
  remaining.className = `remaining ${urgency}`;
  remaining.textContent = isCompleted
    ? 'Completed'
    : formatRemainingTime(item.dueDateIso, now);

  meta.append(due, remaining);

  const actions = document.createElement('div');
  actions.className = 'card-actions';

  const actionGroup = document.createElement('div');
  actionGroup.className = 'action-group';

  const openBtn = document.createElement('button');
  openBtn.type = 'button';

  if (item.url) {
    openBtn.className = 'btn-open';
    openBtn.textContent = 'Open Assignment';
    openBtn.addEventListener('click', () => openTrustedUrl(item.url));
  } else {
    openBtn.className = 'btn-open fallback';
    openBtn.textContent = 'Open LMS Calendar';
    openBtn.title = 'No direct assignment URL in the ICS event; opens verified SSN LMS Calendar.';
    openBtn.addEventListener('click', () => openTrustedUrl(VERIFIED_LMS_CALENDAR_URL));
  }

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = isCompleted ? 'btn-status restore' : 'btn-status';
  toggleBtn.textContent = isCompleted ? 'Restore' : 'Mark Done';
  toggleBtn.addEventListener('click', async () => {
    toggleBtn.disabled = true;
    const nextStatus = isCompleted ? 'pending' : 'completed';
    const res = await sendMessage({
      type: 'TOGGLE_ASSIGNMENT_STATUS',
      id: item.id,
      status: nextStatus,
    });
    if (res.ok) {
      state.assignments = Array.isArray(res.assignments) ? res.assignments : state.assignments;
      state.syncMeta = res.syncMeta || state.syncMeta;
      render();
    } else {
      toggleBtn.disabled = false;
      setAlert(res.error || 'Could not update assignment status.', 'error');
    }
  });

  actionGroup.append(openBtn, toggleBtn);

  const hint = document.createElement('span');
  hint.className = 'link-hint';
  hint.textContent = item.url ? 'Direct link' : 'LMS fallback';

  actions.append(actionGroup, hint);
  card.append(top, course);

  if (item.deadlineWarning) {
    const warn = document.createElement('div');
    warn.className = 'card-warning';
    warn.textContent = item.deadlineWarning;
    card.append(warn);
  }

  card.append(meta, actions);
  return card;
}

function renderList() {
  const now = new Date();
  const nowMs = now.getTime();
  els.assignmentList.textContent = '';

  if (!state.hasCalendarUrl) {
    els.assignmentList.append(
      createEmptyState(
        'Connect your SSN LMS calendar',
        'Add your private Moodle exported calendar URL in Settings to load real assignments locally.',
        'Open Settings',
        openSettings
      )
    );
    return;
  }

  const items = queryAssignments(
    state.assignments,
    {
      status: state.activeFilter,
      query: state.searchQuery,
      course: state.courseFilter,
      deadline: state.deadlineFilter,
    },
    now
  );

  if (items.length === 0) {
    if (state.assignments.length === 0) {
      const meta = state.syncMeta || {};
      const desc = meta.lastSuccessAt
        ? `Last sync scanned ${meta.totalEventsParsed || 0} calendar events and found 0 assignments.`
        : 'Click Sync Now to fetch your latest SSN LMS deadlines.';
      els.assignmentList.append(
        createEmptyState('No assignments found', desc, 'Sync Now', triggerSync)
      );
    } else if (hasActiveFacetFilter()) {
      els.assignmentList.append(
        createEmptyState(
          'No matching assignments',
          'Try clearing your search or changing the course and deadline filters.',
          'Clear Filters',
          resetFacetFilters
        )
      );
    } else {
      els.assignmentList.append(
        createEmptyState(
          `No ${state.activeFilter} assignments`,
          'Try switching status tabs to view other assignments.',
          null,
          null
        )
      );
    }
    return;
  }

  const fragment = document.createDocumentFragment();

  // Group into Overdue / Upcoming / Completed sections when viewing All or Pending.
  if (state.activeFilter === 'all' || state.activeFilter === 'pending') {
    const overdue = [];
    const upcoming = [];
    const completed = [];

    for (const item of items) {
      if (item.status === 'completed') {
        completed.push(item);
      } else if (item.dueDateIso && new Date(item.dueDateIso).getTime() < nowMs) {
        overdue.push(item);
      } else {
        upcoming.push(item);
      }
    }

    const sectionCount = [overdue, upcoming, completed].filter((g) => g.length > 0).length;
    const showHeaders = sectionCount > 1 || (sectionCount === 1 && upcoming.length > 0);

    if (overdue.length > 0) {
      if (showHeaders) fragment.append(createSectionHeading('Overdue', overdue.length, 'overdue'));
      for (const item of overdue) fragment.append(createAssignmentCard(item, now));
    }
    if (upcoming.length > 0) {
      if (showHeaders) fragment.append(createSectionHeading('Upcoming', upcoming.length, 'upcoming'));
      for (const item of upcoming) fragment.append(createAssignmentCard(item, now));
    }
    if (completed.length > 0) {
      if (showHeaders) fragment.append(createSectionHeading('Completed', completed.length, 'completed'));
      for (const item of completed) fragment.append(createAssignmentCard(item, now));
    }
  } else {
    for (const item of items) {
      fragment.append(createAssignmentCard(item, now));
    }
  }

  els.assignmentList.append(fragment);
}

function render() {
  for (const btn of els.filterButtons) {
    btn.classList.toggle('active', btn.dataset.filter === state.activeFilter);
  }
  els.syncBtn.disabled = state.isSyncing;
  els.syncBtn.classList.toggle('spinning', state.isSyncing);
  els.clearSearchBtn.classList.toggle('hidden', !state.searchQuery);

  renderCourseOptions();
  renderStatsAndSubtitle();
  renderList();
}

async function loadDashboardState() {
  const res = await sendMessage({ type: 'GET_DASHBOARD_STATE' });
  if (res.ok) {
    state.hasCalendarUrl = Boolean(res.hasCalendarUrl);
    state.assignments = Array.isArray(res.assignments) ? res.assignments : [];
    state.syncMeta = res.syncMeta || null;
    state.settings = res.settings || null;
  } else {
    setAlert(res.error || 'Could not load extension state.', 'error');
  }
  render();
}

async function triggerSync() {
  if (state.isSyncing) return;
  if (!state.hasCalendarUrl) {
    openSettings();
    return;
  }

  state.isSyncing = true;
  render();

  const res = await sendMessage({ type: 'SYNC_NOW' });
  state.isSyncing = false;
  if (res.syncMeta) state.syncMeta = res.syncMeta;
  if (res.ok && Array.isArray(res.assignments)) {
    state.assignments = res.assignments;
  }
  render();
}

function setAlFeedback(message, tone = 'info') {
  if (!message) {
    els.alFeedback.classList.add('hidden');
    els.alFeedback.textContent = '';
    els.alFeedback.className = 'alert hidden';
    return;
  }
  els.alFeedback.textContent = message;
  els.alFeedback.className = `alert ${tone === 'error' ? '' : tone}`.trim();
}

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
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function switchView(viewName) {
  state.activeView = viewName === 'autologin' ? 'autologin' : 'dashboard';
  const isAl = state.activeView === 'autologin';
  els.dashboardView.classList.toggle('hidden', isAl);
  els.autoLoginView.classList.toggle('hidden', !isAl);
  els.autoLoginBtn.classList.toggle('active', isAl);
  if (isAl) {
    loadAutoLoginState({ syncInputs: true });
  }
}

function renderAutoLoginView(al, { syncInputs = true } = {}) {
  if (!al) return;
  state.autoLogin = al;
  const policy = al.passwordPolicy || {};

  if (syncInputs) {
    els.alEnabledToggle.checked = Boolean(al.enabled);
    els.alConsentCheckbox.checked = Boolean(al.consentGiven);
    els.alEmailInput.value = al.collegeEmail || '';
    els.alLastDateInput.value = isoToDateInput(al.lastPasswordUpdatedAt);
  }

  const badgeTone = {
    up_to_date: 'completed',
    password_change_approaching: 'approaching',
    password_expiry_expected: 'overdue',
    password_update_required: 'overdue',
  }[policy.status] || 'upcoming';
  els.alPolicyBadge.textContent = policy.label || 'Password update required';
  els.alPolicyBadge.className = `status-badge ${badgeTone}`;

  els.alLastUpdatedVal.textContent = formatShortDate(policy.lastUpdatedAt) || 'Not set';
  els.alExpectedVal.textContent = formatShortDate(policy.expectedExpiryAt) || '—';
  els.alDaysLeftVal.textContent =
    policy.daysRemaining === null || policy.daysRemaining === undefined
      ? '—'
      : `${policy.daysRemaining}d`;
  els.alLoginStatusVal.textContent = al.statusLabel || 'Disabled';

  const pct = Number.isFinite(policy.progressPercent) ? policy.progressPercent : 0;
  els.alProgressFill.style.width = `${pct}%`;
  els.alProgressFill.className = `al-progress-fill ${
    policy.status === 'password_change_approaching'
      ? 'approaching'
      : policy.status === 'password_expiry_expected' || policy.status === 'password_update_required'
        ? 'expired'
        : ''
  }`.trim();
  els.alPolicyDetail.textContent =
    policy.detail || 'The 42-day cycle is an estimate — SSN LMS determines actual expiry.';

  els.alResetLockBtn.classList.toggle('hidden', !al.autoSubmitPaused);

  if (al.autoSubmitPaused) {
    setAlFeedback(al.lastStatusMessage || 'Auto Login is currently paused.', 'warning');
  } else if (al.loginStatus === 'network_error' || al.loginStatus === 'server_unavailable') {
    setAlFeedback(al.lastStatusMessage || 'Connection error.', 'error');
  }
}

async function loadAutoLoginState({ syncInputs = true } = {}) {
  const res = await sendMessage({ type: 'GET_AUTO_LOGIN_STATE' });
  if (res.ok && res.autoLogin) {
    renderAutoLoginView(res.autoLogin, { syncInputs });
  }
}

async function handleSaveAutoLogin(e) {
  e.preventDefault();
  const enabled = els.alEnabledToggle.checked;
  const consentGiven = els.alConsentCheckbox.checked;
  const collegeEmail = els.alEmailInput.value.trim();
  const rawDate = els.alLastDateInput.value;

  if (enabled && !consentGiven) {
    setAlFeedback('Check the consent box before enabling Auto Login.', 'warning');
    return;
  }

  let lastPasswordUpdatedAt = null;
  if (rawDate) {
    const parsed = new Date(`${rawDate}T09:00:00`);
    if (!Number.isNaN(parsed.getTime())) lastPasswordUpdatedAt = parsed.toISOString();
  }

  const res = await sendMessage({
    type: 'SAVE_AUTO_LOGIN_SETTINGS',
    enabled,
    consentGiven,
    collegeEmail,
    lastPasswordUpdatedAt,
  });

  if (res.ok && res.autoLogin) {
    renderAutoLoginView(res.autoLogin, { syncInputs: true });
    setAlFeedback(
      enabled
        ? 'Saved! Sign in once on SSN LMS so Chrome Password Manager stores your password.'
        : 'Auto Login settings saved (disabled).',
      'success'
    );
  } else {
    setAlFeedback(res.error || 'Could not save Auto Login settings.', 'error');
  }
}

function bindEvents() {
  els.autoLoginBtn.addEventListener('click', () => {
    switchView(state.activeView === 'autologin' ? 'dashboard' : 'autologin');
  });
  els.backToDashboardBtn.addEventListener('click', () => switchView('dashboard'));

  els.syncBtn.addEventListener('click', triggerSync);
  els.settingsBtn.addEventListener('click', openSettings);
  els.openLmsFooterBtn.addEventListener('click', () => openTrustedUrl(VERIFIED_LMS_CALENDAR_URL));

  els.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    render();
  });

  els.clearSearchBtn.addEventListener('click', () => {
    state.searchQuery = '';
    els.searchInput.value = '';
    els.searchInput.focus();
    render();
  });

  els.courseFilter.addEventListener('change', (e) => {
    state.courseFilter = e.target.value;
    render();
  });

  els.deadlineFilter.addEventListener('change', (e) => {
    state.deadlineFilter = e.target.value;
    render();
  });

  for (const btn of els.filterButtons) {
    btn.addEventListener('click', () => {
      state.activeFilter = btn.dataset.filter || 'all';
      render();
    });
  }

  // Auto Login popup actions
  els.alForm.addEventListener('submit', handleSaveAutoLogin);
  els.alTestBtn.addEventListener('click', async () => {
    const res = await sendMessage({ type: 'TEST_AUTO_LOGIN' });
    if (res.ok) {
      setAlFeedback('Opened SSN LMS login page to test Auto Login.', 'info');
    } else {
      if (res.autoLogin) renderAutoLoginView(res.autoLogin, { syncInputs: false });
      setAlFeedback(res.error || 'Auto Login cannot run right now.', 'warning');
    }
  });
  els.alUpdateBtn.addEventListener('click', () => {
    els.alUpdateDrawer.classList.toggle('hidden');
    els.alConfirmCheckbox.checked = false;
  });
  els.alCancelUpdateBtn.addEventListener('click', () => {
    els.alUpdateDrawer.classList.add('hidden');
    els.alConfirmCheckbox.checked = false;
  });
  els.alOpenLmsPwdBtn.addEventListener('click', () => {
    sendMessage({ type: 'OPEN_LMS_PASSWORD_CHANGE' });
  });
  els.alOpenPmBtn.addEventListener('click', () => {
    sendMessage({ type: 'OPEN_CHROME_PASSWORD_MANAGER' });
  });
  els.alConfirmBtn.addEventListener('click', async () => {
    if (!els.alConfirmCheckbox.checked) {
      setAlFeedback('Confirm that you changed your password on SSN LMS first.', 'warning');
      return;
    }
    const res = await sendMessage({ type: 'CONFIRM_PASSWORD_UPDATED', confirmed: true });
    if (res.ok && res.autoLogin) {
      els.alUpdateDrawer.classList.add('hidden');
      els.alConfirmCheckbox.checked = false;
      renderAutoLoginView(res.autoLogin, { syncInputs: true });
      setAlFeedback('42-day timer reset! Auto Login is ready.', 'success');
    } else {
      setAlFeedback(res.error || 'Could not reset password timer.', 'error');
    }
  });
  els.alResetLockBtn.addEventListener('click', async () => {
    const res = await sendMessage({ type: 'RESET_AUTO_LOGIN_LOCK' });
    if (res.ok && res.autoLogin) {
      renderAutoLoginView(res.autoLogin, { syncInputs: false });
      setAlFeedback('Pause lock cleared.', 'info');
    }
  });
  els.alClearBtn.addEventListener('click', async () => {
    const confirmed = window.confirm(
      'Clear saved college email, consent, and 42-day password metadata?'
    );
    if (!confirmed) return;
    const res = await sendMessage({ type: 'CLEAR_AUTO_LOGIN_CREDENTIALS' });
    if (res.ok && res.autoLogin) {
      els.alUpdateDrawer.classList.add('hidden');
      renderAutoLoginView(res.autoLogin, { syncInputs: true });
      setAlFeedback('Auto Login metadata cleared and disabled.', 'info');
    }
  });
}

// Live-update popup immediately whenever background auto-sync updates storage.
if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.assignments || changes.syncMeta || changes.settings || changes.calendarUrl) {
      loadDashboardState();
    }
    if (changes.autoLoginState) {
      loadAutoLoginState({ syncInputs: false });
    }
  });
}

bindEvents();
loadDashboardState();
loadAutoLoginState({ syncInputs: true });
