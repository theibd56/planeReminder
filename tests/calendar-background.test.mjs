import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildAlarmName, REMINDER_KIND } from '../extension/lib/reminders.js';
import { CALENDAR_SYNC_ALARM, calendarAlarmId } from '../extension/lib/calendar-alarms.js';

const extensionId = 'synthetic-extension';
const baseUrl = 'chrome-extension://synthetic-extension/';
const popup = { id: extensionId, url: baseUrl + 'popup/popup.html', origin: baseUrl.slice(0, -1) };
const privateUrl = 'https://feeds.example/calendar?token=private-token';
const privateTitle = '<p>Private meeting</p>';

function listening() {
  let handler;
  return {
    addListener(callback) { handler = callback; },
    invoke(...args) { return handler && handler(...args); },
  };
}

function memoryStorage() {
  const values = {};
  return {
    values,
    async get(key) { return structuredClone(key === null ? values : { [key]: values[key] }); },
    async set(update) { Object.assign(values, structuredClone(update)); },
    async remove(keys) { for (const key of [keys].flat()) delete values[key]; },
    async setAccessLevel() {},
  };
}

test('background secures popup actions, restores alarms, and delivers simultaneous local calendar and manual reminders', async (t) => {
  const alarms = new Map();
  const sharedStart = Date.now() + 6e5 - 1000;
  const id = 'synthetic-calendar';
  const eventId = 'synthetic-event';
  const calendarEvent = { id: eventId, title: privateTitle, startsAt: sharedStart };
  const local = memoryStorage();
  const session = memoryStorage();
  const sync = memoryStorage();
  sync.values.planeTheme = 'bee';
  const notifications = [];
  const executionResults = [];
  let focus = 1;
  let acknowledge = true;
  let injectionsAccepted = 0;
  let rejectAlarmCreation = false;
  const oldChrome = globalThis.chrome;
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.chrome = oldChrome; globalThis.fetch = oldFetch; });
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount++;
    return new Response('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR');
  };
  globalThis.chrome = {
    runtime: { id: extensionId, getURL: (path) => baseUrl + path, onInstalled: listening(), onStartup: listening(), onMessage: listening() },
    i18n: { getUILanguage: () => 'en' },
    contextMenus: { onClicked: listening(), async removeAll() {}, create() {} },
    storage: { local, session, sync, onChanged: listening() },
    alarms: {
      onAlarm: listening(),
      async get(name) { return alarms.get(name); },
      async getAll() { return [...alarms.values()]; },
      async clear(name) { return alarms.delete(name); },
      async create(name, info) {
        if (rejectAlarmCreation) throw new Error('alarm rejected');
        alarms.set(name, { name, scheduledTime: info.when, periodInMinutes: info.periodInMinutes });
      },
    },
    tabs: {
      async query({ windowId }) {
        const tabs = [{ id: 1, windowId: 1 }, { id: 2, windowId: 2 }];
        return windowId === undefined ? tabs : tabs.filter((tab) => tab.windowId === windowId);
      },
    },
    windows: { async getLastFocused() { return { id: focus, focused: true, state: 'normal' }; } },
    notifications: { onClicked: listening(), async create(name, details) { notifications.push({ name, ...details }); } },
    scripting: {
      async executeScript(details) {
        executionResults.push(details);
        const [key] = details.args;
        const stored = session.values['overlay:' + key];
        const inject = ++injectionsAccepted === 1 || details.target.tabId === 2;
        if (inject && stored?.isCalendar && acknowledge) {
          chrome.runtime.onMessage.invoke({ type: 'calendar-overlay-ready', key }, {
            id: extensionId, url: baseUrl + 'overlay/overlay.html#' + key, frameId: 2,
            tab: { id: details.target.tabId },
          }, () => {});
        }
        return [{ result: inject }];
      },
    },
  };
  await session.set({ 'overlay:expired': { expiresAt: Date.now() - 1000 }, 'overlay:active': { expiresAt: Date.now() + 10000 } });
  await local.set({ calendarSubscriptions: [{ id, name: 'Work', url: privateUrl, events: [calendarEvent], lastSuccess: Date.now(), error: false }] });
  await import('../extension/background.js');
  const send = (message, sender = popup) => new Promise((resolve) => {
    const keepAlive = chrome.runtime.onMessage.invoke(message, sender, resolve);
    if (!keepAlive) resolve(undefined);
  });
  assert.equal(await send({ type: 'calendar-list' }, { ...popup, url: 'https://host.example/' }), undefined);
  assert.equal(await send({ type: 'calendar-add', url: privateUrl }, { ...popup, url: baseUrl + 'overlay/overlay.html' }), undefined);
  assert.deepEqual((await send({ type: 'calendar-list' })).calendars.map(({ name }) => name), ['Work']);
  const { reminder } = await send({ type: 'manual-add', title: 'Manual meeting', startsAt: sharedStart });
  const calendarName = buildAlarmName(calendarAlarmId(id, eventId), REMINDER_KIND.AT_START);
  const manualName = buildAlarmName(reminder.id, REMINDER_KIND.AT_START);
  assert.equal(alarms.get(CALENDAR_SYNC_ALARM).periodInMinutes, 5);
  assert.equal(alarms.get(calendarName).scheduledTime, sharedStart);
  assert.equal(alarms.get(manualName).scheduledTime, sharedStart);
  await Promise.all([chrome.alarms.onAlarm.invoke(alarms.get(calendarName)), chrome.alarms.onAlarm.invoke(alarms.get(manualName))]);
  assert.equal(executionResults.length, 2);
  const overlays = Object.values(session.values);
  const calendarOverlay = overlays.find(({ meetingTitle }) => meetingTitle === privateTitle);
  if (calendarOverlay) assert.equal(calendarOverlay.planeAnimationUrl, undefined);
  else assert.equal(notifications.find(({ title }) => title === privateTitle)?.title, privateTitle);
  assert.equal(notifications.length, 1);
  assert.equal(overlays.find(({ meetingTitle }) => meetingTitle === 'Manual meeting')?.planeTheme, 'bee');
  assert.equal(JSON.stringify(session.values).includes(privateUrl), false);
  assert.equal(JSON.stringify(executionResults).includes(privateTitle), false);
  assert.equal(session.values['overlay:expired'], undefined);
  assert.ok(session.values['overlay:active']);
  assert.equal(local.values.reminders[0].isCompleted, true);
  await chrome.alarms.onAlarm.invoke(alarms.get(calendarName));
  assert.equal(notifications.length, 2, 'a background window cannot suppress the focused-window fallback');
  assert.equal(executionResults.at(-1).target.tabId, 1);
  focus = 2;
  acknowledge = false;
  await chrome.alarms.onAlarm.invoke(alarms.get(calendarName));
  assert.equal(notifications.length, 3, 'an appended calendar frame that never becomes ready gets the OS fallback');
  const invokeInjection = exerciseInjection(executionResults[0].func);
  assert.equal(invokeInjection(), true);
  assert.equal(invokeInjection(), false);
  assert.equal(invokeInjection.finish({ source: {}, data: { source: 'plane-reminder', type: 'flight-finished' } }), false);
  assert.equal(invokeInjection.finish(), true);
  assert.equal(invokeInjection(), true);
  assert.equal(invokeInjection.expire(), true);

  const oldest = { id: 'old', title: 'Yesterday', startsAt: Date.now() - 90000000, isCompleted: false };
  await local.set({ reminders: [...local.values.reminders, oldest] });
  await chrome.runtime.onStartup.invoke();
  assert.equal(requestCount, 1);
  assert.equal(alarms.has(calendarName), false);
  assert.equal(local.values.reminders.some(({ id }) => id === oldest.id), false);
  assert.deepEqual(await send({ type: 'manual-remove', id: reminder.id }), {});
  assert.deepEqual(local.values.reminders, []);

  rejectAlarmCreation = true;
  const saved = await send({ type: 'manual-add', title: 'Saved with warning', startsAt: sharedStart + 100000 });
  assert.equal(saved.warning, 'alarm-scheduling');
  assert.equal(saved.reminder.title, 'Saved with warning');
  assert.equal(local.values.reminders.length, 1);
  assert.equal(alarms.has(buildAlarmName(saved.reminder.id, REMINDER_KIND.AT_START)), false);
  const newCalendar = await send({ type: 'calendar-add', url: 'https://other.example/feed' });
  assert.equal(newCalendar.warning, 'alarm-scheduling');
  assert.equal(newCalendar.calendars.length, 2);
  const disconnected = await send({ type: 'calendar-disconnect', id });
  assert.equal(disconnected.warning, 'alarm-scheduling');
  assert.equal(disconnected.calendars.length, 1);
  rejectAlarmCreation = false;
  await chrome.alarms.onAlarm.invoke(alarms.get(CALENDAR_SYNC_ALARM));
  assert.equal(alarms.has(buildAlarmName(saved.reminder.id, REMINDER_KIND.AT_START)), true);
});

