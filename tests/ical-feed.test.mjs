import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFeedUrl, parseCalendar, fetchCalendar } from '../extension/lib/ical-feed.js';

const now = Date.parse('2026-03-06T12:00:00Z');
const calendar = (...components) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Synthetic//EN', ...components, 'END:VCALENDAR'].join('\r\n');
const event = (...properties) => ['BEGIN:VEVENT', ...properties, 'END:VEVENT'].join('\r\n');

test('normalizes webcal and rejects credentials, insecure, or local URLs', () => {
  assert.equal(normalizeFeedUrl(' webcal://FEEDS.example:443/path?q=secret#ignored '), 'https://feeds.example/path?q=secret');
  for (const url of ['http://example.test', 'javascript:alert(1)', 'https://a:secret@feeds.example', 'https://localhost', 'https://127.1', 'https://[::1]', 'https://calendar.office.local']) {
    assert.throws(() => normalizeFeedUrl(url), { message: 'invalid-url' });
  }
});

test('fetches HTTPS without ambient identity or redirects', async () => {
  let request;
  const events = await fetchCalendar('https://feeds.example/private', {
    now: () => now,
    fetchFeed: async (url, options) => {
      request = { url, options };
      return new Response(calendar());
    },
  });
  assert.deepEqual(events, []);
  assert.equal(request.url, 'https://feeds.example/private');
  assert.equal(request.options.credentials, 'omit');
  assert.equal(request.options.referrerPolicy, 'no-referrer');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.cache, 'no-store');
});

test('bounds streamed bytes and time and surfaces only safe errors', async () => {
  let canceled = false;
  const largeBody = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
    cancel() { canceled = true; },
  });
  await assert.rejects(fetchCalendar('https://feeds.example/private', { fetchFeed: async () => new Response(largeBody) }), { message: 'invalid-feed' });
  assert.equal(canceled, true);
  const neverEnds = new ReadableStream({ start() {} });
  await assert.rejects(fetchCalendar('https://feeds.example/private', {
    timeoutMs: 10, fetchFeed: async () => new Response(neverEnds),
  }), { message: 'feed-unavailable' });
  await assert.rejects(fetchCalendar('https://feeds.example/private', {
    fetchFeed: async () => { throw new Error('private token'); },
  }), { message: 'feed-unavailable' });
});

test('accepts empty calendars, rejects malformed and unclosed components', async () => {
  assert.deepEqual(await parseCalendar(calendar(), now), []);
  for (const malformed of ['<!doctype html>', 'BEGIN:VCALENDAR\r\nVERSION:2.0', calendar('BEGIN:VEVENT'), calendar(event('UID:x', 'DTSTART:never'))]) {
    await assert.rejects(parseCalendar(malformed, now), { message: 'invalid-feed' });
  }
});

test('keeps only upcoming timed events, including events less than ten minutes away', async () => {
  const events = await parseCalendar(calendar(
    event('UID:close', 'DTSTART:20260306T120500Z', 'SUMMARY:<b>Plain text</b>'),
    event('UID:past', 'DTSTART:20260306T110000Z'),
    event('UID:all-day', 'DTSTART;VALUE=DATE:20260307'),
    event('UID:far', 'DTSTART:20260326T140000Z'),
    event('UID:canceled', 'DTSTART:20260307T150000Z', 'STATUS:CANCELLED'),
  ), now);
  assert.deepEqual(events.map(({ title, startsAt }) => [title, startsAt]), [['<b>Plain text</b>', now + 300000]]);
});

test('keeps recent starts during refresh for matching existing delayed alarms', async () => {
  const feed = calendar(
    event('UID:recent', 'DTSTART:20260306T115500Z', 'SUMMARY:Recent'),
    event('UID:old', 'DTSTART:20260306T113000Z', 'SUMMARY:Old'),
    event('UID:canceled', 'DTSTART:20260306T115500Z', 'STATUS:CANCELLED'),
  );
  assert.deepEqual(await parseCalendar(feed, now), []);
  assert.deepEqual((await parseCalendar(feed, now, 15 * 60e3)).map(({ title }) => title), ['Recent']);
});

test('recurrence preserves wall time through DST, applies EXDATE and moves detached exceptions', async () => {
  const series = event('UID:daily', 'DTSTART;TZID=America/New_York:20260307T090000', 'RRULE:FREQ=DAILY;COUNT=4',
    'EXDATE;TZID=America/New_York:20260308T090000', 'SUMMARY:Weekly sync');
  const exception = event('UID:daily', 'RECURRENCE-ID;TZID=America/New_York:20260309T090000',
    'DTSTART;TZID=America/New_York:20260309T100000', 'SUMMARY:Moved');
  const cancelled = event('UID:daily', 'RECURRENCE-ID;TZID=America/New_York:20260310T090000', 'STATUS:CANCELLED');
  const base = await parseCalendar(calendar(series), now);
  const updated = await parseCalendar(calendar(series, exception, cancelled), now);
  assert.deepEqual(updated.map(({ title, startsAt }) => [title, new Date(startsAt).toISOString()]), [
    ['Weekly sync', '2026-03-07T14:00:00.000Z'], ['Moved', '2026-03-09T14:00:00.000Z'],
  ]);
  assert.deepEqual(updated.map(({ id }) => id), base.slice(0, 2).map(({ id }) => id));
});

