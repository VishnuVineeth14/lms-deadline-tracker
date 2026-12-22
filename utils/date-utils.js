/**
 * Date, timezone, recurrence, and countdown helpers for ICS calendar events.
 */

const TZ_ALIASES = {
  'INDIA STANDARD TIME': 'Asia/Kolkata',
  'IST': 'Asia/Kolkata',
  'UTC': 'UTC',
  'GMT': 'UTC',
  'COORDINATED UNIVERSAL TIME': 'UTC',
};

const DATE_ONLY_RE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i;
const OFFSET_RE = /^([+-])(\d{2}):?(\d{2})$/;

/**
 * Parse a "+0530" / "-0400" / "+05:30" offset string into minutes from UTC.
 * @param {string | null | undefined} offsetStr
 * @returns {number | null}
 */
export function parseUtcOffsetMinutes(offsetStr) {
  if (!offsetStr) return null;
  const match = OFFSET_RE.exec(offsetStr.trim());
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const hours = Number.parseInt(match[2], 10);
  const mins = Number.parseInt(match[3], 10);
  return sign * (hours * 60 + mins);
}

/**
 * Normalize a TZID string to a valid IANA timezone name when possible.
 * @param {string | undefined} tzid
 * @returns {string | null}
 */
function resolveIanaTimezone(tzid) {
  if (!tzid) return null;
  const cleaned = tzid.trim().replace(/^\/?freeassociation\.sourceforge\.net\/Tzfile\//i, '');
  const upper = cleaned.toUpperCase();
  const candidate = TZ_ALIASES[upper] || cleaned;

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return null;
  }
}

/**
 * Convert a wall-clock date in a specific IANA timezone to a UTC Date instance.
 */
function wallTimeToUtcDate(year, month, day, hour, minute, second, timeZone) {
  const approxUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(new Date(approxUtcMs));
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = Number.parseInt(part.value, 10);
  }
  const asUtcInTz = Date.UTC(map.year, map.month - 1, map.day, map.hour, map.minute, map.second);
  const offsetMs = asUtcInTz - approxUtcMs;
  return new Date(approxUtcMs - offsetMs);
}

/**
 * Parse an ICS date field object ({ raw, params }) into a normalized deadline descriptor.
 *
 * @param {{ raw: string, params?: Record<string, string> } | null | undefined} field
 * @param {{ timezones?: Record<string, { standardOffset: string | null, daylightOffset: string | null }>, defaultTimezone?: string }} [options]
 * @returns {{
 *   iso: string,
 *   dateOnly: string | null,
 *   isAllDay: boolean,
 *   sourceTz: string | null,
 *   warning: string | null
 * } | null}
 */
export function parseIcsDate(field, options = {}) {
  if (!field || !field.raw) return null;
  const raw = field.raw.trim();
  const params = field.params || {};
  const isValueDate = (params.VALUE || '').toUpperCase() === 'DATE';

  // All-day date: YYYYMMDD
  const dateOnlyMatch = DATE_ONLY_RE.exec(raw);
  if (dateOnlyMatch || isValueDate) {
    const m = dateOnlyMatch || /^(\d{4})(\d{2})(\d{2})/.exec(raw);
    if (!m) return null;
    const year = Number.parseInt(m[1], 10);
    const month = Number.parseInt(m[2], 10);
    const day = Number.parseInt(m[3], 10);
    // Use end of local day (23:59:00) so an all-day assignment due today is not marked overdue at 9 AM.
    const localEnd = new Date(year, month - 1, day, 23, 59, 0, 0);
    const dateOnly = `${m[1]}-${m[2]}-${m[3]}`;
    return {
      iso: localEnd.toISOString(),
      dateOnly,
      isAllDay: true,
      sourceTz: null,
      warning: null,
    };
  }

  // Date-time: YYYYMMDDTHHMMSS[Z]
  const dtMatch = DATE_TIME_RE.exec(raw);
  if (!dtMatch) return null;

  const year = Number.parseInt(dtMatch[1], 10);
  const month = Number.parseInt(dtMatch[2], 10);
  const day = Number.parseInt(dtMatch[3], 10);
  const hour = Number.parseInt(dtMatch[4], 10);
  const minute = Number.parseInt(dtMatch[5], 10);
  const second = Number.parseInt(dtMatch[6], 10);
  const isUtc = Boolean(dtMatch[7]);

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  if (isUtc) {
    const d = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    return { iso: d.toISOString(), dateOnly: null, isAllDay: false, sourceTz: 'UTC', warning: null };
  }

  const rawTzid = params.TZID || options.defaultTimezone || null;
  if (rawTzid) {
    const iana = resolveIanaTimezone(rawTzid);
    if (iana) {
      const d = wallTimeToUtcDate(year, month, day, hour, minute, second, iana);
      return { iso: d.toISOString(), dateOnly: null, isAllDay: false, sourceTz: iana, warning: null };
    }

    const tzDef = options.timezones?.[rawTzid];
    const offsetMin = parseUtcOffsetMinutes(tzDef?.standardOffset || tzDef?.daylightOffset);
    if (offsetMin !== null) {
      const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMin * 60_000;
      return {
        iso: new Date(utcMs).toISOString(),
        dateOnly: null,
        isAllDay: false,
        sourceTz: rawTzid,
        warning: null,
      };
    }

    // Fallback to local time but note the unrecognized TZID
    const localFallback = new Date(year, month - 1, day, hour, minute, second);
    return {
      iso: localFallback.toISOString(),
      dateOnly: null,
      isAllDay: false,
      sourceTz: rawTzid,
      warning: `Unrecognized timezone "${rawTzid}"; interpreted in local time.`,
    };
  }

  // Floating local timestamp
  const floating = new Date(year, month - 1, day, hour, minute, second);
  return {
    iso: floating.toISOString(),
    dateOnly: null,
    isAllDay: false,
    sourceTz: 'LOCAL',
    warning: null,
  };
}