test('authorized Google Calendar events join trusted popup listings and existing reminder alarms', async (t) => {
  const local = memoryStorage();
  const alarms = new Map();
  const identityCalls = [];
  let lostAccess = false;
  const scope = 'https://www.googleapis.com/auth/calendar.events.owned.readonly';
  const start = Date.now() + 3600000;
  const ical = { id: 'ical-one', name: 'Team feed', url: privateUrl, events: [{ id: 'ical-event', title: 'First meeting', startsAt: start - 60000 }] };
  await local.set({ calendarSubscriptions: [ical] });
  const originalChrome = globalThis.chrome;
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.chrome = originalChrome; globalThis.fetch = originalFetch; });
  globalThis.chrome = {
    runtime: {
      id: extensionId, getURL: (path) => baseUrl + path, onInstalled: listening(), onStartup: listening(), onMessage: listening(),
      getManifest: () => ({ oauth2: { client_id: '123-example.apps.googleusercontent.com', scopes: [scope] } }),
    },
    identity: {
      onSignInChanged: listening(),
      getRedirectURL: () => 'https://synthetic-extension.chromiumapp.org/',
      async launchWebAuthFlow({ url, interactive }) {
        identityCalls.push(interactive);
        if (lostAccess && !interactive) throw new Error('Google access lost');
        const state = new URL(url).searchParams.get('state');
        return `https://synthetic-extension.chromiumapp.org/#access_token=synthetic-token&expires_in=3600&scope=${encodeURIComponent(scope)}&state=${state}`;
      },
    },
    contextMenus: { onClicked: listening() },
    storage: { local, session: memoryStorage(), onChanged: listening() },
    alarms: {
      onAlarm: listening(), async get(name) { return alarms.get(name); }, async getAll() { return [...alarms.values()]; },
      async clear(name) { return alarms.delete(name); },
      async create(name, { when, periodInMinutes }) { alarms.set(name, { name, scheduledTime: when, periodInMinutes }); },
    },
    notifications: { onClicked: listening() },
  };
  globalThis.fetch = async (url) => {
    if (url === 'https://oauth2.googleapis.com/revoke') return new Response();
    if (url === privateUrl) return new Response('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR');
    return Response.json({ items: [{ id: 'provider-id', summary: 'Google meeting', start: { dateTime: new Date(start).toISOString() } }] });
  };
  await import('../extension/background.js?google-calendar');
  const send = (message, sender = popup) => new Promise((resolve) => {
    if (!chrome.runtime.onMessage.invoke(message, sender, resolve)) resolve(undefined);
  });
  const foreignSender = { ...popup, url: 'https://untrusted.example/' };
  assert.equal(await send({ type: 'google-calendar-connect' }, foreignSender), undefined);
  assert.equal(await send({ type: 'calendar-events' }, foreignSender), undefined);
  assert.deepEqual(identityCalls, []);
  assert.equal((await send({ type: 'google-calendar-status' })).googleCalendar.connected, false);
  const connected = await send({ type: 'google-calendar-connect' });
  assert.equal(connected.googleCalendar.connected, true);
  assert.deepEqual(identityCalls, [true]);
  const { events } = await send({ type: 'calendar-events' });
  assert.deepEqual(events.map(({ title, source }) => [title, source]), [['First meeting', 'Team feed'], ['Google meeting', 'Google Calendar']]);
  assert.ok(!JSON.stringify(events).includes('provider-id'));
  assert.ok(!JSON.stringify(events).includes(privateUrl));
  const googleAlarm = buildAlarmName(events[1].id, REMINDER_KIND.AT_START);
  assert.equal(alarms.get(googleAlarm).scheduledTime, start);
  await chrome.identity.onSignInChanged.invoke({ id: 'secondary-account' }, false);
  assert.deepEqual(identityCalls, [true, false]);
  assert.equal((await send({ type: 'google-calendar-status' })).googleCalendar.connected, true);
  assert.equal(alarms.get(googleAlarm).scheduledTime, start);
  await chrome.alarms.onAlarm.invoke(alarms.get(CALENDAR_SYNC_ALARM));
  assert.deepEqual(identityCalls, [true, false], 'periodic sync reuses the unexpired session token');
  lostAccess = true;
  await chrome.identity.onSignInChanged.invoke({ id: 'authorized-account' }, false);
  const reauthorization = await send({ type: 'google-calendar-status' });
  assert.equal(reauthorization.googleCalendar.connected, true);
  assert.equal(reauthorization.googleCalendar.errorCode, 'google-calendar-auth');
  assert.equal(alarms.has(googleAlarm), false);
  assert.deepEqual(await send({ type: 'calendar-events' }), { events: [] });
  await send({ type: 'google-calendar-connect' });
  assert.equal(alarms.has(googleAlarm), true);
  lostAccess = false;
  const disconnected = await send({ type: 'google-calendar-disconnect' });
  assert.equal(disconnected.googleCalendar.connected, false);
  assert.equal(alarms.has(googleAlarm), false);
  assert.deepEqual(await send({ type: 'calendar-events' }), { events: [] });
});

function exerciseInjection(inject) {
  let frame;
  let onMessage;
  let expiry;
  const window = {
    addEventListener(_type, listener) { onMessage = listener; },
    removeEventListener(_type, listener) {
      assert.equal(onMessage, listener);
      onMessage = undefined;
    },
  };
  const document = {
    getElementById(id) { return frame?.id === id ? frame : null; },
    createElement: (name) => {
      assert.equal(name, 'iframe');
      return { setAttribute() {}, style: {}, contentWindow: {}, remove() { frame = undefined; } };
    },
    body: { appendChild(child) { frame = child; } },
  };
  const context = vm.createContext({ chrome, document, window, setTimeout(handler) { expiry = handler; } });
  const result = () => vm.runInContext(`(${inject.toString()})('synthetic-key')`, context);
  result.finish = (message = { source: frame.contentWindow, data: { source: 'plane-reminder', type: 'flight-finished' } }) => {
    assert.match(frame.src, /\/overlay\/overlay\.html#synthetic-key$/);
    onMessage(message);
    return !frame && !onMessage;
  };
  result.expire = () => {
    expiry();
    return !frame && !onMessage;
  };
  return result;
}
