import test from 'node:test';
import assert from 'node:assert/strict';
import { CALENDAR_STORAGE_KEY, createCalendarSubscriptions, isPopupMessage } from '../extension/lib/calendar-subscriptions.js';

const firstUrl = 'https://first.example/calendar?private=secret';
const secondUrl = 'https://second.example/calendar?private=other-secret';
const snapshot = [{ id: 'event-id', title: 'Private meeting', startsAt: 2000000 }];

function setup(loadFeed = async () => snapshot) {
  const values = {};
  let accessControls = 0;
  const storage = {
    async setAccessLevel(settings) {
      assert.deepEqual(settings, { accessLevel: 'TRUSTED_CONTEXTS' });
      accessControls++;
    },
    async get(key) {
      assert.equal(accessControls, 1);
      return structuredClone({ [key]: values[key] });
    },
    async set(data) { Object.assign(values, structuredClone(data)); },
  };
  const subscriptions = createCalendarSubscriptions({ storage, loadFeed, now: () => 1234 });
  return { subscriptions, values };
}

test('accepts only an extension-owned popup document, including its query string', () => {
  const extensionId = 'synthetic-extension';
  const popupUrl = 'chrome-extension://synthetic-extension/popup/popup.html';
  assert.equal(isPopupMessage({ id: extensionId, url: popupUrl, origin: 'chrome-extension://synthetic-extension' }, extensionId, popupUrl), true);
  assert.equal(isPopupMessage({ id: extensionId, url: popupUrl + '?openedFrom=context-menu' }, extensionId, popupUrl), true);
  for (const sender of [
    { id: extensionId, url: 'https://example.test/popup/popup.html' },
    { id: extensionId, url: popupUrl + '/extra' },
    { id: extensionId, url: popupUrl, origin: 'https://example.test' },
    { id: extensionId, url: popupUrl, frameId: 2 },
    { id: 'other-id', url: popupUrl },
    { id: extensionId, url: 'chrome-extension://synthetic-extension/overlay/overlay.html' },
  ]) assert.equal(isPopupMessage(sender, extensionId, popupUrl), false);
});

test('guards storage, prevents concurrent duplicate adds, and returns only display state', async () => {
  const { subscriptions, values } = setup();
  const additions = await Promise.allSettled([
    subscriptions.add({ url: firstUrl, name: ' Team ' }),
    subscriptions.add({ url: 'webcal://FIRST.example/calendar?private=secret#same' }),
  ]);
  assert.equal(additions[0].status, 'fulfilled');
  assert.equal(additions[1].reason.message, 'duplicate-feed');
  await subscriptions.add({ url: secondUrl });
  const list = await subscriptions.list();
  assert.deepEqual(list.map(({ id, ...data }) => data), [
    { name: 'Team', lastSuccess: 1234, error: false }, { name: 'second.example', lastSuccess: 1234, error: false },
  ]);
  assert.equal(values[CALENDAR_STORAGE_KEY][0].url, firstUrl);
  assert.equal(JSON.stringify(list).includes('private'), false);
  assert.equal(JSON.stringify(list).includes('Private meeting'), false);
});

test('calendar reads wait for the access restriction and fail closed if setting it fails', async () => {
  let settleAccess;
  let reads = 0;
  const storage = {
    setAccessLevel: () => new Promise((_resolve, reject) => { settleAccess = reject; }),
    async get() { reads++; return {}; },
  };
  const subscriptions = createCalendarSubscriptions({ storage });
  const pending = subscriptions.list();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 0);
  settleAccess(new Error('storage policy error'));
  await assert.rejects(pending, { message: 'feed-unavailable' });
  assert.equal(reads, 0);
});

test('preserves the last successful snapshot, continues other feeds and deduplicates overlapping refreshes', async () => {
  let phase = 0;
  const fetches = new Map();
  const updated = [{ ...snapshot[0], startsAt: 4000000 }];
  const { subscriptions } = setup(async (url) => {
    fetches.set(url, (fetches.get(url) || 0) + 1);
    if (!phase) return snapshot;
    if (url === firstUrl) throw new Error('transport response with secret');
    return updated;
  });
  await subscriptions.add({ url: firstUrl });
  await subscriptions.add({ url: secondUrl });
  const [first, second] = await subscriptions.list();
  phase++;
  const results = await Promise.allSettled([subscriptions.refreshAll(), subscriptions.refresh(first.id)]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].reason.message, 'feed-unavailable');
  assert.equal(fetches.get(firstUrl), 2);
  assert.equal(fetches.get(secondUrl), 2);
  assert.deepEqual((await subscriptions.read()).map(({ events }) => events), [snapshot, updated]);
  assert.deepEqual(await subscriptions.list(), [{ ...first, error: true }, second]);
});

test('disconnects only the selected calendar and a late result cannot recreate it', async () => {
  let pending;
  let turn = 0;
  const { subscriptions } = setup(async (url, { signal }) => {
    if (url !== firstUrl || turn++ === 0) return snapshot;
    return new Promise((resolve) => { pending = { resolve, signal }; });
  });
  await subscriptions.add({ url: firstUrl });
  await subscriptions.add({ url: secondUrl });
  const [first, second] = await subscriptions.list();
  const refresh = subscriptions.refresh(first.id);
  while (!pending) await new Promise((resolve) => setImmediate(resolve));
  await subscriptions.disconnect(first.id);
  assert.equal(pending.signal.aborted, true);
  pending.resolve(snapshot);
  await refresh;
  assert.deepEqual(await subscriptions.list(), [second]);
  assert.deepEqual((await subscriptions.read()).map(({ url }) => url), [secondUrl]);
});

test('does not retain links whose initial feed validation fails', async () => {
  const { subscriptions, values } = setup(async () => { throw new Error('invalid-feed'); });
  await assert.rejects(subscriptions.add({ url: firstUrl }), { message: 'invalid-feed' });
  assert.deepEqual(await subscriptions.list(), []);
  assert.deepEqual(values, {});
});

test('marks a failed snapshot write as an error and retains the previous events', async () => {
  let allowWrite = true;
  let values = {};
  const storage = {
    async setAccessLevel() {},
    async get() { return structuredClone(values); },
    async set(data) {
      const [calendar] = data[CALENDAR_STORAGE_KEY];
      if (!allowWrite && calendar.events[0].title === 'Updated') throw new Error('quota failure');
      values = structuredClone(data);
    },
  };
  const subscriptions = createCalendarSubscriptions({ storage,
    loadFeed: async () => allowWrite ? snapshot : [{ ...snapshot[0], title: 'Updated' }],
  });
  await subscriptions.add({ url: firstUrl });
  const [calendar] = await subscriptions.list();
  allowWrite = false;
  await assert.rejects(subscriptions.refresh(calendar.id), { message: 'feed-unavailable' });
  assert.deepEqual(await subscriptions.list(), [{ ...calendar, error: true }]);
  assert.deepEqual((await subscriptions.read())[0].events, snapshot);
});
