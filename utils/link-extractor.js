/**
 * URL validation, safe Moodle link extraction, and sensitive-URL redaction helpers.
 */

export const ALLOWED_LMS_HOSTS = Object.freeze(['lms.ssn.edu.in']);
export const ALLOWED_LMS_ORIGIN = 'https://lms.ssn.edu.in';
export const VERIFIED_LMS_CALENDAR_URL = 'https://lms.ssn.edu.in/calendar/view.php';

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"')\]}]+/gi;
const MOODLE_ACTIVITY_PATH_RE = /\/mod\/(assign|quiz|workshop|forum|turnitin|lti|data)\/view\.php/i;

/**
 * Decode basic HTML entities frequently found inside Moodle descriptions.
 * @param {string} value
 * @returns {string}
 */
function decodeHtmlEntities(value) {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/**
 * Strip trailing punctuation captured when extracting URLs from prose.
 * @param {string} raw
 * @returns {string}
 */
function stripTrailingPunctuation(raw) {
  return raw.replace(/[.,;:!?]+$/, '');
}

/**
 * Check whether a URL string uses a safe scheme and belongs to a trusted LMS host.
 * @param {string | null | undefined} rawUrl
 * @param {readonly string[]} [allowedHosts]
 * @returns {boolean}
 */
export function isTrustedLmsUrl(rawUrl, allowedHosts = ALLOWED_LMS_HOSTS) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  return allowedHosts.some((allowed) => host === allowed.toLowerCase());
}

/**
 * Validate a user-entered LMS calendar export URL before saving or fetching.
 * Requires HTTPS and the SSN LMS domain.
 * @param {string} rawUrl
 * @param {readonly string[]} [allowedHosts]
 * @returns {{ valid: boolean, normalizedUrl?: string, error?: string }}
 */
export function validateCalendarUrl(rawUrl, allowedHosts = ALLOWED_LMS_HOSTS) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, error: 'Please enter your SSN LMS calendar export URL.' };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      valid: false,
      error: 'The URL format is invalid. Copy the full link starting with https://lms.ssn.edu.in/',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      error: 'For security, the calendar URL must use HTTPS (https://lms.ssn.edu.in/).',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.some((allowed) => host === allowed.toLowerCase())) {
    return {
      valid: false,
      error: `Only SSN LMS URLs (${allowedHosts.join(', ')}) are permitted.`,
    };
  }

  if (!parsed.pathname.includes('calendar') && !parsed.pathname.endsWith('.ics')) {
    return {
      valid: false,
      error: 'This does not look like a Moodle exported calendar URL (expected a calendar export link or .ics file).',
    };
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

/**
 * Extract the best verified direct assignment URL from a parsed VEVENT.
 * Returns null if no direct valid LMS link is present — never fabricates URLs.
 *
 * @param {{ url?: string | null, description?: string }} event
 * @param {readonly string[]} [allowedHosts]
 * @returns {string | null}
 */
export function extractAssignmentUrl(event, allowedHosts = ALLOWED_LMS_HOSTS) {
  if (!event) return null;

  // 1. Prefer the explicit ICS URL property when present and trusted.
  if (event.url) {
    const candidate = stripTrailingPunctuation(decodeHtmlEntities(event.url.trim()));
    if (isTrustedLmsUrl(candidate, allowedHosts)) {
      return candidate;
    }
  }

  // 2. Otherwise inspect DESCRIPTION for Moodle activity links.
  if (event.description) {
    const decoded = decodeHtmlEntities(event.description);
    const matches = decoded.match(URL_IN_TEXT_RE) || [];
    const trustedMatches = matches
      .map((m) => stripTrailingPunctuation(m))
      .filter((m) => isTrustedLmsUrl(m, allowedHosts));

    const activityLink = trustedMatches.find((m) => MOODLE_ACTIVITY_PATH_RE.test(m));
    if (activityLink) return activityLink;

    if (trustedMatches.length > 0) return trustedMatches[0];
  }

  return null;
}

/**
 * Redact private query tokens (authtoken, userid, etc.) or full URLs from log/error strings.
 * @param {string} text
 * @param {string | null} [secretUrl]
 * @returns {string}
 */
export function redactSensitiveUrl(text, secretUrl = null) {
  if (!text) return '';
  let safe = String(text);
  if (secretUrl) {
    safe = safe.split(secretUrl).join('[REDACTED_CALENDAR_URL]');
  }
  return safe
    .replace(/(authtoken|token|userid|key|sig|signature)=([^&\s]+)/gi, '$1=[REDACTED]')
    .replace(/https?:\/\/[^\s]*export_execute\.php[^\s]*/gi, '[REDACTED_CALENDAR_URL]');
}
