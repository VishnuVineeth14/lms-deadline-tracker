/**
 * Assignment detection, normalization, filtering, sorting, and dashboard statistics.
 * Designed around real SSN Moodle LMS ICS exports (e.g., "SUMMARY:... is due",
 * UTC DTSTART === DTEND, course code in CATEGORIES, optional URL/DESCRIPTION).
 */

import { parseIcsDate, expandRRule, isSameLocalDay } from '../utils/date-utils.js';
import { extractAssignmentUrl } from '../utils/link-extractor.js';

const URGENT_WINDOW_MS = 6 * 60 * 60 * 1000; // <= 6 hours: red
const APPROACHING_WINDOW_MS = 24 * 60 * 60 * 1000; // <= 24 hours: orange

const DUE_SUFFIX_RE = /\s+(?:is\s+due|closes?|submission\s+due|due\s+date)\s*$/i;
const STRONG_ASSIGNMENT_SUMMARY_RE = /\b(is\s+due|assignment|submission|submit|deliverable|project\s+due|lab\s+.*due|quiz\s+closes|workshop\s+.*due|homework)\b/i;
const ASSIGNMENT_KEYWORD_RE = /\b(assignment|submission|homework|lab\s+report|lab\s+exercise|mini\s*project|project|case\s+study|report|quiz|worksheet|problem\s+set|tutorial\s+sheet|assessment|task|deliverable)\b/i;
const ASSIGNMENT_DESC_RE = /\b(submit|submission|due\s+date|assignment|upload\s+your|lms\.ssn\.edu\.in\/mod\/(assign|quiz|workshop))\b/i;
const MOODLE_MODULE_URL_RE = /\/mod\/(assign|quiz|workshop|turnitin)\/view\.php/i;
const WINDOW_CLOSE_CUE_RE = /\b(closes?|available\s+until|submission\s+window|open\s+until|quiz\s+closes)\b/i;
const NON_ASSIGNMENT_RE = /\b(holiday|vacation|leave|festival|pongal|diwali|christmas|independence\s+day|republic\s+day|orientation|inauguration|faculty\s+meeting|staff\s+meeting|lecture|class\s+schedule|webinar|seminar|birthday|sports\s+day|cultural|symposium)\b/i;

/**
 * Simple deterministic string hash for fallback IDs and source change detection.
 * @param {string} input
 * @returns {string}
 */
