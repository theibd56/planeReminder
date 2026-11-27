import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

test('the overlay sends a calendar title only to the packaged animation and acknowledges readiness', async () => {
  const overlaySource = await readFile(new URL('../extension/overlay/overlay.js', import.meta.url), 'utf8');
  const base = 'chrome-extension://synthetic-extension/';
  const key = 'opaque-lookup-token';
  const title = '<img> Secret calendar title';
  const session = {
    isCalendar: true, planeAnimationUrl: 'https://fake-vercel.example/',
    reminderKind: 'at-start', meetingTitle: title, meetingTime: '12:00', bannerLabel: 'Starting',
    expiresAt: Date.now() + 10000,
  };
  let onMessage;
  const output = [];
  const frame = {
    setAttribute() {},
    contentWindow: { postMessage(message, origin) { output.push({ message, origin }); } },
  };
  const acknowledgments = [];
  const context = {
    URL, setTimeout, clearTimeout,
    location: { hash: '#' + key, origin: base.slice(0, -1) },
    window: { addEventListener(_type, listener) { onMessage = listener; }, parent: { postMessage() {} } },
    document: { createElement: () => frame, body: { appendChild() {} } },
    chrome: {
      storage: { session: { async get(lookup) { return { [lookup]: session }; } } },
      runtime: {
        getURL: (path) => base + path,
        async sendMessage(message) { acknowledgments.push(message); },
      },
    },
  };
  await vm.runInNewContext(overlaySource, context);
  assert.equal(frame.src, base + 'overlay/plane.html');
  const data = { source: 'plane-reminder', type: 'animation-ready' };
  onMessage({ source: frame.contentWindow, origin: 'https://fake-vercel.example', data });
  assert.equal(output.length, 0);
  onMessage({ source: frame.contentWindow, origin: context.location.origin, data });
  assert.equal(output[0].message.meetingTitle, title);
  assert.equal(output[0].origin, context.location.origin);
  assert.equal(acknowledgments[0].type, 'calendar-overlay-ready');
  assert.equal(acknowledgments[0].key, key);
  assert.equal(JSON.stringify(acknowledgments).includes(title), false);
});

test('the overlay forwards the plane theme to the animation', async () => {
  const overlaySource = await readFile(new URL('../extension/overlay/overlay.js', import.meta.url), 'utf8');
  const base = 'chrome-extension://synthetic-extension/';
  const session = {
    isCalendar: true, planeTheme: 'ufo',
    reminderKind: 'before-start', meetingTitle: 'Call', meetingTime: '12:00', bannerLabel: 'In 10 min',
    expiresAt: Date.now() + 10000,
  };
  let onMessage;
  const output = [];
  const frame = {
    setAttribute() {},
    contentWindow: { postMessage(message, origin) { output.push({ message, origin }); } },
  };
  const context = {
    URL, setTimeout, clearTimeout,
    location: { hash: '#theme-key', origin: base.slice(0, -1) },
    window: { addEventListener(_type, listener) { onMessage = listener; }, parent: { postMessage() {} } },
    document: { createElement: () => frame, body: { appendChild() {} } },
    chrome: {
      storage: { session: { async get(lookup) { return { [lookup]: session }; } } },
      runtime: { getURL: (path) => base + path, async sendMessage() {} },
    },
  };
  await vm.runInNewContext(overlaySource, context);
  onMessage({ source: frame.contentWindow, origin: context.location.origin, data: { source: 'plane-reminder', type: 'animation-ready' } });
  assert.equal(output[0].message.planeTheme, 'ufo');
});
