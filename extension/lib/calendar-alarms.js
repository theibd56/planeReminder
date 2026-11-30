import { alarmTime, getReminderAlarms, parseAlarmName, REMINDER_ALARM_GRACE_MS } from './reminders.js';

const CALENDAR_ID_PREFIX = 'calendar:';
const SYNC_INTERVAL_MINUTES = 5;
export const CALENDAR_SYNC_ALARM = 'calendar-sync';

/**
 * Namespace an event alarm by its subscription and opaque occurrence ID.
 * @param {string} subscriptionId Local subscription identifier.
 * @param {string} occurrenceId Opaque occurrence identifier.
 * @returns {string} Identifier compatible with the common reminder alarm format.
 */
export function calendarAlarmId(subscriptionId, occurrenceId) {
  return `${CALENDAR_ID_PREFIX}${subscriptionId}:${occurrenceId}`;
}

/**
 * Coordinate both reminder sources in the single Chrome alarm quota.
 * @param {{alarms: object, readManual: () => Promise<Array>, readCalendars: () => Promise<Array>, now?: () => number, limit?: number}} options Scheduler dependencies.
 * @returns {object} Alarm reconciliation and alarm-to-reminder lookup.
 */
export function createAlarmScheduler({ alarms, readManual, readCalendars, now = Date.now, limit = 500 }) {
  let scheduleTail = Promise.resolve();

  /**
   * Reconcile this extension's meeting alarms and recover its periodic sync alarm.
   * @returns {Promise<void>}
   */
  function reconcile() {
    const work = scheduleTail.then(updateAlarms);
    scheduleTail = work.catch(() => {});
    return work;
  }

  /**
   * Calculate desired future alarms and apply only differences, with manual priority.
   * @returns {Promise<void>}
   */
  async function updateAlarms() {
    const [existing, reminders, calendars] = await Promise.all([alarms.getAll(), readManual(), readCalendars().catch(() => null)]);
    const snapshotTime = now();
    const actual = new Map(existing.map((alarm) => [alarm.name, alarm]));
    const grace = Math.max(...Object.values(REMINDER_ALARM_GRACE_MS));

    /** @param {string} id Alarm identity. @param {number} startsAt Meeting start. @returns {Array} Future and still-pending alarms. */
    const planMeeting = (id, startsAt) => getReminderAlarms(id, startsAt, snapshotTime - grace).filter(({ name, scheduledTime }) => (
      scheduledTime > snapshotTime || (actual.get(name)?.scheduledTime === scheduledTime
        && snapshotTime - scheduledTime <= REMINDER_ALARM_GRACE_MS[parseAlarmName(name).reminderKind])
    ));
    const manual = reminders.filter((record) => !record.isCompleted)
      .flatMap(({ id, startsAt }) => planMeeting(id, startsAt));
    const unrelated = existing.filter((alarm) => alarm.name !== CALENDAR_SYNC_ALARM && !parseAlarmName(alarm.name));
    const unverified = calendars ? [] : existing.filter((alarm) => alarm.name.startsWith(CALENDAR_ID_PREFIX));
    const capacity = Math.max(0, limit - unrelated.length - 1);
    const calendar = calendars?.flatMap(({ id, events }) => events.flatMap(
      (event) => planMeeting(calendarAlarmId(id, event.id), event.startsAt),
    )) ?? unverified;
    calendar.sort((a, b) => a.scheduledTime - b.scheduledTime || a.name.localeCompare(b.name));
    const desired = [...manual, ...calendar].slice(0, capacity);
    const wanted = new Map(desired.map((alarm) => [alarm.name, alarm.scheduledTime]));
    await Promise.all(existing.map(({ name }) => (
      parseAlarmName(name) && !wanted.has(name) ? alarms.clear(name) : undefined
    )));
    if (actual.get(CALENDAR_SYNC_ALARM)?.periodInMinutes !== SYNC_INTERVAL_MINUTES) {
      await alarms.create(CALENDAR_SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
    }
    for (const { name, scheduledTime } of desired) {
      if (actual.get(name)?.scheduledTime === scheduledTime || scheduledTime <= now()) continue;
      await alarms.create(name, { when: scheduledTime });
    }
  }

  /**
   * Resolve an alarm against current storage and reject obsolete or moved triggers.
   * @param {{name: string, scheduledTime: number}} alarm Chrome alarm.
   * @returns {Promise<object|null>} Current meeting and its reminder kind, if still valid.
   */
  async function findReminder(alarm) {
    const parsed = parseAlarmName(alarm.name);
    if (!parsed) return null;
    const { reminderId, reminderKind } = parsed;
    if (now() - alarm.scheduledTime > REMINDER_ALARM_GRACE_MS[reminderKind]) return null;
    const isCalendar = reminderId.startsWith(CALENDAR_ID_PREFIX);
    let reminder;
    if (isCalendar) {
      const [, subscriptionId, eventId] = reminderId.split(':');
      const subscription = (await readCalendars()).find(({ id }) => id === subscriptionId);
      reminder = subscription?.events.find(({ id }) => id === eventId);
    } else {
      reminder = (await readManual()).find(({ id }) => id === reminderId);
    }
    if (!reminder || reminder.isCompleted || alarmTime(reminder.startsAt, reminderKind) !== alarm.scheduledTime) return null;
    return { ...reminder, isCalendar, kind: reminderKind };
  }

  return { reconcile, findReminder };
}
