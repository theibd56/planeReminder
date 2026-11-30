export const REMINDER_LEAD_TIME_MINUTES = 10;

export const REMINDER_KIND = {
  BEFORE_START: 'before-start',
  AT_START: 'at-start',
};
export const REMINDER_ALARM_GRACE_MS = {
  [REMINDER_KIND.BEFORE_START]: 5 * 60e3,
  [REMINDER_KIND.AT_START]: 15 * 60e3,
};

const REMINDERS_STORAGE_KEY = 'reminders';
const ALARM_NAME_SEPARATOR = '|';
const MILLISECONDS_PER_MINUTE = 60e3;
const MILLISECONDS_PER_DAY = 864e5;
let manualWriteTail = Promise.resolve();

export async function getReminders() {
  const { [REMINDERS_STORAGE_KEY]: storedReminders = [] } = await chrome.storage.local.get(REMINDERS_STORAGE_KEY);
  return storedReminders;
}

/**
 * Serialize manual reminder changes against the latest saved list.
 * @template T
 * @param {(reminders: Array) => T} update In-place update to the list.
 * @returns {Promise<T>} Update result after storage completes.
 */
function updateReminders(update) {
  const work = manualWriteTail.then(async () => {
    const reminders = await getReminders();
    const result = update(reminders);
    await saveRemindersSortedByStartTime(reminders);
    return result;
  });
  manualWriteTail = work.catch(() => {});
  return work;
}

/**
 * Persist the supplied list in chronological order.
 * @param {Array} reminders Manual reminders, sorted in place.
 * @returns {Promise<void>}
 */
async function saveRemindersSortedByStartTime(reminders) {
  reminders.sort((firstReminder, secondReminder) => firstReminder.startsAt - secondReminder.startsAt);
  await chrome.storage.local.set({ [REMINDERS_STORAGE_KEY]: reminders });
}

/**
 * Add a manual reminder to storage; the background reconciles its alarms.
 * @param {{title: string, startsAt: number}} details Meeting details.
 * @returns {Promise<object>} Saved reminder.
 */
export async function addReminder({ title, startsAt }) {
  const newReminder = { id: crypto.randomUUID(), title: title.trim(), startsAt, isCompleted: false };
  await updateReminders((reminders) => reminders.push(newReminder));
  return newReminder;
}

/**
 * Remove a manual reminder by ID.
 * @param {string} reminderId Manual record ID.
 * @returns {Promise<void>}
 */
export async function removeReminder(reminderId) {
  await updateReminders((reminders) => {
    const index = reminders.findIndex((reminder) => reminder.id === reminderId);
    if (index >= 0) reminders.splice(index, 1);
  });
}

/**
 * Mark a delivered manual start alarm completed.
 * @param {string} reminderId Manual record ID.
 * @returns {Promise<void>}
 */
export async function markReminderCompleted(reminderId) {
  await updateReminders((reminders) => {
    const completedReminder = reminders.find((reminder) => reminder.id === reminderId);
    if (completedReminder) completedReminder.isCompleted = true;
  });
}

export function buildAlarmName(reminderId, reminderKind) {
  return `${reminderId}${ALARM_NAME_SEPARATOR}${reminderKind}`;
}

/**
 * Decode a one-shot meeting alarm name.
 * @param {string} alarmName Chrome alarm name.
 * @returns {{reminderId: string, reminderKind: string}|null} Meeting reference if recognized.
 */
export function parseAlarmName(alarmName) {
  const [reminderId, reminderKind, extra] = alarmName.split(ALARM_NAME_SEPARATOR);
  const isKnownReminderKind = Object.values(REMINDER_KIND).includes(reminderKind);
  return reminderId && isKnownReminderKind && extra === undefined ? { reminderId, reminderKind } : null;
}

/**
 * Compute the trigger time for either kind of meeting alarm.
 * @param {number} startsAt Start timestamp in epoch milliseconds.
 * @param {string} reminderKind One of REMINDER_KIND.
 * @returns {number} The intended trigger timestamp.
 */
export function alarmTime(startsAt, reminderKind) {
  return reminderKind === REMINDER_KIND.BEFORE_START
    ? startsAt - REMINDER_LEAD_TIME_MINUTES * MILLISECONDS_PER_MINUTE : startsAt;
}

/**
 * Plan the still-future alarms for a manual or calendar meeting.
 * @param {string} id Opaque alarm identity.
 * @param {number} startsAt Meeting start in epoch milliseconds.
 * @param {number} now Snapshot timestamp.
 * @returns {Array<{name: string, scheduledTime: number}>} Due times in order.
 */
export function getReminderAlarms(id, startsAt, now) {
  const alarms = [];
  for (const kind of Object.values(REMINDER_KIND)) {
    const scheduledTime = alarmTime(startsAt, kind);
    if (scheduledTime > now) alarms.push({ name: buildAlarmName(id, kind), scheduledTime });
  }
  return alarms;
}

/**
 * Drop yesterday's manual reminders on browser startup.
 * @returns {Promise<void>}
 */
export async function pruneOldReminders() {
  await updateReminders((reminders) => {
    const oldestKeptStartTimestamp = Date.now() - MILLISECONDS_PER_DAY;
    const recentReminders = reminders.filter((reminder) => reminder.startsAt > oldestKeptStartTimestamp);
    reminders.splice(0, reminders.length, ...recentReminders);
  });
}

export function formatTimeOfDay(timestamp, locale) {
  return new Date(timestamp).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}
