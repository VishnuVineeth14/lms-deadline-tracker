/**
 * Dependency-free RFC 5545 iCalendar (.ics) parser tailored for Moodle LMS exports.
 * Bundled locally inside the Chrome Extension (zero CDN or runtime dependencies).
 */

export class IcsParseError extends Error {
  constructor(message, code = 'INVALID_ICS') {
    super(message);
    this.name = 'IcsParseError';
    this.code = code;
  }
}

/**
 * Unfold RFC 5545 folded lines (CRLF/LF followed by a single space or horizontal tab).
 * @param {string} rawText
 * @returns {string[]}
 */
export function unfoldLines(rawText) {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const unfolded = [];

  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else if (line.length > 0) {
      unfolded.push(line);
    }
  }

  return unfolded;
}

/**
 * Unescape RFC 5545 TEXT property values.
 * @param {string} value
 * @returns {string}
 */
export function unescapeIcsText(value) {
  if (!value) return '';
  let result = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length) {
      const next = value[i + 1];
      if (next === 'n' || next === 'N') {
        result += '\n';
        i += 1;
      } else if (next === ',' || next === ';' || next === '\\') {
        result += next;
        i += 1;
      } else {
        result += next;
        i += 1;
      }
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * Parse a single unfolded content line into { name, params, value }.
 * Correctly respects quoted parameter values and colons inside quotes.
 * @param {string} line
 * @returns {{ name: string, params: Record<string, string>, value: string } | null}
 */
export function parseContentLine(line) {
  let inQuotes = false;
  let colonIndex = -1;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ':' && !inQuotes) {
      colonIndex = i;
      break;
    }
  }

  if (colonIndex === -1) return null;

  const left = line.slice(0, colonIndex);
  const value = line.slice(colonIndex + 1);

  const parts = [];
  let current = '';
  inQuotes = false;
  for (let i = 0; i < left.length; i += 1) {
    const ch = left[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === ';' && !inQuotes) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);

  const name = (parts[0] || '').trim().toUpperCase();
  if (!name) return null;

  /** @type {Record<string, string>} */
  const params = {};
  for (let i = 1; i < parts.length; i += 1) {
    const paramPart = parts[i];
    const eqIndex = paramPart.indexOf('=');
    if (eqIndex === -1) continue;
    const key = paramPart.slice(0, eqIndex).trim().toUpperCase();
    let val = paramPart.slice(eqIndex + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1);
    }
    params[key] = val;
  }

  return { name, params, value };
}

/**
 * Parse an ICS date property object preserving raw string and parameters.
 */
function buildDateField(parsed) {
  return {
    raw: parsed.value.trim(),
    params: { ...parsed.params },
  };
}

/**
 * Split a comma-separated ICS list while respecting escaped commas.
 * @param {string} raw
 * @returns {string[]}
 */
function splitEscapedList(raw) {
  if (!raw) return [];
  const items = [];
  let current = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      current += ch + raw[i + 1];
      i += 1;
    } else if (ch === ',') {
      const cleaned = unescapeIcsText(current).trim();
      if (cleaned) items.push(cleaned);
      current = '';
    } else {
      current += ch;
    }
  }
  const last = unescapeIcsText(current).trim();
  if (last) items.push(last);
  return items;
}

/**
 * Parse an RRULE string like "FREQ=WEEKLY;INTERVAL=1;COUNT=5" into an object.
 * @param {string} raw
 * @returns {Record<string, string>}
 */
export function parseRRule(raw) {
  /** @type {Record<string, string>} */
  const rule = {};
  if (!raw) return rule;
  for (const pair of raw.split(';')) {
    const eq = pair.indexOf('=');
    if (eq === -1) continue;
    const key = pair.slice(0, eq).trim().toUpperCase();
    const val = pair.slice(eq + 1).trim();
    if (key && val) rule[key] = val;
  }
  return rule;
}

/**
 * Parse a complete iCalendar (.ics) string.
 * @param {string} rawText
 * @returns {{
 *   calendar: Record<string, string>,
 *   timezones: Record<string, { tzid: string, standardOffset: string | null, daylightOffset: string | null }>,
 *   events: Array<Record<string, any>>
 * }}
 */