test('uses supplied VTIMEZONE, floating device time and a detached move from before the window', async () => {
  const zone = 'BEGIN:VTIMEZONE\r\nTZID:Provider/Office\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0500\r\nTZOFFSETTO:+0500\r\nEND:STANDARD\r\nEND:VTIMEZONE';
  const feed = calendar(zone,
    event('UID:zoned', 'DTSTART;TZID=Provider/Office:20260307T180000', 'SUMMARY:Office'),
    event('UID:floating', 'DTSTART:20260307T160000', 'SUMMARY:Floating'),
    event('UID:move', 'DTSTART:20260301T160000Z', 'RRULE:FREQ=DAILY;COUNT=1'),
    event('UID:move', 'RECURRENCE-ID:20260301T160000Z', 'DTSTART:20260308T160000Z', 'SUMMARY:Late move'));
  const times = Object.fromEntries((await parseCalendar(feed, now)).map(({ title, startsAt }) => [title, startsAt]));
  assert.equal(times.Office, Date.parse('2026-03-07T13:00:00Z'));
  assert.equal(times.Floating, new Date(2026, 2, 7, 16).getTime());
  assert.equal(times['Late move'], Date.parse('2026-03-08T16:00:00Z'));
});

test('supports rdate periods, highest sequence and this-and-future moves', async () => {
  const options = ['UID:office', 'DTSTART:20260307T120000Z', 'RRULE:FREQ=DAILY;COUNT=3'];
  const events = await parseCalendar(calendar(
    event(...options, 'SEQUENCE:4', 'SUMMARY:Office', 'RDATE;VALUE=PERIOD:20260312T120000Z/PT1H'),
    event(...options, 'SEQUENCE:3', 'SUMMARY:Earlier version'),
    event('UID:office', 'RECURRENCE-ID;RANGE=THISANDFUTURE:20260308T120000Z',
      'DTSTART:20260308T130000Z', 'SUMMARY:Moved'),
    event('UID:office', 'RECURRENCE-ID:20260309T120000Z',
      'DTSTART:20260309T140000Z', 'SUMMARY:Moved again'),
  ), now);
  assert.deepEqual(events.map(({ title, startsAt }) => [title, new Date(startsAt).toISOString()]), [
    ['Office', '2026-03-07T12:00:00.000Z'], ['Moved', '2026-03-08T13:00:00.000Z'],
    ['Moved again', '2026-03-09T14:00:00.000Z'], ['Moved', '2026-03-12T13:00:00.000Z'],
  ]);
});

test('observes a provider-supplied recurring timezone transition', async () => {
  const zone = [
    'BEGIN:VTIMEZONE', 'TZID:Example/East',
    'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500',
    'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
    'BEGIN:DAYLIGHT', 'DTSTART:19700308T020000', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT', 'END:VTIMEZONE',
  ].join('\r\n');
  const feed = calendar(zone,
    event('UID:zoned-series', 'DTSTART;TZID=Example/East:20260307T090000', 'RRULE:FREQ=DAILY;COUNT=2'));
  assert.deepEqual((await parseCalendar(feed, now)).map(({ startsAt }) => new Date(startsAt).toISOString()), [
    '2026-03-07T14:00:00.000Z', '2026-03-08T13:00:00.000Z',
  ]);
});

test('limits stored snapshots to the earliest upcoming events', async () => {
  const events = await parseCalendar(calendar(...Array.from({ length: 1010 }, (_, i) => event(
    'UID:minute-' + i, 'DTSTART:' + new Date(now + (i + 1) * 60000).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z',
  )).reverse()), now);
  assert.equal(events.length, 1000);
  assert.equal(events[0].startsAt, now + 60000);
  assert.equal(events.at(-1).startsAt, now + 1000 * 60000);
});

test('bounds dense historic rules and rules that cannot advance', async () => {
  for (const recurrence of [
    'DTSTART:20200306T120000Z\r\nRRULE:FREQ=SECONDLY',
    'DTSTART:20260306T120000Z\r\nRRULE:FREQ=DAILY;INTERVAL=7;BYDAY=MO',
    'DTSTART:20260201T120000Z\r\nRRULE:FREQ=MONTHLY;INTERVAL=4800;BYDAY=5MO',
  ]) {
    await assert.rejects(parseCalendar(calendar(event('UID:complex', recurrence)), now), { message: 'invalid-feed' });
  }
});
