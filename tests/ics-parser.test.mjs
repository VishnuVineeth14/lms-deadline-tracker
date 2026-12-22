import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseIcs, unfoldLines, unescapeIcsText, IcsParseError } from '../utils/ics-parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('unfoldLines handles CRLF and folded continuation lines', () => {
  const raw = 'BEGIN:VCALENDAR\r\nSUMMARY:Line one\r\n  continued\r\n\ttabbed\r\nEND:VCALENDAR\r\n';
  assert.deepEqual(unfoldLines(raw), [
    'BEGIN:VCALENDAR',
    'SUMMARY:Line one continuedtabbed',
    'END:VCALENDAR',
  ]);
});

test('unescapeIcsText decodes escaped commas, semicolons, newlines, and backslashes', () => {
  assert.equal(unescapeIcsText('A\\, B\\; C\\nD\\\\E'), 'A, B; C\nD\\E');
});

test('parseIcs parses real SSN Moodle VEVENT format accurately', () => {
  const parsed = parseIcs(fixture('ssn-moodle-sample.ics'));
  assert.equal(parsed.calendar['X-WR-TIMEZONE'], 'Asia/Kolkata');
  assert.equal(parsed.events.length, 6);

  const first = parsed.events[0];
  assert.equal(first.uid, '43429@lms.ssn.edu.in');
  assert.equal(first.summary, 'Bakery Sales Analytics using Hadoop is due');
  assert.equal(first.description, '');
  assert.equal(first.dtstart.raw, '20261229T182900Z');
  assert.equal(first.dtend.raw, '20261229T182900Z');
  assert.equal(first.categoriesRaw, 'ICS1661-CP (TCP)-CSE-M.Tech-27');
  assert.equal(first.url, null);
});

test('parseIcs handles folded lines, escapes, TZID, VTIMEZONE, RRULE, and EXDATE', () => {
  const parsed = parseIcs(fixture('moodle-edge-cases.ics'));
  assert.ok(parsed.timezones['Custom/SSN+0530']);
  assert.equal(parsed.timezones['Custom/SSN+0530'].standardOffset, '+0530');

  const folded = parsed.events.find((e) => e.uid === 'edge-folded@lms.ssn.edu.in');
  assert.equal(folded.summary, 'Distributed Consensus Algorithm Assignment is due');
  assert.equal(folded.description, 'Part 1, Part 2; include diagrams.\nSubmit before 23:59\\IST.');
  assert.equal(folded.dtstart.params.TZID, 'Asia/Kolkata');
  assert.equal(folded.organizer, 'Dr. Test Faculty (faculty@example.edu)');

  const recurring = parsed.events.find((e) => e.uid === 'edge-recurring@lms.ssn.edu.in');
  assert.deepEqual(recurring.rrule, { FREQ: 'WEEKLY', INTERVAL: '1', COUNT: '4' });
  assert.equal(recurring.exdates.length, 1);
  assert.equal(recurring.exdates[0].raw, '20261229T180000Z');
});

test('parseIcs accepts valid empty calendar', () => {
  const parsed = parseIcs(fixture('empty.ics'));
  assert.deepEqual(parsed.events, []);
});

test('parseIcs throws typed error for HTML login page and malformed feeds', () => {
  assert.throws(
    () => parseIcs(fixture('invalid-html.html')),
    (err) => err instanceof IcsParseError && err.code === 'HTML_RESPONSE'
  );
  assert.throws(
    () => parseIcs('not an ics file at all'),
    (err) => err instanceof IcsParseError && err.code === 'INVALID_ICS'
  );
  assert.throws(
    () => parseIcs('   '),
    (err) => err instanceof IcsParseError && err.code === 'EMPTY_RESPONSE'
  );
});