export function parseIcs(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new IcsParseError('The calendar response is empty.', 'EMPTY_RESPONSE');
  }

  const trimmedStart = rawText.trimStart().slice(0, 200).toLowerCase();
  if (trimmedStart.startsWith('<!doctype') || trimmedStart.startsWith('<html')) {
    throw new IcsParseError(
      'The LMS returned a web page instead of a calendar file. Check that your calendar export URL is valid and accessible.',
      'HTML_RESPONSE'
    );
  }

  const lines = unfoldLines(rawText);
  if (lines.length === 0) {
    throw new IcsParseError('The calendar response contains no readable lines.', 'INVALID_ICS');
  }

  let sawBeginCalendar = false;
  let sawEndCalendar = false;

  /** @type {string[]} */
  const stack = [];
  /** @type {Record<string, string>} */
  const calendar = {};
  /** @type {Record<string, { tzid: string, standardOffset: string | null, daylightOffset: string | null }>} */
  const timezones = {};
  /** @type {Array<Record<string, any>>} */
  const events = [];

  /** @type {Record<string, any> | null} */
  let currentEvent = null;
  /** @type {{ tzid: string, standardOffset: string | null, daylightOffset: string | null } | null} */
  let currentTz = null;
  let currentTzSub = null;

  for (const line of lines) {
    const parsed = parseContentLine(line);
    if (!parsed) continue;

    const { name, params, value } = parsed;

    if (name === 'BEGIN') {
      const block = value.trim().toUpperCase();
      stack.push(block);
      if (block === 'VCALENDAR') {
        sawBeginCalendar = true;
      } else if (block === 'VEVENT') {
        currentEvent = {
          uid: null,
          summary: '',
          description: '',
          dtstart: null,
          dtend: null,
          due: null,
          dtstamp: null,
          lastModified: null,
          url: null,
          location: '',
          organizer: '',
          categories: [],
          categoriesRaw: '',
          status: '',
          eventClass: '',
          sequence: 0,
          rrule: null,
          exdates: [],
          recurrenceId: null,
          extra: {},
        };
      } else if (block === 'VTIMEZONE') {
        currentTz = { tzid: '', standardOffset: null, daylightOffset: null };
      } else if (block === 'STANDARD' || block === 'DAYLIGHT') {
        currentTzSub = block;
      }
      continue;
    }

    if (name === 'END') {
      const block = value.trim().toUpperCase();
      if (block === 'VCALENDAR') {
        sawEndCalendar = true;
      } else if (block === 'VEVENT' && currentEvent) {
        events.push(currentEvent);
        currentEvent = null;
      } else if (block === 'VTIMEZONE' && currentTz) {
        if (currentTz.tzid) {
          timezones[currentTz.tzid] = currentTz;
        }
        currentTz = null;
      } else if (block === 'STANDARD' || block === 'DAYLIGHT') {
        currentTzSub = null;
      }
      stack.pop();
      continue;
    }

    const active = stack[stack.length - 1];

    if (active === 'VCALENDAR') {
      calendar[name] = unescapeIcsText(value).trim();
      continue;
    }

    if (currentTz && (active === 'VTIMEZONE' || active === 'STANDARD' || active === 'DAYLIGHT')) {
      if (active === 'VTIMEZONE' && name === 'TZID') {
        currentTz.tzid = unescapeIcsText(value).trim();
      } else if (currentTzSub === 'STANDARD' && name === 'TZOFFSETTO') {
        currentTz.standardOffset = value.trim();
      } else if (currentTzSub === 'DAYLIGHT' && name === 'TZOFFSETTO') {
        currentTz.daylightOffset = value.trim();
      }
      continue;
    }

    if (active === 'VEVENT' && currentEvent) {
      switch (name) {
        case 'UID':
          currentEvent.uid = unescapeIcsText(value).trim() || null;
          break;
        case 'SUMMARY':
          currentEvent.summary = unescapeIcsText(value).trim();
          break;
        case 'DESCRIPTION':
          currentEvent.description = unescapeIcsText(value).trim();
          break;
        case 'DTSTART':
          currentEvent.dtstart = buildDateField(parsed);
          break;
        case 'DTEND':
          currentEvent.dtend = buildDateField(parsed);
          break;
        case 'DUE':
          currentEvent.due = buildDateField(parsed);
          break;
        case 'DTSTAMP':
          currentEvent.dtstamp = buildDateField(parsed);
          break;
        case 'LAST-MODIFIED':
          currentEvent.lastModified = buildDateField(parsed);
          break;
        case 'URL':
          currentEvent.url = value.trim() || null;
          break;
        case 'LOCATION':
          currentEvent.location = unescapeIcsText(value).trim();
          break;
        case 'ORGANIZER':
          currentEvent.organizer = params.CN
            ? `${params.CN} (${value.replace(/^mailto:/i, '').trim()})`
            : value.replace(/^mailto:/i, '').trim();
          break;
        case 'CATEGORIES': {
          const rawCat = unescapeIcsText(value).trim();
          currentEvent.categoriesRaw = currentEvent.categoriesRaw
            ? `${currentEvent.categoriesRaw}, ${rawCat}`
            : rawCat;
          const items = splitEscapedList(value);
          currentEvent.categories.push(...items);
          break;
        }
        case 'STATUS':
          currentEvent.status = value.trim().toUpperCase();
          break;
        case 'CLASS':
          currentEvent.eventClass = value.trim().toUpperCase();
          break;
        case 'SEQUENCE':
          currentEvent.sequence = Number.parseInt(value.trim(), 10) || 0;
          break;
        case 'RRULE':
          currentEvent.rrule = parseRRule(value.trim());
          break;
        case 'EXDATE': {
          for (const part of value.split(',')) {
            const trimmed = part.trim();
            if (trimmed) {
              currentEvent.exdates.push({ raw: trimmed, params: { ...params } });
            }
          }
          break;
        }
        case 'RECURRENCE-ID':
          currentEvent.recurrenceId = buildDateField(parsed);
          break;
        default:
          if (name.startsWith('X-') || name === 'ATTENDEE' || name === 'TRANSP' || name === 'DURATION') {
            currentEvent.extra[name] = { raw: unescapeIcsText(value).trim(), params: { ...params } };
          }
          break;
      }
    }
  }

  if (!sawBeginCalendar || !sawEndCalendar) {
    throw new IcsParseError(
      'The calendar file is not a valid iCalendar (.ics) feed (missing VCALENDAR block).',
      'INVALID_ICS'
    );
  }

  return { calendar, timezones, events };
}
