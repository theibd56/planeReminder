import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PLANE_THEME_IDS, normalizePlaneThemeSetting, resolvePlaneTheme, getPlaneThemeSetting, savePlaneThemeSetting,
} from '../extension/lib/plane-themes.js';

function memoryStorage() {
  const values = {};
  return {
    values,
    async get(key) { return structuredClone(key === null ? values : { [key]: values[key] }); },
    async set(update) { Object.assign(values, structuredClone(update)); },
  };
}

test('normalizes unknown settings to paper', () => {
  assert.equal(normalizePlaneThemeSetting('rocket'), 'rocket');
  assert.equal(normalizePlaneThemeSetting('random'), 'random');
  for (const junk of ['foo', undefined, 42, '__proto__', 'constructor']) {
    assert.equal(normalizePlaneThemeSetting(junk), 'paper', String(junk));
  }
});

test('resolves random to a concrete theme', () => {
  assert.equal(resolvePlaneTheme('random', () => 0), 'paper');
  assert.equal(resolvePlaneTheme('random', () => 0.999), 'xmas');
  assert.equal(resolvePlaneTheme('random', () => 0.5), PLANE_THEME_IDS[4]);
  assert.equal(resolvePlaneTheme('bee'), 'bee');
  assert.equal(resolvePlaneTheme('foo'), 'paper');
  for (let attempt = 0; attempt < 50; attempt++) {
    assert.ok(PLANE_THEME_IDS.includes(resolvePlaneTheme('random')));
  }
});

test('reads and saves the setting in sync storage', async (t) => {
  const oldChrome = globalThis.chrome;
  t.after(() => { globalThis.chrome = oldChrome; });
  const sync = memoryStorage();
  globalThis.chrome = { storage: { sync } };
  assert.equal(await getPlaneThemeSetting(), 'paper');
  await savePlaneThemeSetting('ufo');
  assert.equal(await getPlaneThemeSetting(), 'ufo');
  await savePlaneThemeSetting('junk');
  assert.equal(await getPlaneThemeSetting(), 'ufo');
  await savePlaneThemeSetting('random');
  assert.equal(await getPlaneThemeSetting(), 'random');
  sync.values.planeTheme = 'junk';
  assert.equal(await getPlaneThemeSetting(), 'paper');
});

async function loadAnimationThemes() {
  const { readFile } = await import('node:fs/promises');
  const vm = await import('node:vm');
  const source = await readFile(new URL('../web/themes.js', import.meta.url), 'utf8');
  const context = {};
  vm.runInNewContext(source, context);
  return context;
}

test('animation themes match the extension theme list', async () => {
  const { PLANE_THEMES } = await loadAnimationThemes();
  assert.deepEqual(Array.from(PLANE_THEMES, ({ id }) => id), PLANE_THEME_IDS);
});

test('findPlaneTheme falls back to paper', async () => {
  const { findPlaneTheme } = await loadAnimationThemes();
  assert.equal(findPlaneTheme('rocket').id, 'rocket');
  for (const junk of [undefined, '', '<img>', '__proto__', 'constructor', 'random']) {
    assert.equal(findPlaneTheme(junk).id, 'paper', String(junk));
  }
});

test('svg ids are scoped by prefix', async () => {
  const { PLANE_THEMES } = await loadAnimationThemes();
  for (const theme of PLANE_THEMES) {
    for (const prefix of ['a-', 'b-']) {
      const markup = theme.svg(prefix);
      assert.match(markup, /^<svg[\s>]/, theme.id);
      for (const [, id] of markup.matchAll(/\bid="([^"]+)"/g)) assert.ok(id.startsWith(prefix), `${theme.id}: ${id}`);
      for (const [, id] of markup.matchAll(/url\(#([^)]+)\)/g)) assert.ok(id.startsWith(prefix), `${theme.id}: url ${id}`);
    }
  }
});

test('every theme has a rope anchor inside its box and a sky', async () => {
  const { PLANE_THEMES } = await loadAnimationThemes();
  for (const theme of PLANE_THEMES) {
    const [tailX, tailY] = theme.tail;
    assert.ok(tailX >= 0 && tailX <= 120 && tailY >= 0 && tailY <= 60, theme.id);
    assert.ok(theme.rope.strokes.length >= 1, theme.id);
    assert.equal(theme.size.length, 2, theme.id);
    assert.equal(typeof theme.sky, 'string', theme.id);
  }
});

test('flight speed keeps every pass short enough for the overlay safety timer', async () => {
  const { findPlaneTheme, getPlaneFlightSpeed } = await loadAnimationThemes();
  assert.equal(getPlaneFlightSpeed(findPlaneTheme('paper'), 1280, 1900), 260);
  assert.equal(Math.round(getPlaneFlightSpeed(findPlaneTheme('rocket'), 1280, 1900) * 10) / 10, 351);
  const airshipOnWideScreen = getPlaneFlightSpeed(findPlaneTheme('airship'), 7680, 8400);
  assert.ok(8400 / airshipOnWideScreen <= 24, `pass takes ${8400 / airshipOnWideScreen}s`);
  assert.equal(getPlaneFlightSpeed(findPlaneTheme('airship'), 1280, 1900), 260 * 0.6);
});
