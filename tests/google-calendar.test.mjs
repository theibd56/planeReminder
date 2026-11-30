import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleCalendar } from '../extension/lib/google-calendar.js';

const scope = 'https://www.googleapis.com/auth/calendar.events.owned.readonly';
const manifest = { oauth2: { client_id: '123-example.apps.googleusercontent.com', scopes: [scope] } };
const token = 'synthetic-bearer-secret';
const now = Date.parse('2026-11-26T03:00:00Z');
const eventStart = '2026-11-26T11:30:00+07:00';

function setup({ config = manifest, getToken, request } = {}) {
  const values = {};
  const tokenCalls = [];
  const removed = [];
  let cacheCleared = 0;
  const identity = {
    async getAuthToken(options) {
      tokenCalls.push(options);
      return getToken ? getToken(options, tokenCalls.length) : { token, grantedScopes: [scope] };
    },
    async removeCachedAuthToken(info) { removed.push(info.token); },
    async clearAllCachedAuthTokens() { cacheCleared++; },
  };
  const storage = {
    async get(key) { return structuredClone({ [key]: values[key] }); },
    async set(update) { Object.assign(values, structuredClone(update)); },
    async remove(key) { delete values[key]; },
  };
  const calendar = createGoogleCalendar({
    storage, identity, manifest: config, now: () => now, storageReady: Promise.resolve(true),
    fetchGoogle: request ?? (async () => Response.json({ items: [] })),
  });
  return { calendar, values, tokenCalls, removed, get cacheCleared() { return cacheCleared; } };
}

test('an unconfigured install exposes status without attempting authorization', async () => {
  const { calendar, tokenCalls } = setup({ config: {} });
  assert.deepEqual(await calendar.status(), { available: true, configured: false, connected: false });
  await assert.rejects(calendar.connect(), { message: 'google-calendar-unconfigured' });
  await calendar.refresh();
  assert.deepEqual(tokenCalls, []);
});

test('interactive authorization imports paginated primary timed events without persisting credentials or provider metadata', async () => {
  const requests = [];
  const { calendar, tokenCalls, values } = setup({
    async request(url, options) {
      requests.push({ url: new URL(url), options });
      return requests.length === 1 ? Response.json({
        items: [{ id: 'private-id', summary: '  <b>Review</b> ', start: { dateTime: eventStart }, description: 'private-description' },
          { id: 'full-day', start: { date: '2026-11-26' } },
          { id: 'canceled', status: 'cancelled', start: { dateTime: eventStart } }],
        nextPageToken: '?private-page&token',
      }) : Response.json({ items: [{ id: 'repeated', summary: 'Next', start: { dateTime: '2026-11-27T09:00:00Z' } }] });
    },
  });
  await calendar.connect();
  assert.deepEqual(tokenCalls, [{ interactive: true, scopes: [scope] }]);
  assert.equal(requests[0].url.href.split('?')[0], 'https://www.googleapis.com/calendar/v3/calendars/primary/events');
  assert.equal(requests[0].url.searchParams.get('singleEvents'), 'true');
  assert.equal(requests[1].url.searchParams.get('pageToken'), '?private-page&token');
  assert.equal(requests[0].options.headers.Authorization, `Bearer ${token}`);
  assert.equal(requests[0].options.redirect, 'error');
  assert.equal(requests[0].options.credentials, 'omit');
  const [{ id, name, events }] = await calendar.read();
  assert.deepEqual([id, name], ['google-primary', 'Google Calendar']);
  assert.deepEqual(events.map(({ title, startsAt }) => [title, startsAt]),
    [['<b>Review</b>', Date.parse(eventStart)], ['Next', Date.parse('2026-11-27T09:00:00Z')]]);
  assert.ok(events.every(({ id: eventId }) => /^[a-f0-9]{64}$/.test(eventId)));
  assert.deepEqual(await calendar.status(), { available: true, configured: true, connected: true, lastSuccess: now, error: false });
  for (const secret of [token, 'private-id', 'private-page', 'private-description']) assert.ok(!JSON.stringify(values).includes(secret));
});

test('refresh retries a rejected token once without prompting, and replaces the snapshot after recovery', async () => {
  let attempts = 0;
  const { calendar, tokenCalls, removed } = setup({
    async request() {
      attempts++;
      if (attempts === 2) return new Response('', { status: 401 });
      return Response.json({ items: [{ id: 'same-id', summary: `Title ${attempts}`, start: { dateTime: eventStart } }] });
    },
  });
  await calendar.connect();
  const [{ events: [previous] }] = await calendar.read();
  await calendar.refresh();
  assert.deepEqual(tokenCalls.map(({ interactive }) => interactive), [true, false, false]);
  assert.deepEqual(removed, [token]);
  const [{ events: [updated] }] = await calendar.read();
  assert.deepEqual(updated, { ...previous, title: 'Title 3' });
});

