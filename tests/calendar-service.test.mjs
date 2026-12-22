import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchAndParseCalendar, CalendarFetchError } from '../services/calendar-service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

const SAMPLE_URL =
  'https://lms.ssn.edu.in/calendar/export_execute.php?userid=101&authtoken=supersecret';

function makeResponse(body, { status = 200, contentType = 'text/calendar; charset=utf-8' } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? contentType : null) },
    text: async () => body,
  };
}

test('fetchAndParseCalendar returns parsed events for valid ICS response', async () => {
  const result = await fetchAndParseCalendar(SAMPLE_URL, {
    fetchImpl: async () => makeResponse(fixture('ssn-moodle-sample.ics')),
  });
  assert.equal(result.isEmpty, false);
  assert.equal(result.events.length, 6);
});

test('fetchAndParseCalendar marks valid empty calendar cleanly', async () => {
  const result = await fetchAndParseCalendar(SAMPLE_URL, {
    fetchImpl: async () => makeResponse(fixture('empty.ics')),
  });
  assert.equal(result.isEmpty, true);
  assert.equal(result.events.length, 0);
});

test('fetchAndParseCalendar classifies auth, expired, HTML redirect, and network errors without leaking tokens', async () => {
  await assert.rejects(
    () =>
      fetchAndParseCalendar(SAMPLE_URL, {
        fetchImpl: async () => makeResponse('Forbidden', { status: 403 }),
      }),
    (err) => err instanceof CalendarFetchError && err.code === 'AUTH_REQUIRED' && !err.message.includes('supersecret')
  );

  await assert.rejects(
    () =>
      fetchAndParseCalendar(SAMPLE_URL, {
        fetchImpl: async () => makeResponse('Not Found', { status: 404 }),
      }),
    (err) => err instanceof CalendarFetchError && err.code === 'EXPIRED_URL'
  );

  await assert.rejects(
    () =>
      fetchAndParseCalendar(SAMPLE_URL, {
        fetchImpl: async () =>
          makeResponse(fixture('invalid-html.html'), { contentType: 'text/html; charset=utf-8' }),
      }),
    (err) => err instanceof CalendarFetchError && err.code === 'AUTH_REQUIRED'
  );

  await assert.rejects(
    () =>
      fetchAndParseCalendar(SAMPLE_URL, {
        fetchImpl: async () => {
          throw new Error(`Request failed for ${SAMPLE_URL}`);
        },
      }),
    (err) =>
      err instanceof CalendarFetchError &&
      err.code === 'NETWORK_ERROR' &&
      !err.message.includes('supersecret')
  );

  await assert.rejects(
    () => fetchAndParseCalendar('https://other-site.example.com/calendar.ics'),
    (err) => err instanceof CalendarFetchError && err.code === 'INVALID_URL'
  );
});
