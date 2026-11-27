import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const FRAME_MILLISECONDS = 1000 / 60;

/** Run the bundled animation in a fake embedded frame and record the banner transform of every frame. */
async function recordBannerFrames(planeTheme, frameCount = 240) {
  const [themesSource, planeSource] = await Promise.all([
    readFile(new URL('../web/themes.js', import.meta.url), 'utf8'),
    readFile(new URL('../web/plane.js', import.meta.url), 'utf8'),
  ]);
  const noOpCanvasContext = new Proxy({}, { get: (target, key) => (key in target ? target[key] : () => {}) });
  const fakeElement = () => ({
    hidden: true, style: {}, className: '', innerHTML: '', offsetWidth: 320, offsetHeight: 44,
    classList: { toggle() {}, add() {} },
    querySelector: () => ({ textContent: '' }),
    replaceChildren() {},
    getContext: () => noOpCanvasContext,
  });
  const elements = { plane: fakeElement(), 'reminder-banner': fakeElement(), 'rope-canvas': fakeElement() };
  const pendingFrames = [];
  const listeners = {};
  let now = 1000;
  const parentWindow = { postMessage() {} };
  const context = {
    window: { parent: parentWindow, devicePixelRatio: 1, addEventListener: (type, listener) => { listeners[type] = listener; } },
    document: { getElementById: (id) => elements[id] },
    matchMedia: () => ({ matches: false }),
    innerWidth: 1280, innerHeight: 720,
    performance: { now: () => now },
    requestAnimationFrame: (callback) => pendingFrames.push(callback),
    setTimeout, Math, Map, String, Number, Array,
  };
  vm.runInNewContext(themesSource, context);
  vm.runInNewContext(planeSource, context);
  listeners.message({
    source: parentWindow,
    data: { source: 'plane-reminder', type: 'start-flight', reminderKind: 'before-start', meetingTitle: 'Call', meetingTime: '14:30', bannerLabel: 'In 10 min', planeTheme },
  });
  const transforms = [];
  for (let frame = 0; frame < frameCount && pendingFrames.length; frame++) {
    now += FRAME_MILLISECONDS;
    pendingFrames.shift()(now);
    transforms.push(elements['reminder-banner'].style.transform);
  }
  return transforms.map((transform) => {
    const [, x, y] = transform.match(/translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/);
    const rotate = Number(transform.match(/rotate\((-?[\d.e-]+)rad\)/)?.[1] ?? 0);
    const skew = Number(transform.match(/skewY\((-?[\d.e-]+)deg\)/)?.[1] ?? 0);
    return { x: Number(x), y: Number(y), rotate, skew };
  });
}

const largestStep = (frames, key) => Math.max(...frames.slice(1).map((frame, index) => Math.abs(frame[key] - frames[index][key])));

for (const planeTheme of ['paper', 'bee', 'ufo', 'rocket']) {
  test(`the ${planeTheme} banner flies calmly enough to read`, async () => {
    const frames = await recordBannerFrames(planeTheme);
    assert.ok(frames.length > 200, `only ${frames.length} frames`);
    assert.ok(frames.every(({ skew }) => skew === 0), 'banner text is never skewed');
    assert.ok(largestStep(frames, 'y') <= 0.35, `vertical step ${largestStep(frames, 'y')}px per frame`);
    assert.ok(largestStep(frames, 'rotate') <= 0.0015, `tilt step ${largestStep(frames, 'rotate')}rad per frame`);
    assert.ok(frames.every(({ rotate }) => Math.abs(rotate) <= 0.05), 'tilt stays within ±0.05rad');
  });
}
