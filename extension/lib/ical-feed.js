import ICAL, { withRecurrenceBudget } from '../vendor/ical.js';
import { CALENDAR_MAX_RESPONSE_BYTES, readCalendarBody } from './calendar-network.js';

const FEED_TIMEOUT_MS = 12_000;
const DAY_MS = 86_400_000;
const LOOKAHEAD_MS = 7 * DAY_MS;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}Z?)?$/;
const URL_PATTERN = /^(?:https|webcal):\/\//i;
const FREQUENCIES = new Set(['SECONDLY', 'MINUTELY', 'HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);
const RULE_PARTS = new Set([
  'freq', 'count', 'interval', 'wkst', 'until', 'bysecond', 'byminute', 'byhour',
  'byday', 'bymonthday', 'byyearday', 'byweekno', 'bymonth', 'bysetpos',
]);

/**
 * Canonicalize a direct HTTPS or webcal feed URL while retaining its path and query.
 * @param {string} input URL entered in the popup or read from trusted storage.
 * @returns {string} Canonical HTTPS URL without a fragment.
 * @throws {Error} A safe invalid-url code for unsupported addresses.
 */
export function normalizeFeedUrl(input) {
  try {
    if (typeof input !== 'string' || input.length > 4096 || !URL_PATTERN.test(input.trim())) throw new Error();
    const url = new URL(input.trim().replace(/^webcal:/i, 'https:'));
    const hostname = url.hostname.replace(/\.$/, '');
    if (url.username || url.password || !hostname.includes('.') || /^(?:[\d.]+)$/.test(hostname)
      || /\.(?:localhost|local|internal|lan|home|arpa)$/i.test(hostname)) throw new Error();
    url.hostname = hostname;
    url.hash = '';
    return url.href;
  } catch {
    throw new Error('invalid-url');
  }
}

/**
 * Bound line lengths and component nesting before invoking the iCalendar parser.
 * @param {string} text Decoded response body.
 * @returns {string} Unfolded calendar text.
 */
function checkStructure(text) {
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.trim().split(/\r?\n/);
  if (lines.length > 50_000 || !/^BEGIN:VCALENDAR$/i.test(lines[0]) || !/^END:VCALENDAR$/i.test(lines.at(-1))) {
    throw new Error();
  }
  const stack = [];
  for (const [index, line] of lines.entries()) {
    if (line.length > 8192 || /[\0-\x08\x0B-\x0C\x0E-\x1F]/.test(line)) throw new Error();
    const boundary = /^(BEGIN|END):([\w-]+)$/i.exec(line);
    if (!boundary) continue;
    const name = boundary[2].toLowerCase();
    if (boundary[1].toUpperCase() === 'BEGIN') {
      if (stack.length >= 3 || (stack.length && name === 'vcalendar') || (!stack.length && name !== 'vcalendar')) {
        throw new Error();
      }
      stack.push(name);
    } else if (stack.pop() !== name || (!stack.length && index !== lines.length - 1)) throw new Error();
  }
  if (stack.length) throw new Error();
  return unfolded;
}

/**
 * Convert an ICAL time to a timestamp, using the device's zone for floating time.
 * @param {ICAL.Time} time The hydrated calendar value.
 * @returns {number} Milliseconds since the Unix epoch.
 */
function timestamp(time) {
  if (time.zone !== ICAL.Timezone.localTimezone) return time.toUnixTime() * 1000;
  const date = new Date(0);
  date.setFullYear(time.year, time.month - 1, time.day);
  date.setHours(time.hour, time.minute, time.second, 0);
  return date.getTime();
}

/**
 * Read the offset of an IANA zone at a specific instant.
 * @param {Intl.DateTimeFormat} formatter Zone formatter using shortOffset.
 * @param {number} instant Epoch milliseconds.
 * @returns {number} Offset in seconds east of UTC.
 */
function readOffset(formatter, instant) {
  const label = formatter.formatToParts(instant).find((part) => part.type === 'timeZoneName').value;
  if (label === 'GMT') return 0;
  const [, sign, hours, minutes, seconds] = /^GMT([+-])(\d+)(?::(\d+))?(?::(\d+))?$/.exec(label);
  return (sign === '-' ? -1 : 1) * (+hours * 3600 + +(minutes || 0) * 60 + +(seconds || 0));
}

/**
 * Resolve supplied VTIMEZONE definitions before consulting the device's IANA database.
 * @param {ICAL.Component} root Calendar root whose timezone resolver is extended.
 * @param {() => void} charge Shared expansion budget callback.
 * @returns {void}
 */
function resolveTimezones(root, charge) {
  const findEmbeddedZone = root.getTimeZoneByID.bind(root);
  const platformZones = new Map();
  root.getTimeZoneByID = (tzid) => {
    charge();
    if (typeof tzid !== 'string' || !tzid || tzid.length > 255) throw new Error();
    if (platformZones.has(tzid)) return platformZones.get(tzid);
    const embedded = findEmbeddedZone(tzid);
    if (embedded) return embedded;
    const formatter = new Intl.DateTimeFormat('en-US', { timeZone: tzid, timeZoneName: 'shortOffset' });
    const zone = new ICAL.Timezone({ tzid });
    zone.utcOffset = (time) => {
      charge();
      const wall = time.convertToZone(ICAL.Timezone.localTimezone).toUnixTime() * 1000;
      const previous = readOffset(formatter, wall - DAY_MS);
      const following = readOffset(formatter, wall + DAY_MS);
      if (previous === following || readOffset(formatter, wall - previous * 1000) === previous) return previous;
      return following > previous ? previous : following;
    };
    platformZones.set(tzid, zone);
    return zone;
  };
}

/**
 * Validate date and recurrence input that drives expansion, before hydration.
 * @param {ICAL.Component} component An event or timezone observance.
 * @param {() => void} charge Shared expansion budget callback.
 * @returns {void}
 */
function checkExpansionProperties(component, charge) {
  for (const [name, , type, ...values] of component.jCal[1]) {
    charge();
    if (['dtstart', 'recurrence-id', 'exdate', 'rdate'].includes(name)) {
      if (!['date', 'date-time', ...(name === 'rdate' ? ['period'] : [])].includes(type) || !values.length || values.length > 512) {
        throw new Error();
      }
      for (const value of values) {
        charge();
        const date = type === 'period' ? value[0] : value;
        const instant = Date.parse(typeof date === 'string' && date.length > 10 && !date.endsWith('Z') ? date + 'Z' : date);
        if (typeof date !== 'string' || !DATE_PATTERN.test(date)
          || Number(date.slice(0, 4)) < 100 || Number(date.slice(0, 4)) > 9999
          || !Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== date.slice(0, 10)) {
          throw new Error();
        }
      }
    }
    if (name === 'rrule') {
      const [rule] = values;
      if (type !== 'recur' || !rule || !FREQUENCIES.has(rule.freq)
        || (rule.interval !== undefined && (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 10_000))
        || Object.values(rule).some((value) => Array.isArray(value) && value.length > 366)) throw new Error();
      for (const key of Object.keys(rule)) {
        if (!RULE_PARTS.has(key)) delete rule[key];
      }
    }
    if (['tzoffsetfrom', 'tzoffsetto'].includes(name) && (type !== 'utc-offset' || !/^[+-](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(values[0]))) {
      throw new Error();
    }
  }
}

/**
 * Group event masters and detached instances by UID, preferring the last component at the highest sequence.
 * @param {ICAL.Component[]} components VEVENTs in feed order.
 * @param {() => void} charge Shared expansion budget callback.
 * @returns {Map} Events indexed by UID and original instance time.
 */
function groupEvents(components, charge) {
  const groups = new Map();
  for (const component of components) {
    charge();
    checkExpansionProperties(component, charge);
    const uid = component.getFirstPropertyValue('uid');
    if (typeof uid !== 'string' || !uid.trim() || uid.length > 1024) throw new Error();
    const recurrenceProperty = component.getFirstProperty('recurrence-id');
    const original = recurrenceProperty?.getFirstValue();
    const start = component.getFirstPropertyValue('dtstart');
    const cancelled = component.getFirstPropertyValue('status')?.toUpperCase() === 'CANCELLED';
    if (!start && !cancelled) throw new Error();
    const key = original ? timestamp(original) : null;
    const group = groups.get(uid) ?? new Map();
    const sequence = component.getFirstPropertyValue('sequence') ?? 0;
    if (!group.has(key) || group.get(key).sequence <= sequence) {
      group.set(key, {
        component, sequence, original, start, cancelled,
        title: String(component.getFirstPropertyValue('summary') ?? '').trim().slice(0, 140),
        isRange: recurrenceProperty?.getParameter('range')?.toUpperCase() === 'THISANDFUTURE',
      });
    }
    groups.set(uid, group);
  }
  return groups;
}

/**
 * Combine DTSTART, RRULE and RDATE with exact and range edits and exclusions for one UID.
 * @param {Map} group One grouped event series.
 * @param {number} now Start of the exclusive scheduling window.
 * @param {number} deadline End of the inclusive scheduling window.
 * @param {() => void} charge Shared expansion budget callback.
 * @returns {Map} Start/title pairs keyed by original occurrence timestamp or null for one-off events.
 */
function expandGroup(group, now, deadline, charge) {
  const occurrences = new Map();
  const master = group.get(null);
  if (master?.cancelled || master?.start?.isDate) return occurrences;
  const detached = [...group].filter(([key]) => key !== null);
  const exclusions = master?.component.getAllProperties('exdate').flatMap((property) => property.getValues()) ?? [];
  const excludedTimes = new Set(exclusions.filter((time) => !time.isDate).map(timestamp));
  const excludedDates = new Set(exclusions.filter((time) => time.isDate).map((time) => time.toString()));
  const rangeEdits = detached.filter(([, edit]) => edit.isRange).sort(([a], [b]) => a - b);
  const originalDeadline = rangeEdits.reduce((limit, [key, edit]) => (
    edit.start && !edit.start.isDate ? Math.max(limit, deadline + key - timestamp(edit.start) + 2 * DAY_MS) : limit
  ), deadline);

  /** @param {ICAL.Time} start Adjusted start. @param {string} title Text label. @param {?number} key Original timestamp. @returns {void} */
  const addOccurrence = (start, title, key) => {
    charge();
    if (!start || start.isDate) return;
    const startsAt = timestamp(start);
    if (startsAt > now && startsAt <= deadline) occurrences.set(key, { title, startsAt });
  };

  if (master) {
    const rules = master.component.getAllProperties('rrule');
    const rdates = master.component.getAllProperties('rdate').flatMap((property) => property.getValues());
    const isRecurring = rules.length > 0 || rdates.length > 0 || detached.length > 0;
    /** @param {ICAL.Time} original Unmodified start. @returns {void} */
    const addOriginal = (original) => {
      charge();
      const key = timestamp(original);
      if (group.has(key) || excludedTimes.has(key) || excludedDates.has(original.toString().slice(0, 10))) return;
      const range = rangeEdits.findLast(([from]) => from <= key)?.[1];
      if (range?.cancelled || range?.start?.isDate) return;
      const adjusted = original.clone();
      if (range) {
        adjusted.zone = range.start.zone;
        adjusted.addDuration(range.start.subtractDate(range.original));
      }
      addOccurrence(adjusted, range?.title || master.title, isRecurring ? key : null);
    };
    if (rules.length > 1 || rangeEdits.length > 128) throw new Error();
    addOriginal(master.start);
    for (const date of rdates) addOriginal(date.start ?? date);
    for (const rule of rules) {
      const iterator = rule.getFirstValue().iterator(master.start);
      for (let i = 0; ; i++) {
        if (i >= 20_000) throw new Error();
        const next = iterator.next();
        if (!next || timestamp(next) > originalDeadline) break;
        addOriginal(next);
      }
    }
  }
  for (const [key, edit] of detached) {
    if (!edit.cancelled && !edit.original.isDate && !excludedTimes.has(key)
      && !excludedDates.has(edit.original.toString().slice(0, 10))) {
      addOccurrence(edit.start, edit.title || master?.title || '', key);
    }
  }
  return occurrences;
}

/**
 * Parse a calendar into a seven-day snapshot with opaque stable occurrence IDs.
 * @param {string} text Calendar feed body.
 * @param {number} now Current epoch milliseconds.
 * @param {number} [recentStartsMs=0] Retention of recent starts for matching already scheduled alarms.
 * @returns {Promise<Array<{id: string, title: string, startsAt: number}>>} Timed future events.
 * @throws {Error} A safe invalid-feed code if parsing, validation or limits fail.
 */
export async function parseCalendar(text, now, recentStartsMs = 0) {
  try {
    if (text.length > CALENDAR_MAX_RESPONSE_BYTES) throw new Error();
    const entries = withRecurrenceBudget((charge) => {
      const data = ICAL.parse(checkStructure(text));
      charge();
      if (data[0] !== 'vcalendar') throw new Error();
      const root = new ICAL.Component(data);
      if (root.getFirstPropertyValue('version') !== '2.0') throw new Error();
      const zones = root.getAllSubcomponents('vtimezone');
      const events = root.getAllSubcomponents('vevent');
      if (zones.length > 64 || events.length > 8000) throw new Error();
      for (const zone of zones) {
        const observances = zone.getAllSubcomponents();
        if (!zone.hasProperty('tzid') || observances.length > 128) throw new Error();
        for (const observance of observances) checkExpansionProperties(observance, charge);
      }
      resolveTimezones(root, charge);
      const records = [];
      for (const [uid, eventsByTime] of groupEvents(events, charge)) {
        for (const [original, entry] of expandGroup(eventsByTime, now - recentStartsMs, now + LOOKAHEAD_MS, charge)) {
          if (records.length >= 4000) throw new Error();
          records.push({ identity: JSON.stringify([uid, original]), ...entry });
        }
      }
      records.sort((a, b) => a.startsAt - b.startsAt);
      return [...records.filter(({ startsAt }) => startsAt <= now).slice(-500),
        ...records.filter(({ startsAt }) => startsAt > now).slice(0, 1000)];
    });
    return await Promise.all(entries.map(async ({ identity, ...event }) => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
      const id = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      return { id, ...event };
    }));
  } catch {
    throw new Error('invalid-feed');
  }
}

/**
 * Fetch and parse one user-supplied direct feed without ambient identity or redirects.
 * @param {string} url Subscription URL.
 * @param {{fetchFeed?: typeof fetch, timeoutMs?: number, now?: () => number, signal?: AbortSignal, recentStartsMs?: number}} [options] Fetch and lifetime controls.
 * @returns {Promise<Array<{id: string, title: string, startsAt: number}>>} Validated snapshot.
 * @throws {Error} A safe code for a bad address, unavailable feed or invalid feed body.
 */
export async function fetchCalendar(url, {
  fetchFeed = fetch, timeoutMs = FEED_TIMEOUT_MS, now = Date.now, signal, recentStartsMs,
} = {}) {
  const address = normalizeFeedUrl(url);
  const controller = new AbortController();
  const lifetime = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let text;
  try {
    const response = await fetchFeed(address, {
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store', signal: lifetime,
    });
    if (!response.ok || lifetime.aborted) throw new Error('feed-unavailable');
    text = await readCalendarBody(response, lifetime);
  } catch (error) {
    throw new Error(error instanceof RangeError ? 'invalid-feed' : 'feed-unavailable');
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
  return parseCalendar(text, now(), recentStartsMs);
}
