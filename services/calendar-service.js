/**
 * Calendar service: fetches and parses the SSN Moodle LMS exported ICS calendar.
 * Never logs or leaks the private calendar URL or query tokens.
 */

import { parseIcs, IcsParseError } from '../utils/ics-parser.js';
import { validateCalendarUrl, redactSensitiveUrl } from '../utils/link-extractor.js';

const FETCH_TIMEOUT_MS = 15_000;

export class CalendarFetchError extends Error {
  /**
   * @param {string} message User-friendly explanation (safe to display in UI)
   * @param {string} code Machine-readable error classification
   */
  constructor(message, code) {
    super(message);
    this.name = 'CalendarFetchError';
    this.code = code;
  }
}

/**
 * Map HTTP error statuses into actionable, student-friendly messages.
 * @param {number} status
 * @returns {CalendarFetchError}
 */
function classifyHttpError(status) {
  if (status === 401 || status === 403) {
    return new CalendarFetchError(
      'SSN LMS denied access to the calendar URL (HTTP ' +
        status +
        '). Your calendar link may require authentication or its token may have been revoked. Try generating a fresh export URL from the LMS.',
      'AUTH_REQUIRED'
    );
  }
  if (status === 404 || status === 410) {
    return new CalendarFetchError(
      'The calendar URL was not found or has expired (HTTP ' +
        status +
        '). Please export a new calendar URL from SSN LMS.',
      'EXPIRED_URL'
    );
  }
  if (status >= 500) {
    return new CalendarFetchError(
      'SSN LMS returned a server error (HTTP ' + status + '). Please try syncing again later.',
      'SERVER_ERROR'
    );
  }
  return new CalendarFetchError(
    'Failed to download the calendar feed (HTTP ' + status + ').',
    'HTTP_ERROR'
  );
}

/**
 * Fetch and parse an exported Moodle ICS calendar URL.
 *
 * @param {string} rawUrl
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 * @returns {Promise<{
 *   calendar: Record<string, string>,
 *   timezones: Record<string, any>,
 *   events: Array<Record<string, any>>,
 *   fetchedAt: string,
 *   isEmpty: boolean
 * }>}
 */
export async function fetchAndParseCalendar(rawUrl, options = {}) {
  const validation = validateCalendarUrl(rawUrl);
  if (!validation.valid || !validation.normalizedUrl) {
    throw new CalendarFetchError(
      validation.error || 'The calendar URL is invalid.',
      'INVALID_URL'
    );
  }

  const calendarUrl = validation.normalizedUrl;
  const fetchFn = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetchFn(calendarUrl, {
      method: 'GET',
      headers: { Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5' },
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new CalendarFetchError(
        'Connection to SSN LMS timed out. Check your internet or campus network connection and try again.',
        'TIMEOUT'
      );
    }
    const safeDetail = redactSensitiveUrl(err?.message || '', calendarUrl);
    throw new CalendarFetchError(
      'Could not reach SSN LMS. Check your internet connection, VPN/campus Wi-Fi, or try again later.' +
        (safeDetail && !/failed to fetch/i.test(safeDetail) ? ` (${safeDetail})` : ''),
      'NETWORK_ERROR'
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    throw classifyHttpError(response.status);
  }

  const contentType = (response.headers?.get('content-type') || '').toLowerCase();
  const rawBody = await response.text();

  if (contentType.includes('text/html') && !rawBody.includes('BEGIN:VCALENDAR')) {
    throw new CalendarFetchError(
      'SSN LMS returned a login or web page instead of a calendar file. Your export URL may have expired or require a fresh token.',
      'AUTH_REQUIRED'
    );
  }

  let parsed;
  try {
    parsed = parseIcs(rawBody);
  } catch (err) {
    if (err instanceof IcsParseError) {
      const mappedCode = err.code === 'HTML_RESPONSE' ? 'AUTH_REQUIRED' : err.code;
      const friendlyMessage =
        err.code === 'HTML_RESPONSE'
          ? 'SSN LMS returned a login or web page instead of a calendar file. Please verify or re-export your calendar URL.'
          : err.code === 'EMPTY_RESPONSE'
            ? 'The calendar response was empty. Please verify your SSN LMS export URL.'
            : redactSensitiveUrl(err.message, calendarUrl);
      throw new CalendarFetchError(friendlyMessage, mappedCode);
    }
    throw new CalendarFetchError(
      'Unable to parse the calendar data returned by SSN LMS.',
      'INVALID_ICS'
    );
  }

  return {
    calendar: parsed.calendar,
    timezones: parsed.timezones,
    events: parsed.events,
    fetchedAt: new Date().toISOString(),
    isEmpty: parsed.events.length === 0,
  };
}
