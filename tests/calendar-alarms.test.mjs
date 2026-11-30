import test from 'node:test';
import assert from 'node:assert/strict';
import { CALENDAR_SYNC_ALARM, calendarAlarmId, createAlarmScheduler } from '../extension/lib/calendar-alarms.js';
import { REMINDER_KIND, buildAlarmName, getReminderAlarms, parseAlarmName } from '../extension/lib/reminders.js';

const now = 1780000000000;
const near = { id: 'near', title: 'Near start', startsAt: now + 5 * 60e3 };
const later = { id: 'later', title: 'Later start', startsAt: now + 16 * 60e3 };

function createFakeAlarms() {
  const alarms = new Map();
  let changes = 0;
  return {
    alarms,
    get changes() { return changes; },
    api: {
      async get(name) { return alarms.get(name); },
      async getAll() { return [...alarms.values()]; },
      async clear(name) { changes++; return alarms.delete(name); },
      async create(name, info) {
        changes++;
        alarms.set(name, { name, scheduledTime: info.when, periodInMinutes: info.periodInMinutes });
      },
    },
  };
}

test('shares manual and calendar alarm timing and excludes a lead alarm when the meeting is near', () => {
  assert.deepEqual(getReminderAlarms(near.id, near.startsAt, now), [
    { name: buildAlarmName(near.id, REMINDER_KIND.AT_START), scheduledTime: near.startsAt },
  ]);
  assert.equal(getReminderAlarms(later.id, later.startsAt, now).length, 2);
  assert.deepEqual(getReminderAlarms('past', now - 1, now), []);
  assert.equal(parseAlarmName('arbitrary|at-start|extra'), null);
});

test('startup recreates future alarms and periodic sync, while identical snapshots cause no alarm churn', async () => {
  const fake = createFakeAlarms();
  const alpha = { id: 'alpha', events: [near] };
  const beta = { id: 'beta', events: [near, later] };
  const scheduler = createAlarmScheduler({ alarms: fake.api, readManual: async () => [later],
    readCalendars: async () => [alpha, beta], now: () => now });
  await scheduler.reconcile();
  const names = [...fake.alarms.keys()];
  assert.equal(fake.alarms.get(CALENDAR_SYNC_ALARM).periodInMinutes, 5);
  assert.ok(names.includes(buildAlarmName(calendarAlarmId(alpha.id, near.id), REMINDER_KIND.AT_START)));
  assert.ok(names.includes(buildAlarmName(calendarAlarmId(beta.id, near.id), REMINDER_KIND.AT_START)));
  assert.ok(names.includes(buildAlarmName(later.id, REMINDER_KIND.BEFORE_START)));
  const afterFirst = fake.changes;
  await scheduler.reconcile();
  assert.equal(fake.changes, afterFirst);
});

test('moves and cancels only affected calendar alarms and ignores a stale arrival', async () => {
  const fake = createFakeAlarms();
  const alpha = { id: 'alpha', events: [near, later] };
  const beta = { id: 'beta', events: [near] };
  const scheduler = createAlarmScheduler({ alarms: fake.api, readManual: async () => [later],
    readCalendars: async () => [alpha, beta], now: () => now });
  await scheduler.reconcile();
  const movedAlarmName = buildAlarmName(calendarAlarmId('alpha', near.id), REMINDER_KIND.AT_START);
  const oldAlarm = fake.alarms.get(movedAlarmName);
  alpha.events = [{ ...near, title: 'Renamed', startsAt: now + 12 * 60e3 }];
  await scheduler.reconcile();
  assert.equal(fake.alarms.get(movedAlarmName).scheduledTime, now + 12 * 60e3);
  assert.equal(fake.alarms.has(buildAlarmName(calendarAlarmId('alpha', later.id), REMINDER_KIND.AT_START)), false);
  assert.equal(fake.alarms.has(buildAlarmName(calendarAlarmId('beta', near.id), REMINDER_KIND.AT_START)), true);
  assert.equal(await scheduler.findReminder(oldAlarm), null);
  assert.deepEqual(await scheduler.findReminder(fake.alarms.get(movedAlarmName)), {
    id: near.id, title: 'Renamed', startsAt: now + 12 * 60e3, isCalendar: true, kind: REMINDER_KIND.AT_START,
  });
});

test('evicts calendar alarms for new manual reminders and favors earliest calendar alarm time', async () => {
  const fake = createFakeAlarms();
  const manual = [];
  const scheduler = createAlarmScheduler({ alarms: fake.api, readManual: async () => manual,
    readCalendars: async () => [{ id: 'alpha', events: [later, near] }], now: () => now, limit: 4 });
  await fake.api.create('unrelated', { when: now + 1000 });
  await scheduler.reconcile();
  assert.deepEqual([...fake.alarms.keys()], [
    'unrelated', CALENDAR_SYNC_ALARM,
    buildAlarmName(calendarAlarmId('alpha', near.id), REMINDER_KIND.AT_START),
    buildAlarmName(calendarAlarmId('alpha', later.id), REMINDER_KIND.BEFORE_START),
  ]);
  manual.push(later);
  await scheduler.reconcile();
  assert.deepEqual([...fake.alarms.keys()], [
    'unrelated', CALENDAR_SYNC_ALARM, buildAlarmName(later.id, REMINDER_KIND.BEFORE_START), buildAlarmName(later.id, REMINDER_KIND.AT_START),
  ]);
});

test('keeps unchanged delayed alarms without recreating delivered or cancelled alarms', async () => {
  const fake = createFakeAlarms();
  const alpha = { id: 'alpha', events: [near] };
  let time = now;
  const scheduler = createAlarmScheduler({ alarms: fake.api, readManual: async () => [],
    readCalendars: async () => [alpha], now: () => time });
  await scheduler.reconcile();
  const name = buildAlarmName(calendarAlarmId('alpha', near.id), REMINDER_KIND.AT_START);
  const alarm = fake.alarms.get(name);
  time = near.startsAt + 10000;
  await scheduler.reconcile();
  assert.deepEqual(fake.alarms.get(name), alarm);
  assert.equal((await scheduler.findReminder(alarm)).title, near.title);
  fake.alarms.delete(name);
  await scheduler.reconcile();
  assert.equal(fake.alarms.has(name), false);
  fake.alarms.set(name, alarm);
  alpha.events = [];
  await scheduler.reconcile();
  assert.equal(fake.alarms.has(name), false);
});
