import assert from 'node:assert/strict';
import test from 'node:test';
import { mountPopupTabs, getReminderViews } from '../extension/popup/views.js';

test('shows one panel and wraps arrow navigation with a single tab stop', () => {
  const panels = [{}, {}, {}];
  const buttons = panels.map((_, index) => ({
    id: `tab-${index}`,
    getAttribute: () => String(index),
    setAttribute(name, value) { this[name] = value; },
    focus() { this.focused = true; },
  }));
  const listeners = {};
  mountPopupTabs({
    ownerDocument: { getElementById: (id) => panels[Number(id)] },
    querySelectorAll: () => buttons,
    addEventListener: (type, handler) => { listeners[type] = handler; },
  });
  assert.deepEqual(panels.map(({ hidden }) => hidden), [false, true, true]);
  listeners.keydown({ target: buttons[0], key: 'ArrowLeft', preventDefault() {} });
  assert.deepEqual(panels.map(({ hidden }) => hidden), [true, true, false]);
  assert.deepEqual(buttons.map(({ tabIndex }) => tabIndex), [-1, -1, 0]);
  assert.equal(buttons[2].focused, true);
  listeners.click({ target: buttons[1] });
  assert.equal(buttons[1]['aria-selected'], 'true');
  assert.equal(panels[1].hidden, false);
});

test('keeps the tallest seen popup height when switching to a shorter panel', () => {
  const panels = [{}, {}];
  const buttons = panels.map((_, index) => ({
    getAttribute: () => String(index), setAttribute() {}, focus() {},
  }));
  const body = { style: {}, offsetHeight: 500 };
  const listeners = {};
  mountPopupTabs({
    ownerDocument: { body, getElementById: (id) => panels[Number(id)] },
    querySelectorAll: () => buttons,
    addEventListener: (type, handler) => { listeners[type] = handler; },
  });
  body.offsetHeight = 520;
  listeners.click({ target: buttons[1] });
  assert.equal(body.style.minHeight, '520px');
  body.offsetHeight = 200;
  listeners.click({ target: buttons[0] });
  assert.equal(body.style.minHeight, '520px');
});

test('limits home to five future reminders while all includes both sources and retained past entries', () => {
  const manual = [8, 3, 5, 1, 0, 9].map((startsAt) => ({ startsAt, id: `m${startsAt}`, isCompleted: startsAt === 1 }));
  const calendar = [10, 2, 6, 4].map((startsAt) => ({ startsAt, id: `c${startsAt}`, source: 'Calendar' }));
  const views = getReminderViews(manual, calendar, 0);
  assert.deepEqual(views.nearest.map(({ id }) => id), ['c2', 'm3', 'c4', 'm5', 'c6']);
  assert.deepEqual(views.all.map(({ id }) => id), ['c2', 'm3', 'c4', 'm5', 'c6', 'm8', 'm9', 'c10', 'm1', 'm0']);
  assert.equal(views.all[0].isCalendar, true);
  assert.equal(views.all[1].isCalendar, false);
});
