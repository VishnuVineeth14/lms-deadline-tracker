/**
 * Scoped SSN LMS content script for Auto Login & auth-state detection.
 * Runs exclusively on https://lms.ssn.edu.in/*.
 *
 * SECURITY GUARANTEES:
 * - Never stores, logs, or transmits plaintext passwords to chrome.storage or any server.
 * - Relies exclusively on Chrome's native Password Manager / autofill for credentials.
 * - Never bypasses Cloudflare, CAPTCHA, MFA, or SSO challenges.
 * - Submits at most once per navigation session to prevent account lockout loops.
 */

(() => {
  'use strict';

  const SESSION_SUBMIT_KEY = 'ssn_autologin_submitted';
  const BANNER_ID = 'ssn-autologin-status-banner';

  /** Find a visible password input on the page. */
  function findPasswordInputs() {
    return Array.from(document.querySelectorAll('input[type="password"]')).filter(
      (el) => !el.disabled && el.offsetParent !== null
    );
  }

  /** Find the most likely username / college email field inside a login form. */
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

  /** Find the primary submit button inside a login form. */
  function findSubmitButton(form) {
    if (!form) return null;
    return (
      form.querySelector('button[type="submit"], input[type="submit"]') ||
      form.querySelector('#loginbtn, button[name="submit"]') ||
      null
    );
  }

  /** Collect visible error/alert banner text without reading any input values. */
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

  /** Detect standard CAPTCHA / Cloudflare Turnstile / anti-bot widgets. */
  function detectCaptcha() {
    return Boolean(
      document.querySelector(
        '.g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="challenge-platform"], #cf-error-details, #challenge-form'
      )
    );
  }

  /** Detect MFA / OTP verification inputs. */
  function detectMfaField() {
    return Array.from(document.querySelectorAll('input')).some((el) =>
      /otp|totp|2fa|mfa|verification|authcode|one-time-code/i.test(
        `${el.name} ${el.id} ${el.placeholder} ${el.autocomplete}`
      )
    );
  }

  /** Detect SSO / OAuth buttons (Google, Microsoft, SAML, etc.). */
  function detectSsoOption() {
    return Array.from(document.querySelectorAll('a, button')).some((el) =>
      /single sign[- ]on|\bsso\b|sign in with (google|microsoft)|oauth|saml|identityprovider/i.test(
        `${el.textContent || ''} ${el.getAttribute('href') || ''}`
      )
    );
  }

  /** Detect Moodle authenticated session indicators. */
  function detectLoggedIn() {
    return Boolean(
      document.querySelector(
        '.usermenu, [data-region="user-menu"], a[href*="/login/logout.php"], body.pagelayout-mydashboard, #nav-drawer'
      )
    );
  }

  /** Build a zero-credential snapshot of the current LMS page. */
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

  /** Render a clean, dismissible status banner inside the LMS page. */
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
      'z-index:2147483647',
      'max-width:340px',
      `background:${colors.bg}`,
      `border:1px solid ${colors.border}`,
      `color:${colors.text}`,
      'border-radius:10px',
      'padding:10px 32px 10px 12px',
      'font:500 12.5px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      'box-shadow:0 8px 24px rgba(15,23,42,0.14)',
    ].join(';');

    const strong = document.createElement('div');
    strong.textContent = 'SSN Assignment Reminder';
    strong.style.cssText = 'font-weight:700;font-size:11.5px;margin-bottom:2px;opacity:0.9;';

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

    bar.append(strong, body, closeBtn);
    document.body.appendChild(bar);
  }

  /** Safely populate the username/email field without overwriting manual input. */
  function ensureEmailField(userInput, email) {
    if (!userInput || !email) return;
    if (!userInput.getAttribute('autocomplete')) {
      userInput.setAttribute('autocomplete', 'username');
    }
    if (!userInput.value) {
      userInput.value = email;
      userInput.dispatchEvent(new Event('input', { bubbles: true }));
      userInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  /** Send a message to the extension service worker safely. */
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

  /**
   * Attempt a single login submission using Chrome Password Manager autofill
   * (or Credential Management API when available). Aborts if the user types manually.
   */
  async function attemptSingleAutofillLogin(loginForm, userInput, pwInput, email) {
    if (!loginForm || !userInput || !pwInput) return;

    // Never auto-submit twice on the same tab navigation.
    if (sessionStorage.getItem(SESSION_SUBMIT_KEY) === '1') {
      return;
    }

    let userInteracted = false;
    const onInteract = () => { userInteracted = true; };
    userInput.addEventListener('keydown', onInteract, { once: true });
    pwInput.addEventListener('keydown', onInteract, { once: true });

    if (!pwInput.getAttribute('autocomplete')) {
      pwInput.setAttribute('autocomplete', 'current-password');
    }
    ensureEmailField(userInput, email);

    const submitOnce = async () => {
      if (userInteracted || sessionStorage.getItem(SESSION_SUBMIT_KEY) === '1') return true;
      if (!pwInput.value || pwInput.value.length === 0) return false;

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
      return true;
    };

    // Wait briefly (bounded) for Chrome native Password Manager autofill.
    const delays = [0, 450, 1000, 1800];
    for (const delay of delays) {
      if (delay > 0) {
        await new Promise((r) => setTimeout(r, delay));
      }
      if (userInteracted) return;
      const done = await submitOnce();
      if (done) return;
    }

    // Try Credential Management API if browser supports it and autofill didn't run.
    if (!userInteracted && navigator.credentials && typeof window.PasswordCredential === 'function') {
      try {
        const cred = await navigator.credentials.get({ password: true, mediation: 'optional' });
        if (cred && cred.type === 'password' && cred.password && !userInteracted) {
          if (cred.id) ensureEmailField(userInput, cred.id);
          pwInput.value = cred.password;
          pwInput.dispatchEvent(new Event('input', { bubbles: true }));
          await submitOnce();
          return;
        }
      } catch {
        // Silently fall back to manual Chrome Password Manager guidance.
      }
    }

    // If still empty, guide the user cleanly without blocking manual login.
    showStatusBanner(
      'Sign in once and click "Save" in Chrome\'s Password Manager prompt to enable automatic sign-in on future visits.',
      'info'
    );
  }

  async function init() {
    const { snapshot, loginForm, userInput, primaryPw } = buildSnapshot();

    // Clear the single-attempt flag once authenticated so future expired sessions work cleanly.
    if (snapshot.hasLoggedInIndicator && !snapshot.hasPasswordField) {
      sessionStorage.removeItem(SESSION_SUBMIT_KEY);
    }

    const res = await sendToWorker({ type: 'EVALUATE_LMS_PAGE', snapshot });
    if (!res || !res.ok) return;

    if (res.kind === 'incorrect_password' || res.kind === 'expired_password' || res.kind === 'password_change_required' || res.kind === 'account_locked') {
      sessionStorage.removeItem(SESSION_SUBMIT_KEY);
      if (res.showBanner && res.message) {
        showStatusBanner(res.message, 'error');
      }
      return;
    }

    if (res.kind === 'captcha_required' || res.kind === 'mfa_required' || res.kind === 'sso_detected') {
      sessionStorage.removeItem(SESSION_SUBMIT_KEY);
      if (res.showBanner && res.message) {
        showStatusBanner(res.message, 'warning');
      }
      return;
    }

    if (res.shouldAutoSubmit && res.collegeEmail && loginForm && userInput && primaryPw) {
      await attemptSingleAutofillLogin(loginForm, userInput, primaryPw, res.collegeEmail);
    } else if (res.kind === 'login_page' && res.showBanner && res.message) {
      showStatusBanner(res.message, 'warning');
    }
  }

  init();
})();