/**
 * Expand basic RRULE occurrences within a safe bounded window.
 * Prevents infinite loops while catching recurring assignment deadlines.
 *
 * @param {string} baseIso
 * @param {Record<string, string>} rrule
 * @param {string[]} excludedIsos
 * @param {{ now?: Date, lookbackDays?: number, lookaheadDays?: number, maxOccurrences?: number }} [options]
 * @returns {string[]}
 */
export function expandRRule(baseIso, rrule, excludedIsos = [], options = {}) {
  const freq = (rrule?.FREQ || '').toUpperCase();
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) {
    return [baseIso];
  }

  const now = options.now || new Date();
  const lookbackMs = (options.lookbackDays ?? 14) * 86_400_000;
  const lookaheadMs = (options.lookaheadDays ?? 90) * 86_400_000;
  const minTime = now.getTime() - lookbackMs;
  const maxTime = now.getTime() + lookaheadMs;
  const maxOccurrences = options.maxOccurrences ?? 24;

  const interval = Math.max(1, Number.parseInt(rrule.INTERVAL || '1', 10) || 1);
  const countLimit = rrule.COUNT ? Number.parseInt(rrule.COUNT, 10) : Number.POSITIVE_INFINITY;
  const untilDate = rrule.UNTIL ? parseIcsDate({ raw: rrule.UNTIL }) : null;
  const untilMs = untilDate ? new Date(untilDate.iso).getTime() : Number.POSITIVE_INFINITY;

  const excludedSet = new Set(excludedIsos.map((iso) => new Date(iso).getTime()));
  const cursor = new Date(baseIso);
  const results = [];

  let generated = 0;
  let safety = 0;

  while (generated < countLimit && results.length < maxOccurrences && safety < 500) {
    safety += 1;
    const ms = cursor.getTime();
    if (ms > untilMs || ms > maxTime) break;

    generated += 1;
    if (ms >= minTime && !excludedSet.has(ms)) {
      results.push(new Date(ms).toISOString());
    }

    if (freq === 'DAILY') {
      cursor.setUTCDate(cursor.getUTCDate() + interval);
    } else if (freq === 'WEEKLY') {
      cursor.setUTCDate(cursor.getUTCDate() + 7 * interval);
    } else if (freq === 'MONTHLY') {
      cursor.setUTCMonth(cursor.getUTCMonth() + interval);
    } else if (freq === 'YEARLY') {
      cursor.setUTCFullYear(cursor.getUTCFullYear() + interval);
    }
  }

  return results.length > 0 ? results : [baseIso];
}

/**
 * Format a due date nicely for display in the user's local timezone.
 * @param {string | null} iso
 * @param {boolean} [isAllDay]
 * @returns {string}
 */
export function formatDueDate(iso, isAllDay = false) {
  if (!iso) return 'No deadline specified';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Invalid date';

  if (isAllDay) {
    const dayStr = new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
    return `${dayStr} (All day)`;
  }

  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/**
 * Format remaining time relative to `now` (e.g., "Due in 4h 20m", "Overdue by 2d 3h").
 * @param {string | null} iso
 * @param {Date} [now]
 * @returns {string}
 */
export function formatRemainingTime(iso, now = new Date()) {
  if (!iso) return 'Deadline missing';
  const dueMs = new Date(iso).getTime();
  if (Number.isNaN(dueMs)) return 'Invalid date';

  const diffMs = dueMs - now.getTime();
  const isOverdue = diffMs < 0;
  const totalMinutes = Math.max(1, Math.round(Math.abs(diffMs) / 60_000));

  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  let parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 && parts.length < 2) parts.push(`${hours}h`);
  if (days === 0 && minutes > 0 && parts.length < 2) parts.push(`${minutes}m`);
  if (parts.length === 0) parts.push('<1m');

  const duration = parts.join(' ');
  return isOverdue ? `Overdue by ${duration}` : `Due in ${duration}`;
}

/**
 * Check if two dates fall on the same local calendar day.
 * @param {Date | string} a
 * @param {Date | string} b
 * @returns {boolean}
 */
export function isSameLocalDay(a, b) {
  const da = a instanceof Date ? a : new Date(a);
  const db = b instanceof Date ? b : new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

/**
 * Format a sync timestamp for Settings & Dashboard headers.
 * @param {string | null} iso
 * @returns {string}
 */
export function formatSyncTimestamp(iso) {
  if (!iso) return 'Never synced';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never synced';
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}