test('failed refresh retains the previous snapshot and maps a raw provider failure to a safe error', async () => {
  let online = true;
  const { calendar } = setup({
    async request() {
      if (!online) throw new Error('private-provider-failure');
      return Response.json({ items: [{ id: 'meeting', summary: 'Review', start: { dateTime: eventStart } }] });
    },
  });
  await calendar.connect();
  const previous = await calendar.read();
  online = false;
  await assert.rejects(calendar.refresh(), { message: 'google-calendar-sync' });
  assert.deepEqual(await calendar.read(), previous);
  assert.equal((await calendar.status()).error, true);
});

test('loss of Google consent exposes a safe status code and allows explicit reauthorization', async () => {
  let lostAccess = false;
  const { calendar } = setup({
    getToken({ interactive }) {
      if (lostAccess && !interactive) throw new Error('private account detail');
      return { token, grantedScopes: [scope] };
    },
    async request() {
      return Response.json({ items: [{ id: 'meeting', summary: 'Review', start: { dateTime: eventStart } }] });
    },
  });
  await calendar.connect();
  assert.equal((await calendar.read())[0].events.length, 1);
  lostAccess = true;
  await assert.rejects(calendar.refresh(), { message: 'google-calendar-auth' });
  const status = await calendar.status();
  assert.equal(status.connected, true);
  assert.equal(status.error, true);
  assert.equal(status.errorCode, 'google-calendar-auth');
  assert.deepEqual(await calendar.read(), [], 'suppress delivery until the connection is authorized again');
  await calendar.connect();
  assert.equal((await calendar.status()).errorCode, undefined);
  assert.equal((await calendar.read())[0].events.length, 1);
});

test('a malformed Google response leaves the last valid snapshot intact', async () => {
  let body = { items: [{ id: 'meeting', summary: 'Review', start: { dateTime: eventStart } }] };
  const { calendar } = setup({ async request() { return Response.json(body); } });
  await calendar.connect();
  const snapshot = await calendar.read();
  for (const invalid of [null, [], 'unexpected', 1, false]) {
    body = invalid;
    await assert.rejects(calendar.refresh(), { message: 'google-calendar-sync' });
    assert.deepEqual(await calendar.read(), snapshot);
  }
});

test('an oversized Google response fails safely without replacing the snapshot', async () => {
  let excessive = false;
  const { calendar } = setup({
    async request() {
      if (!excessive) return Response.json({ items: [] });
      return Response.json({ items: [], extra: 'x'.repeat(2 * 1024 * 1024) });
    },
  });
  await calendar.connect();
  excessive = true;
  await assert.rejects(calendar.refresh(), { message: 'google-calendar-sync' });
  assert.equal((await calendar.status()).lastSuccess, now);
});

test('disconnect reports unconfirmed revocation while consent is pending and cleans up a late token', async () => {
  let beginConsent;
  let completeConsent;
  const consentStarted = new Promise((resolve) => { beginConsent = resolve; });
  const requests = [];
  const { calendar } = setup({
    getToken() {
      beginConsent();
      return new Promise((resolve) => { completeConsent = resolve; });
    },
    async request(url, options) {
      requests.push([url, options.body?.get('token')]);
      return new Response(null, { status: 503 });
    },
  });
  const connecting = calendar.connect();
  await consentStarted;
  assert.deepEqual(await calendar.disconnect(), { warning: 'google-calendar-revoke' });
  completeConsent({ token, grantedScopes: [scope] });
  await connecting;
  assert.deepEqual(requests, [['https://oauth2.googleapis.com/revoke', token]]);
  assert.equal((await calendar.status()).connected, false);
});

test('disconnect removes the snapshot and cleans credentials even when a refresh is in flight', async () => {
  let beginRefresh;
  let finishRefresh;
  const refreshStarted = new Promise((resolve) => { beginRefresh = resolve; });
  let requests = 0;
  const synthetic = setup({
    async request(url, options) {
      if (String(url) === 'https://oauth2.googleapis.com/revoke') {
        assert.equal(options.method, 'POST');
        assert.equal(options.body.get('token'), token);
        return new Response();
      }
      if (++requests > 1) {
        beginRefresh(options.signal);
        await new Promise((resolve) => { finishRefresh = resolve; });
      }
      return Response.json({ items: [{ id: 'meeting', summary: 'Review', start: { dateTime: eventStart } }] });
    },
  });
  await synthetic.calendar.connect();
  const refresh = synthetic.calendar.refresh();
  const signal = await refreshStarted;
  assert.deepEqual(await synthetic.calendar.disconnect(), {});
  assert.equal(signal.aborted, true);
  assert.deepEqual(await synthetic.calendar.read(), []);
  finishRefresh();
  await refresh;
  assert.deepEqual(await synthetic.calendar.read(), []);
  assert.equal(synthetic.cacheCleared, 1);
  assert.equal((await synthetic.calendar.status()).connected, false);
});
