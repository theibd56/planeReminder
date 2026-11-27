import assert from 'node:assert/strict';
import test from 'node:test';
import { createTranslator } from '../extension/lib/i18n.js';
import { PLANE_THEME_IDS } from '../extension/lib/plane-themes.js';
import { mountThemePicker } from '../extension/popup/themes.js';

function element(tagName = 'div') {
  const handlers = {};
  const attributes = {};
  return {
    tagName, children: [], textContent: '', innerHTML: '', className: '', dataset: {}, style: {},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    setAttribute(name, value) { attributes[name] = String(value); },
    getAttribute(name) { return attributes[name] ?? null; },
    addEventListener(type, handler) { handlers[type] = handler; },
    fire(type, event = {}) { return handlers[type]({ preventDefault() {}, ...event }); },
  };
}

function mountWith(savedSetting, language = 'en') {
  const picker = element();
  const saved = [];
  const document = { getElementById: (id) => (id === 'theme-picker' ? picker : null), createElement: element };
  const controls = mountThemePicker(document, {
    getSetting: async () => savedSetting,
    saveSetting: async (value) => { saved.push(value); },
    getTranslate: () => createTranslator(language),
  });
  const nameOf = (tile) => tile.children.find(({ className }) => className === 'theme-picker__name').textContent;
  const checked = () => picker.children.filter((tile) => tile.getAttribute('aria-checked') === 'true').map(({ dataset }) => dataset.theme);
  return { picker, saved, controls, nameOf, checked };
}

test('renders ten tiles with translated names', async () => {
  const { picker, controls, nameOf } = mountWith('paper');
  await controls.render();
  assert.deepEqual(picker.children.map(({ dataset }) => dataset.theme), [...PLANE_THEME_IDS, 'random']);
  assert.deepEqual(picker.children.map(nameOf), [
    'Paper', 'Rocket', 'Biplane', 'Airship', 'Notebook', 'Pixel', 'UFO', 'Bumblebee', 'Holiday', 'Random',
  ]);
  const rocketTile = picker.children[1];
  assert.match(JSON.stringify(rocketTile), /<svg/);
});

test('marks the saved theme and saves on click', async () => {
  const { picker, saved, controls, checked } = mountWith('rocket');
  await controls.render();
  assert.deepEqual(checked(), ['rocket']);
  await picker.children.find(({ dataset }) => dataset.theme === 'bee').fire('click');
  assert.deepEqual(saved, ['bee']);
  assert.deepEqual(checked(), ['bee']);
});

test('falls back to paper for a junk setting', async () => {
  const { controls, checked } = mountWith('junk');
  await controls.render();
  assert.deepEqual(checked(), ['paper']);
});

test('works as one tab stop with arrow keys that select', async () => {
  const { picker, saved, controls, checked } = mountWith('xmas');
  await controls.render();
  assert.deepEqual(picker.children.filter(({ tabIndex }) => tabIndex === 0).map(({ dataset }) => dataset.theme), ['xmas']);
  const press = (key, target) => picker.fire('keydown', { key, target });
  for (const tile of picker.children) tile.focus = function focus() { this.focused = true; };
  await press('ArrowRight', picker.children[8]);
  assert.deepEqual(checked(), ['random']);
  assert.equal(picker.children[9].focused, true);
  assert.equal(picker.children[9].tabIndex, 0);
  assert.equal(picker.children[8].tabIndex, -1);
  await press('ArrowRight', picker.children[9]);
  assert.deepEqual(checked(), ['paper']);
  await press('ArrowLeft', picker.children[0]);
  assert.deepEqual(checked(), ['random']);
  await press('Home', picker.children[9]);
  assert.deepEqual(checked(), ['paper']);
  await press('End', picker.children[0]);
  assert.deepEqual(saved, ['random', 'paper', 'random', 'paper', 'random']);
});
