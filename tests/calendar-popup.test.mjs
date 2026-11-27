import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createTranslator, SUPPORTED_LANGUAGES } from '../extension/lib/i18n.js';
import { mountCalendarControls, mountGoogleCalendarControls } from '../extension/popup/calendars.js';

function element() {
  const handlers = {};
  return {
    children: [], textContent: '', value: '',
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    addEventListener(type, handler) { handlers[type] = handler; },
    fire(type) { return handlers[type]({ preventDefault() {} }); },
  };
}

test('shows a translated calendar form and leaves the feed token out of rows and feedback', async () => {
  const html = await readFile(new URL('../extension/popup/popup.html', import.meta.url), 'utf8');
  assert.match(html, /id="calendar-form"/);
  assert.match(html, /id="calendar-url-input"/);
  const nodes = Object.fromEntries(['calendar-form', 'calendar-url-input', 'calendar-name-input', 'calendar-list', 'calendar-feedback', 'calendar-submit'].map((id) => [id, element()]));
  nodes['calendar-form'].reset = () => { nodes['calendar-url-input'].value = ''; nodes['calendar-name-input'].value = ''; };
  const display = { id: 'id', name: '<script>literal</script>', lastSuccess: 1780000000000, error: false };
  const messages = [];
  let rows = [];
  const document = { getElementById: (id) => nodes[id], createElement: element };
  let language = 'en';
  const controls = mountCalendarControls(document, async (message) => {
    messages.push(message);
    if (message.type === 'calendar-add') {
      rows = [display];
      return { calendars: rows, warning: 'alarm-scheduling' };
    }
    if (message.type === 'calendar-refresh') {
      rows = [{ ...display, error: true }];
      return { error: 'feed-unavailable' };
    }
    if (message.type === 'calendar-disconnect') rows = [];
    return { calendars: rows };
  }, () => ({ translate: createTranslator(language), locale: language }));
  await controls.load();
  nodes['calendar-url-input'].value = 'webcal://example.test/token';
  nodes['calendar-name-input'].value = 'Calendar';
  await nodes['calendar-form'].fire('submit');
  const list = nodes['calendar-list'];
  const [details, actions] = list.children[0].children;
  assert.equal(details.children[0].textContent, display.name);
  assert.equal(nodes['calendar-url-input'].value, '');
  assert.match(nodes['calendar-feedback'].textContent, /change saved/i);
  assert.equal(messages.find((message) => message.type === 'calendar-add').url, 'webcal://example.test/token');
  await actions.children[0].fire('click');
  assert.match(nodes['calendar-feedback'].textContent, /calendar feed/i);
  assert.match(list.children[0].children[0].children[1].textContent, /refresh failed/i);
  language = 'ru';
  controls.render();
  assert.match(list.children[0].children[1].children[0].textContent, /Обновить/);
  await list.children[0].children[1].children[1].fire('click');
  assert.deepEqual(list.children, []);
  assert.equal(JSON.stringify(list).includes('/token'), false);
});

test('provides all calendar interface strings in each supported language', async () => {
  const html = await readFile(new URL('../extension/popup/popup.html', import.meta.url), 'utf8');
  const fieldKeys = Array.from(html.matchAll(/data-i18n-(?:text|placeholder)="(calendar\w+)"/g), ([, key]) => key);
  assert.ok(fieldKeys.length >= 5);
  const extraKeys = ['calendarLastUpdated', 'calendarRefreshFailed', 'calendarRefresh', 'calendarDisconnect',
    'calendarInvalidUrl', 'calendarDuplicateFeed', 'calendarInvalidFeed', 'calendarFeedUnavailable', 'calendarLimit', 'alarmScheduleWarning'];
  for (const lang of Object.keys(SUPPORTED_LANGUAGES)) {
    const translate = createTranslator(lang);
    for (const key of [...fieldKeys, ...extraKeys]) assert.notEqual(translate(key), key);
  }
});

test('Google controls connect only on click, show a sanitized error and disconnect', async () => {
  const nodes = Object.fromEntries(['status', 'connect', 'refresh', 'disconnect']
    .map((name) => [`google-calendar-${name}`, element()]));
  const messages = [];
  let state = { available: true, configured: false, connected: false };
  const controls = mountGoogleCalendarControls({ getElementById: (id) => nodes[id] }, async ({ type }) => {
    messages.push(type);
    if (type === 'google-calendar-connect') state = { ...state, connected: true, lastSuccess: 1780000000000 };
    if (type === 'google-calendar-refresh') return { googleCalendar: state, error: 'server echoed synthetic-secret' };
    if (type === 'google-calendar-disconnect') state = { ...state, connected: false };
    return { googleCalendar: state };
  }, () => ({ translate: createTranslator('en'), locale: 'en-US' }));
  await controls.load();
  assert.deepEqual(messages, ['google-calendar-status']);
  assert.equal(nodes['google-calendar-connect'].disabled, true);
  state = { ...state, configured: true };
  await controls.load();
  assert.equal(nodes['google-calendar-connect'].disabled, false);
  await nodes['google-calendar-connect'].fire('click');
  assert.equal(nodes['google-calendar-connect'].hidden, true);
  assert.equal(nodes['google-calendar-disconnect'].hidden, false);
  await nodes['google-calendar-refresh'].fire('click');
  assert.match(nodes['google-calendar-status'].textContent, /could not/i);
  assert.doesNotMatch(nodes['google-calendar-status'].textContent, /synthetic-secret/);
  await nodes['google-calendar-disconnect'].fire('click');
  assert.equal(nodes['google-calendar-connect'].hidden, false);
});

test('offers reconnection when an existing Google subscription loses authorization', async () => {
  const nodes = Object.fromEntries(['status', 'connect', 'refresh', 'disconnect']
    .map((name) => [`google-calendar-${name}`, element()]));
  const controls = mountGoogleCalendarControls({ getElementById: (id) => nodes[id] }, async () => ({
    googleCalendar: { available: true, configured: true, connected: true, error: true, errorCode: 'google-calendar-auth' },
  }), () => ({ translate: createTranslator('en'), locale: 'en-US' }));
  await controls.load();
  assert.equal(nodes['google-calendar-connect'].hidden, false);
  assert.equal(nodes['google-calendar-connect'].disabled, false);
  assert.equal(nodes['google-calendar-refresh'].hidden, true);
  assert.equal(nodes['google-calendar-disconnect'].hidden, false);
});
