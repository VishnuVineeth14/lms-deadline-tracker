import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateCalendarUrl,
  extractAssignmentUrl,
  isTrustedLmsUrl,
  redactSensitiveUrl,
} from '../utils/link-extractor.js';

test('validateCalendarUrl accepts valid HTTPS SSN LMS export URL', () => {
  const res = validateCalendarUrl(
    'https://lms.ssn.edu.in/calendar/export_execute.php?userid=123&authtoken=secret'
  );
  assert.equal(res.valid, true);
  assert.ok(res.normalizedUrl.startsWith('https://lms.ssn.edu.in/'));
});

test('validateCalendarUrl rejects non-HTTPS, foreign domains, and non-calendar paths', () => {
  assert.equal(validateCalendarUrl('').valid, false);
  assert.equal(validateCalendarUrl('http://lms.ssn.edu.in/calendar/export.ics').valid, false);
  assert.equal(validateCalendarUrl('https://evil.example.com/calendar/export.ics').valid, false);
  assert.equal(validateCalendarUrl('https://lms.ssn.edu.in/login/index.php').valid, false);
  assert.equal(validateCalendarUrl('javascript:alert(1)').valid, false);
});

test('extractAssignmentUrl prefers URL field, then Moodle activity link in description', () => {
  assert.equal(
    extractAssignmentUrl({
      url: 'https://lms.ssn.edu.in/mod/quiz/view.php?id=2211',
      description: 'Other link https://lms.ssn.edu.in/course/view.php?id=5',
    }),
    'https://lms.ssn.edu.in/mod/quiz/view.php?id=2211'
  );

  assert.equal(
    extractAssignmentUrl({
      url: null,
      description:
        'Info https://lms.ssn.edu.in/course/view.php?id=5 and submit at https://lms.ssn.edu.in/mod/assign/view.php?id=9876&amp;action=editsubmission.',
    }),
    'https://lms.ssn.edu.in/mod/assign/view.php?id=9876&action=editsubmission'
  );
});

test('extractAssignmentUrl returns null when missing or untrusted (never fabricates URLs)', () => {
  assert.equal(extractAssignmentUrl({ url: null, description: '' }), null);
  assert.equal(
    extractAssignmentUrl({ url: 'https://external.example.com/mod/assign/view.php?id=1' }),
    null
  );
  assert.equal(isTrustedLmsUrl('javascript:alert(1)'), false);
  assert.equal(isTrustedLmsUrl('https://lms.ssn.edu.in/mod/assign/view.php?id=1'), true);
});

test('redactSensitiveUrl masks tokens and full export URLs', () => {
  const secret = 'https://lms.ssn.edu.in/calendar/export_execute.php?userid=42&authtoken=abc123def';
  const msg = `Fetch failed for ${secret}`;
  const redacted = redactSensitiveUrl(msg, secret);
  assert.equal(redacted.includes('abc123def'), false);
  assert.equal(redacted.includes('userid=42'), false);
  assert.ok(redacted.includes('[REDACTED_CALENDAR_URL]'));

  const tokenOnly = redactSensitiveUrl('Error at ?userid=99&authtoken=xyz999');
  assert.equal(tokenOnly.includes('xyz999'), false);
  assert.equal(tokenOnly.includes('99'), false);
});