function shortHash(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Decide whether a parsed VEVENT represents an assignment/deadline worth tracking.
 * Avoids treating holidays, lectures, or generic campus events as assignments.
 * @param {Record<string, any>} event
 * @param {string | null} extractedUrl
 * @returns {boolean}
 */
export function isAssignmentEvent(event, extractedUrl = null) {
  if (!event) return false;
  if (event.status === 'CANCELLED') return false;

  const summary = (event.summary || '').trim();
  const description = (event.description || '').trim();
  const categories = (event.categoriesRaw || '').trim();

  // Direct Moodle assignment/quiz/workshop link is a strong positive signal.
  if (extractedUrl && MOODLE_MODULE_URL_RE.test(extractedUrl)) {
    return true;
  }

  // Moodle assignment exports classically end with "is due" (verified on lms.ssn.edu.in).
  if (STRONG_ASSIGNMENT_SUMMARY_RE.test(summary)) {
    return true;
  }

  // Exclude clearly non-assignment events unless they carried a strong cue above.
  if (NON_ASSIGNMENT_RE.test(summary) && !ASSIGNMENT_DESC_RE.test(description)) {
    return false;
  }

  // Explicit assignment cues in description.
  if (ASSIGNMENT_DESC_RE.test(description)) {
    return true;
  }

  // Course-scoped event with assignment-like keyword in summary.
  if (ASSIGNMENT_KEYWORD_RE.test(summary) && (categories || description)) {
    return true;
  }

  return false;
}

/**
 * Clean a Moodle summary into a readable assignment title without fabricating data.
 * Example: "Bakery Sales Analytics using Hadoop is due" -> "Bakery Sales Analytics using Hadoop"
 * @param {string} rawSummary
 * @returns {{ title: string, missingTitle: boolean }}
 */
export function extractTitle(rawSummary) {
  const trimmed = (rawSummary || '').trim();
  if (!trimmed) {
    return { title: 'Untitled Assignment', missingTitle: true };
  }
  const cleaned = trimmed.replace(DUE_SUFFIX_RE, '').trim();
  return {
    title: cleaned || trimmed,
    missingTitle: false,
  };
}

/**
 * Extract the course name from Moodle event metadata.
 * SSN Moodle stores the full course identifier in CATEGORIES
 * (e.g., "ICS1661-CP (TCP)-CSE-M.Tech-27").
 * Returns null if missing — never invents a course name.
 * @param {Record<string, any>} event
 * @returns {string | null}
 */
export function extractCourseName(event) {
  if (Array.isArray(event.categories) && event.categories.length > 0) {
    const first = event.categories.find((c) => c && c.trim());
    if (first) return first.trim();
  }
  if (event.categoriesRaw && event.categoriesRaw.trim()) {
    return event.categoriesRaw.trim();
  }
  return null;
}

/**
 * Identify the correct submission deadline field from a Moodle VEVENT.
 * - Prefers DUE if present.
 * - If DTSTART === DTEND (standard Moodle "is due" event), uses DTSTART.
 * - If DTSTART < DTEND and the event describes an open->close window, uses DTEND.
 * - Falls back gracefully when one field is missing.
 *
 * @param {Record<string, any>} event
 * @param {{ timezones?: Record<string, any>, defaultTimezone?: string }} dateOptions
 * @returns {{
 *   iso: string,
 *   dateOnly: string | null,
 *   isAllDay: boolean,
 *   sourceTz: string | null,
 *   sourceField: 'DUE' | 'DTSTART' | 'DTEND',
 *   warning: string | null
 * } | null}
 */
export function resolveDeadline(event, dateOptions = {}) {
  const dueParsed = parseIcsDate(event.due, dateOptions);
  if (dueParsed) {
    return { ...dueParsed, sourceField: 'DUE' };
  }

  const startParsed = parseIcsDate(event.dtstart, dateOptions);
  const endParsed = parseIcsDate(event.dtend, dateOptions);

  if (!startParsed && !endParsed) return null;
  if (startParsed && !endParsed) return { ...startParsed, sourceField: 'DTSTART' };
  if (!startParsed && endParsed) return { ...endParsed, sourceField: 'DTEND' };

  // Both DTSTART and DTEND exist.
  const startMs = new Date(startParsed.iso).getTime();
  const endMs = new Date(endParsed.iso).getTime();

  if (endMs <= startMs) {
    return { ...startParsed, sourceField: 'DTSTART' };
  }

  // All-day Moodle events often set DTEND to the following day (exclusive per RFC 5545).
  if (startParsed.isAllDay && endParsed.isAllDay) {
    return { ...startParsed, sourceField: 'DTSTART' };
  }

  const combinedText = `${event.summary || ''} ${event.description || ''}`;
  if (WINDOW_CLOSE_CUE_RE.test(combinedText)) {
    return { ...endParsed, sourceField: 'DTEND' };
  }

  // For positive-duration assignment events with no explicit "closes" cue,
  // DTEND typically marks the end of the submission window; preserve warning note.
  return { ...endParsed, sourceField: 'DTEND' };
}

/**
 * Convert parsed calendar data into normalized assignment records.
 * Preserves completion state and firstSeenAt for matching existing records.
 *
 * @param {{ calendar?: Record<string, string>, timezones?: Record<string, any>, events: Array<Record<string, any>> }} parsedCalendar
 * @param {{ existingAssignments?: Array<Record<string, any>>, now?: Date }} [options]
 * @returns {{
 *   assignments: Array<Record<string, any>>,
 *   stats: { totalEventsParsed: number, assignmentsDetected: number, nonAssignmentsSkipped: number }
 * }}
 */
export function buildAssignmentsFromCalendar(parsedCalendar, options = {}) {
  const events = Array.isArray(parsedCalendar?.events) ? parsedCalendar.events : [];
  const timezones = parsedCalendar?.timezones || {};
  const defaultTimezone = parsedCalendar?.calendar?.['X-WR-TIMEZONE'] || undefined;
  const now = options.now || new Date();
  const nowIso = now.toISOString();

  const existingById = new Map();
  for (const prev of options.existingAssignments || []) {
    if (prev && prev.id) existingById.set(prev.id, prev);
  }

  const dateOptions = { timezones, defaultTimezone };
  const byId = new Map();
  let nonAssignmentsSkipped = 0;

  for (const event of events) {
    const extractedUrl = extractAssignmentUrl(event);
    if (!isAssignmentEvent(event, extractedUrl)) {
      nonAssignmentsSkipped += 1;
      continue;
    }

    const { title, missingTitle } = extractTitle(event.summary);
    const courseName = extractCourseName(event);
    const deadline = resolveDeadline(event, dateOptions);

    const exdateIsos = (event.exdates || [])
      .map((ex) => parseIcsDate(ex, dateOptions)?.iso)
      .filter(Boolean);

    const occurrenceIsos =
      deadline && event.rrule
        ? expandRRule(deadline.iso, event.rrule, exdateIsos, { now })
        : [deadline?.iso || null];

    const baseUid = (event.uid || '').trim() ||
      `local-${shortHash(`${event.summary}|${event.categoriesRaw}|${deadline?.iso || 'none'}`)}`;

    for (const occIso of occurrenceIsos) {
      const isRecurringInstance = Boolean(event.rrule && occurrenceIsos.length > 1 && occIso);
      const id = isRecurringInstance ? `${baseUid}::${occIso}` : baseUid;

      const deadlineVersion = `${occIso || 'none'}|${deadline?.isAllDay ? 'allday' : 'timed'}`;
      const previous = existingById.get(id);

      const record = {
        id,
        uid: event.uid || null,
        title,
        rawSummary: event.summary || '',
        missingTitle,
        courseName,
        description: event.description || '',
        dueDateIso: occIso,
        dateOnly: deadline?.dateOnly || null,
        isAllDay: Boolean(deadline?.isAllDay),
        deadlineSource: deadline?.sourceField || null,
        sourceTz: deadline?.sourceTz || null,
        deadlineWarning: deadline?.warning || null,
        deadlineVersion,
        url: extractedUrl,
        location: event.location || '',
        status: previous?.status === 'completed' ? 'completed' : 'pending',
        completedAt: previous?.status === 'completed' ? previous.completedAt || null : null,
        firstSeenAt: previous?.firstSeenAt || nowIso,
        lastUpdatedAt: nowIso,
        lastModifiedSource: event.lastModified?.raw || null,
        sequence: event.sequence || 0,
        isRecurring: Boolean(event.rrule),
        sourceHash: shortHash(`${title}|${courseName || ''}|${deadlineVersion}|${extractedUrl || ''}`),
      };

      // Deduplicate by ID inside the same feed, preferring higher SEQUENCE or newer LAST-MODIFIED.
      const existingInBatch = byId.get(id);
      if (existingInBatch) {
        const takeNew =
          record.sequence > existingInBatch.sequence ||
          (record.lastModifiedSource &&
            existingInBatch.lastModifiedSource &&
            record.lastModifiedSource > existingInBatch.lastModifiedSource);
        if (!takeNew) continue;
      }

      byId.set(id, record);
    }
  }

  const assignments = sortAssignments(Array.from(byId.values()), now);
  const delta = computeAssignmentDelta(options.existingAssignments || [], assignments);

  return {
    assignments,
    delta,
    stats: {
      totalEventsParsed: events.length,
      assignmentsDetected: assignments.length,
      nonAssignmentsSkipped,
    },
  };
}

/**
 * Compute newly added, updated, deadline-changed, and deleted assignments across syncs.
 * @param {Array<Record<string, any>>} previousAssignments
 * @param {Array<Record<string, any>>} nextAssignments
 */
export function computeAssignmentDelta(previousAssignments, nextAssignments) {
  const prevMap = new Map();
  for (const item of previousAssignments || []) {
    if (item && item.id) prevMap.set(item.id, item);
  }
  const nextIds = new Set();

  let added = 0;
  let updated = 0;
  let deadlineChanged = 0;
  const addedIds = [];
  const updatedIds = [];
  const deadlineChangedIds = [];
  const deletedIds = [];

  for (const next of nextAssignments || []) {
    nextIds.add(next.id);
    const prev = prevMap.get(next.id);
    if (!prev) {
      added += 1;
      addedIds.push(next.id);
      continue;
    }

    const dlChanged = prev.deadlineVersion !== next.deadlineVersion;
    const contentChanged = prev.sourceHash !== next.sourceHash;
    if (dlChanged) {
      deadlineChanged += 1;
      deadlineChangedIds.push(next.id);
    }
    if (dlChanged || contentChanged) {
      updated += 1;
      updatedIds.push(next.id);
    }
  }

  let deleted = 0;
  for (const [id] of prevMap.entries()) {
    if (!nextIds.has(id)) {
      deleted += 1;
      deletedIds.push(id);
    }
  }

  return {
    added,
    updated,
    deleted,
    deadlineChanged,
    addedIds,
    updatedIds,
    deadlineChangedIds,
    deletedIds,
  };
}

/**
 * Update an assignment's completion status without mutating the input array.
 * @param {Array<Record<string, any>>} assignments
 * @param {string} assignmentId
 * @param {'completed' | 'pending'} targetStatus
 * @param {Date} [now]
 */
export function setAssignmentStatus(assignments, assignmentId, targetStatus, now = new Date()) {
  let found = false;
  const updated = (assignments || []).map((item) => {
    if (item.id !== assignmentId) return item;
    found = true;
    if (targetStatus === 'completed') {
      return {
        ...item,
        status: 'completed',
        completedAt: now.toISOString(),
        lastUpdatedAt: now.toISOString(),
      };
    }
    return {
      ...item,
      status: 'pending',
      completedAt: null,
      lastUpdatedAt: now.toISOString(),
    };
  });

  return {
    found,
    assignments: sortAssignments(updated, now),
  };
}

/**
 * Determine the visual urgency indicator category for an assignment card.
 * - 'completed'  -> Green
 * - 'overdue'    -> Red
 * - 'urgent'     -> Red (<= 6 hours remaining)
 * - 'approaching'-> Orange (<= 24 hours remaining)
 * - 'upcoming'   -> Blue (> 24 hours or no deadline)
 *
 * @param {Record<string, any>} assignment
 * @param {Date} [now]
 * @returns {'completed' | 'overdue' | 'urgent' | 'approaching' | 'upcoming'}
 */
export function getUrgencyLevel(assignment, now = new Date()) {
  if (assignment.status === 'completed') return 'completed';
  if (!assignment.dueDateIso) return 'upcoming';

  const dueMs = new Date(assignment.dueDateIso).getTime();
  if (Number.isNaN(dueMs)) return 'upcoming';

  const diffMs = dueMs - now.getTime();
  if (diffMs < 0) return 'overdue';
  if (diffMs <= URGENT_WINDOW_MS) return 'urgent';
  if (diffMs <= APPROACHING_WINDOW_MS) return 'approaching';
  return 'upcoming';
}

/**
 * Sort assignments by nearest deadline (missing deadlines at bottom, completed after active).
 * @param {Array<Record<string, any>>} assignments
 * @param {Date} [now]
 */
export function sortAssignments(assignments, now = new Date()) {
  return [...assignments].sort((a, b) => {
    const aDone = a.status === 'completed';
    const bDone = b.status === 'completed';
    if (aDone !== bDone) return aDone ? 1 : -1;

    const aTime = a.dueDateIso ? new Date(a.dueDateIso).getTime() : Number.POSITIVE_INFINITY;
    const bTime = b.dueDateIso ? new Date(b.dueDateIso).getTime() : Number.POSITIVE_INFINITY;

    if (aTime !== bTime) {
      // Keep overdue items ordered chronologically (oldest overdue first or nearest first).
      return aTime - bTime;
    }
    return (a.title || '').localeCompare(b.title || '');
  });
}

/**
 * Compute summary counts for the dashboard.
 * @param {Array<Record<string, any>>} assignments
 * @param {Date} [now]
 */
export function computeDashboardStats(assignments, now = new Date()) {
  const nowMs = now.getTime();
  let pending = 0;
  let dueToday = 0;
  let completed = 0;
  let overdue = 0;
  let upcoming = 0;

  for (const item of assignments) {
    if (item.status === 'completed') {
      completed += 1;
      continue;
    }
    pending += 1;

    if (!item.dueDateIso) {
      upcoming += 1;
      continue;
    }

    const dueMs = new Date(item.dueDateIso).getTime();
    if (Number.isNaN(dueMs)) {
      upcoming += 1;
      continue;
    }

    if (dueMs < nowMs) {
      overdue += 1;
    } else {
      upcoming += 1;
      if (isSameLocalDay(dueMs, now)) {
        dueToday += 1;
      }
    }
  }

  return {
    total: assignments.length,
    pending,
    dueToday,
    completed,
    overdue,
    upcoming,
  };
}

/**
 * Return unique sorted course names present in assignments (for the course filter dropdown).
 * @param {Array<Record<string, any>>} assignments
 * @returns {string[]}
 */
export function getUniqueCourses(assignments) {
  const courses = new Set();
  for (const item of assignments || []) {
    if (item?.courseName && item.courseName.trim()) {
      courses.add(item.courseName.trim());
    }
  }
  return Array.from(courses).sort((a, b) => a.localeCompare(b));
}

/**
 * Filter assignments by dashboard tab.
 * @param {Array<Record<string, any>>} assignments
 * @param {'all' | 'pending' | 'completed' | 'overdue'} filter
 * @param {Date} [now]
 */
export function filterAssignments(assignments, filter = 'all', now = new Date()) {
  const nowMs = now.getTime();
  const sorted = sortAssignments(assignments, now);

  switch (filter) {
    case 'pending':
      return sorted.filter((a) => a.status !== 'completed');
    case 'completed':
      return sorted.filter((a) => a.status === 'completed');
    case 'overdue':
      return sorted.filter(
        (a) => a.status !== 'completed' && a.dueDateIso && new Date(a.dueDateIso).getTime() < nowMs
      );
    case 'all':
    default:
      return sorted;
  }
}

/**
 * Apply combined dashboard filters: status tab, search query, course, and deadline window.
 * Always returns results sorted by nearest deadline.
 *
 * @param {Array<Record<string, any>>} assignments
 * @param {{
 *   status?: 'all' | 'pending' | 'completed' | 'overdue',
 *   query?: string,
 *   course?: string,
 *   deadline?: 'all' | 'today' | '24h' | '7d' | 'overdue',
 * }} [criteria]
 * @param {Date} [now]
 */
export function queryAssignments(assignments, criteria = {}, now = new Date()) {
  const nowMs = now.getTime();
  const query = (criteria.query || '').trim().toLowerCase();
  const course = criteria.course || 'all';
  const deadline = criteria.deadline || 'all';

  let list = filterAssignments(assignments, criteria.status || 'all', now);

  if (query) {
    list = list.filter((item) => {
      const hayTitle = (item.title || '').toLowerCase();
      const hayCourse = (item.courseName || '').toLowerCase();
      const hayDesc = (item.description || '').toLowerCase();
      return hayTitle.includes(query) || hayCourse.includes(query) || hayDesc.includes(query);
    });
  }

  if (course !== 'all') {
    if (course === '__unspecified__') {
      list = list.filter((item) => !item.courseName || !item.courseName.trim());
    } else {
      list = list.filter((item) => (item.courseName || '').trim() === course);
    }
  }

  if (deadline !== 'all') {
    const dayMs = 24 * 60 * 60 * 1000;
    const weekMs = 7 * dayMs;
    list = list.filter((item) => {
      if (!item.dueDateIso) return false;
      const dueMs = new Date(item.dueDateIso).getTime();
      if (Number.isNaN(dueMs)) return false;
      const diff = dueMs - nowMs;

      switch (deadline) {
        case 'today':
          return diff >= 0 && isSameLocalDay(dueMs, now);
        case '24h':
          return diff >= 0 && diff <= dayMs;
        case '7d':
          return diff >= 0 && diff <= weekMs;
        case 'overdue':
          return diff < 0 && item.status !== 'completed';
        default:
          return true;
      }
    });
  }

  return sortAssignments(list, now);
}
