/**
 * Scoped SSN LMS content script for Auto Login, 5-failure expiry detection,
 * and update-credentials popup modal.
 * Runs exclusively on https://lms.ssn.edu.in/*.
 */

(() => {
  'use strict';

  const SESSION_SUBMIT_KEY = 'ssn_autologin_submitted';
  const BANNER_ID = 'ssn-autologin-status-banner';
  const MODAL_ID = 'ssn-autologin-update-modal';

  function findPasswordInputs() {
    return Array.from(document.querySelectorAll('input[type="password"]')).filter(
      (el) => !el.disabled && el.offsetParent !== null
    );
  }

  function findUsernameInput(form) {
    if (!form) return null;
    const candidates = Array.from(
      form.querySelectorAll('input[type="email"], input[type="text"], input:not([type])')
    ).filter((el) => !el.disabled && el.offsetParent !== null);

    return (
      candidates.find((el) => /user|email|login|roll|id/i.test(`${el.name} ${el.id} ${el.placeholder} ${el.autocomplete}`)) ||
      candidates[0] ||
      null
    );
  }

  function findSubmitButton(form) {
    if (!form) return null;
    return (
      form.querySelector('button[type="submit"], input[type="submit"]') ||
      form.querySelector('#loginbtn, button[name="submit"]') ||
      null
    );
  }

  function collectErrorText() {
    const selectors = [
      '.loginerrors',
      '#loginerrormessage',
      '.alert-danger',
      '.alert-error',
      '[role="alert"]',
      '.errorbox',
      '.notifyproblem',
    ];
    const parts = [];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        const text = (el.textContent || '').trim();
        if (text && text.length < 400) parts.push(text);
      }
    }
    return parts.join(' ').slice(0, 600);
  }

  function detectCaptcha() {
    return Boolean(
      document.querySelector(
        '.g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="challenge-platform"], #cf-error-details, #challenge-form'
      )
    );
  }

  function detectMfaField() {
    return Array.from(document.querySelectorAll('input')).some((el) =>
      /otp|totp|2fa|mfa|verification|authcode|one-time-code/i.test(
        `${el.name} ${el.id} ${el.placeholder} ${el.autocomplete}`
      )
    );
  }

  function detectSsoOption() {
    return Array.from(document.querySelectorAll('a, button')).some((el) =>
      /single sign[- ]on|\bsso\b|sign in with (google|microsoft)|oauth|saml|identityprovider/i.test(
        `${el.textContent || ''} ${el.getAttribute('href') || ''}`
      )
    );
  }

  function detectLoggedIn() {
    return Boolean(
      document.querySelector(
        '.usermenu, [data-region="user-menu"], a[href*="/login/logout.php"], body.pagelayout-mydashboard, #nav-drawer'
      )
    );
  }

  function buildSnapshot() {
    const pwInputs = findPasswordInputs();
    const primaryPw = pwInputs[0] || null;
    const loginForm = primaryPw ? primaryPw.closest('form') : null;
    const userInput = loginForm ? findUsernameInput(loginForm) : null;
    const hasChangePasswordForm = pwInputs.length >= 2 && /change_password/i.test(location.pathname);

    return {
      snapshot: {
        url: location.href,
        title: document.title || '',
        bodyTextSample: ((document.body && document.body.innerText) || '').slice(0, 1200),
        hasPasswordField: Boolean(primaryPw),
        hasUsernameField: Boolean(userInput),
        hasLoggedInIndicator: detectLoggedIn(),
        hasCaptcha: detectCaptcha(),
        hasMfaField: detectMfaField(),
        hasSsoOption: detectSsoOption(),
        hasChangePasswordForm,
        errorText: collectErrorText(),
        isOffline: !navigator.onLine,
      },
      loginForm,
      userInput,
      primaryPw,
    };
  }

  function sendToWorker(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(payload, (res) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(res || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  function showStatusBanner(message, tone = 'info') {
    const existing = document.getElementById(BANNER_ID);
    if (existing) existing.remove();

    const colors = {
      info: { bg: '#eff6ff', border: '#93c5fd', text: '#1e3a8a' },
      warning: { bg: '#fffbeb', border: '#fcd34d', text: '#92400e' },
      error: { bg: '#fef2f2', border: '#fca5a5', text: '#991b1b' },
    }[tone] || { bg: '#eff6ff', border: '#93c5fd', text: '#1e3a8a' };

    const bar = document.createElement('div');
    bar.id = BANNER_ID;
    bar.style.cssText = [
      'position:fixed',
      'top:14px',
      'right:14px',
      'z-index:2147483646',
      'max-width:340px',
      `background:${colors.bg}`,
      `border:1px solid ${colors.border}`,
      `color:${colors.text}`,
      'border-radius:10px',
      'padding:10px 32px 10px 12px',
      'font:500 12.5px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      'box-shadow:0 10px 26px rgba(15,23,42,0.16)',
    ].join(';');

    const title = document.createElement('div');
    title.textContent = 'SSN Assignment Reminder';
    title.style.cssText = 'font-weight:700;font-size:11.5px;margin-bottom:2px;opacity:0.9;';

    const body = document.createElement('div');
    body.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Dismiss notice');
    closeBtn.style.cssText = [
      'position:absolute',
      'top:6px',
      'right:8px',
      'border:none',
      'background:transparent',
      `color:${colors.text}`,
      'font-size:16px',
      'line-height:1',
      'cursor:pointer',
      'padding:2px 4px',
    ].join(';');
    closeBtn.addEventListener('click', () => bar.remove());

    bar.append(title, body, closeBtn);
    document.body.appendChild(bar);
  }

  /**
   * Show an in-page modal prompting the student to update their email & password
   * after 5 failed login attempts or an LMS expired-password response.
   */
  function showUpdateCredentialsModal(message, currentEmail = '') {
    const existing = document.getElementById(MODAL_ID);
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = MODAL_ID;
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483647',
      'background:rgba(15,23,42,0.52)',
      'backdrop-filter:blur(3px)',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'padding:16px',
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
    ].join(';');

    const card = document.createElement('div');
    card.style.cssText = [
      'width:100%',
      'max-width:380px',
      'background:#ffffff',
      'border:1px solid #cbd5e1',
      'border-radius:14px',
      'padding:20px',
      'box-shadow:0 24px 48px rgba(15,23,42,0.28)',
      'color:#0f172a',
    ].join(';');

    const heading = document.createElement('h2');
    heading.textContent = 'Update SSN LMS Credentials';
    heading.style.cssText = 'margin:0 0 6px;font-size:16px;font-weight:700;color:#b91c1c;';

    const desc = document.createElement('p');
    desc.textContent = message || 'Your password appears to have expired. Please update your email and password to resume Auto Login.';
    desc.style.cssText = 'margin:0 0 14px;font-size:12.5px;line-height:1.45;color:#475569;';

    const form = document.createElement('form');
    form.style.cssText = 'display:flex;flex-direction:column;gap:10px;';

    const emailLabel = document.createElement('label');
    emailLabel.textContent = 'College Email';
    emailLabel.style.cssText = 'font-size:12px;font-weight:600;color:#334155;';

    const emailInput = document.createElement('input');
    emailInput.type = 'email';
    emailInput.value = currentEmail;
    emailInput.placeholder = 'you@ssn.edu.in';
    emailInput.required = true;
    emailInput.style.cssText = 'width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;outline:none;';

    const pwLabel = document.createElement('label');
    pwLabel.textContent = 'New LMS Password';
    pwLabel.style.cssText = 'font-size:12px;font-weight:600;color:#334155;';

    const pwWrap = document.createElement('div');
    pwWrap.style.cssText = 'display:flex;gap:6px;';

    const pwInput = document.createElement('input');
    pwInput.type = 'password';
    pwInput.placeholder = 'Enter updated password';
    pwInput.required = true;
    pwInput.style.cssText = 'flex:1;box-sizing:border-box;padding:9px 11px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;outline:none;';

    const showBtn = document.createElement('button');
    showBtn.type = 'button';
    showBtn.textContent = 'Show';
    showBtn.style.cssText = 'padding:0 10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;font-size:12px;font-weight:600;cursor:pointer;';
    showBtn.addEventListener('click', () => {
      const showing = pwInput.type === 'text';
      pwInput.type = showing ? 'password' : 'text';
      showBtn.textContent = showing ? 'Show' : 'Hide';
    });
    pwWrap.append(pwInput, showBtn);

    const status = document.createElement('div');
    status.style.cssText = 'font-size:12px;min-height:16px;color:#b91c1c;';

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:8px;margin-top:4px;';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.textContent = 'Save & Resume';
    saveBtn.style.cssText = 'flex:1;padding:9px 12px;border:none;border-radius:8px;background:#1d4ed8;color:#fff;font-size:13px;font-weight:600;cursor:pointer;';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Close';
    cancelBtn.style.cssText = 'padding:9px 12px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#334155;font-size:13px;font-weight:600;cursor:pointer;';
    cancelBtn.addEventListener('click', () => overlay.remove());

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      saveBtn.disabled = true;
      status.style.color = '#1e3a8a';
      status.textContent = 'Saving locally…';
      const res = await sendToWorker({
        type: 'UPDATE_AUTO_LOGIN_CREDENTIALS',
        collegeEmail: emailInput.value.trim(),
        password: pwInput.value,
      });
      saveBtn.disabled = false;
      if (res && res.ok) {
        status.style.color = '#15803d';
        status.textContent = 'Saved locally! Reloading to sign in…';
        sessionStorage.removeItem(SESSION_SUBMIT_KEY);
        setTimeout(() => location.reload(), 600);
      } else {
        status.style.color = '#b91c1c';
        status.textContent = (res && res.error) || 'Could not save credentials.';
      }
    });

    btnRow.append(saveBtn, cancelBtn);
    form.append(emailLabel, emailInput, pwLabel, pwWrap, status, btnRow);
    card.append(heading, desc, form);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
  }

  function setInputValue(input, value) {
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    input.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  /**
   * Ensure browser autofill suggestions work seamlessly when clicked,
   * and fill/submit once without fighting manual typing.
   */
  async function fillAndSubmitOnce(loginForm, userInput, pwInput, email, password) {
    if (!loginForm || !userInput || !pwInput) return;
    if (sessionStorage.getItem(SESSION_SUBMIT_KEY) === '1') return;

    // Ensure semantic autocomplete hints so Chrome suggestions populate both fields cleanly.
    if (!userInput.getAttribute('autocomplete')) userInput.setAttribute('autocomplete', 'username');
    if (!pwInput.getAttribute('autocomplete')) pwInput.setAttribute('autocomplete', 'current-password');

    let userTypingManually = false;
    const onKeyDown = (e) => {
      // Ignore navigation / modifier keys used while picking an autofill suggestion.
      if (['ArrowDown', 'ArrowUp', 'Tab', 'Enter', 'Shift', 'Control', 'Alt', 'Meta', 'Escape'].includes(e.key)) {
        return;
      }
      userTypingManually = true;
    };
    userInput.addEventListener('keydown', onKeyDown);
    pwInput.addEventListener('keydown', onKeyDown);

    // If user clicks a suggestion that fills the email field, mirror password if still empty.
    const onSuggestionChange = () => {
      if (sessionStorage.getItem(SESSION_SUBMIT_KEY) === '1') return;
      if (userInput.value && userInput.value.trim().toLowerCase() === email.trim().toLowerCase() && !pwInput.value) {
        setInputValue(pwInput, password);
      }
    };
    userInput.addEventListener('change', onSuggestionChange);
    userInput.addEventListener('input', onSuggestionChange);

    await new Promise((r) => setTimeout(r, 250));
    if (sessionStorage.getItem(SESSION_SUBMIT_KEY) === '1') return;

    // Respect manually typed different email; otherwise fill both saved credentials.
    if (userTypingManually && userInput.value && userInput.value.trim().toLowerCase() !== email.trim().toLowerCase()) {
      return;
    }

    setInputValue(userInput, email);
    setInputValue(pwInput, password);

    sessionStorage.setItem(SESSION_SUBMIT_KEY, '1');
    await sendToWorker({ type: 'AUTO_LOGIN_MARK_ATTEMPT' });

    const submitBtn = findSubmitButton(loginForm);
    if (submitBtn) {
      submitBtn.click();
    } else if (typeof loginForm.requestSubmit === 'function') {
      loginForm.requestSubmit();
    } else {
      loginForm.submit();
    }
  }

  async function init() {
    const { snapshot, loginForm, userInput, primaryPw } = buildSnapshot();

    if (snapshot.hasLoggedInIndicator && !snapshot.hasPasswordField) {
      sessionStorage.removeItem(SESSION_SUBMIT_KEY);
    }

    const res = await sendToWorker({ type: 'EVALUATE_LMS_PAGE', snapshot });
    if (!res || !res.ok) return;

    if (res.kind === 'incorrect_password') {
      // Allow the next retry until 5 total failures are reached.
      sessionStorage.removeItem(SESSION_SUBMIT_KEY);
    }

    if (res.showUpdatePopup) {
      sessionStorage.removeItem(SESSION_SUBMIT_KEY);
      showUpdateCredentialsModal(res.message, res.collegeEmail || '');
      return;
    }

    if (res.kind === 'captcha_required' || res.kind === 'mfa_required' || res.kind === 'sso_detected') {
      sessionStorage.removeItem(SESSION_SUBMIT_KEY);
      if (res.showBanner && res.message) {
        showStatusBanner(res.message, 'warning');
      }
      return;
    }

    if (res.kind === 'account_locked') {
      sessionStorage.removeItem(SESSION_SUBMIT_KEY);
      if (res.showBanner && res.message) {
        showStatusBanner(res.message, 'error');
      }
      return;
    }

    if (res.shouldAutoSubmit && res.credentials?.email && res.credentials?.password && loginForm && userInput && primaryPw) {
      await fillAndSubmitOnce(loginForm, userInput, primaryPw, res.credentials.email, res.credentials.password);
    } else if (res.kind === 'login_page' && res.showBanner && res.message) {
      showStatusBanner(res.message, 'warning');
    }
  }

  init();
})();
