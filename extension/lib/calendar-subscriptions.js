import { fetchCalendar, normalizeFeedUrl } from './ical-feed.js';
import { REMINDER_ALARM_GRACE_MS, REMINDER_KIND } from './reminders.js';

export const CALENDAR_STORAGE_KEY = 'calendarSubscriptions';
const MAX_SUBSCRIPTIONS = 10;
const FEED_ERROR_CODES = ['invalid-url', 'invalid-feed', 'feed-unavailable', 'duplicate-feed', 'calendar-limit'];

/**
 * Check that a message originated from the extension's top-level popup document.
 * @param {chrome.runtime.MessageSender} sender Message metadata supplied by Chrome.
 * @param {string} extensionId Current extension ID.
 * @param {string} popupUrl Canonical URL of the popup without its query.
 * @returns {boolean} Whether calendar controls can be served.
 */
export function isPopupMessage(sender, extensionId, popupUrl) {
  if (sender?.id !== extensionId || typeof sender.url !== 'string' || (sender.frameId ?? 0) !== 0) return false;
  try {
    const url = new URL(sender.url);
    const expected = new URL(popupUrl);
    return url.protocol === expected.protocol && url.host === expected.host && url.pathname === expected.pathname
      && (!sender.origin || sender.origin === `${expected.protocol}//${expected.host}`);
  } catch {
    return false;
  }
}

/**
 * Map a failure to one of the localized, secret-free popup status codes.
 * @param {unknown} error Raw error from storage, where applicable, or the feed module.
 * @returns {string} Public error code.
 */
export function calendarErrorCode(error) {
  return FEED_ERROR_CODES.includes(error?.message) ? error.message : 'feed-unavailable';
}

/**
 * Own subscription access in the service worker. Writes are serialized without blocking
 * user actions on network requests.
 * @param {{storage: chrome.storage.LocalStorageArea, storageReady?: Promise<boolean>, loadFeed?: typeof fetchCalendar, now?: () => number}} options Dependencies.
 * @returns {object} Trusted read, list, add, refresh, refreshAll and disconnect operations.
 */
export function createCalendarSubscriptions({
  storage, storageReady = storage.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).then(() => true, () => false),
  loadFeed = fetchCalendar, now = Date.now,
}) {
  const pendingAdds = new Set();
  const pendingRefreshes = new Map();
  let writeTail = Promise.resolve();

  /**
   * Serialize a state operation, allowing the queue to continue after an error.
   * @template T
   * @param {() => Promise<T>} operation Storage work without network waits.
   * @returns {Promise<T>} Result of the operation.
   */
  function lock(operation) {
    const work = writeTail.then(operation);
    writeTail = work.catch(() => {});
    return work;
  }

  /**
   * Read a trusted snapshot for alarm planning.
   * @returns {Promise<Array>} Subscription records including private URL and event data.
   */
  async function read() {
    if (!await storageReady) throw new Error('feed-unavailable');
    const { [CALENDAR_STORAGE_KEY]: subscriptions = [] } = await storage.get(CALENDAR_STORAGE_KEY);
    return subscriptions;
  }

  /**
   * Persist subscriptions atomically under the write lock.
   * @param {Array} subscriptions Complete replacement records.
   * @returns {Promise<void>}
   */
  async function save(subscriptions) {
    await storage.set({ [CALENDAR_STORAGE_KEY]: subscriptions });
  }

  /**
   * Get the fields shown in the popup.
   * @returns {Promise<Array<{id: string, name: string, lastSuccess: number, error: boolean}>>} Display records.
   */
  async function list() {
    return (await read()).map(({ id, name, lastSuccess, error }) => ({ id, name, lastSuccess, error }));
  }

  /**
   * Validate and add a unique subscription after its first successful feed request.
   * @param {{url: string, name?: string}} options User-entered URL and optional display name.
   * @returns {Promise<void>}
   */
  async function add({ url: input, name }) {
    const url = normalizeFeedUrl(input);
    await lock(async () => {
      const stored = await read();
      if (pendingAdds.has(url) || stored.some((subscription) => subscription.url === url)) throw new Error('duplicate-feed');
      if (stored.length + pendingAdds.size >= MAX_SUBSCRIPTIONS) throw new Error('calendar-limit');
      pendingAdds.add(url);
    });

    try {
      const events = await loadFeed(url, { now });
      const label = typeof name === 'string' ? name.slice(0, 255).trim() : '';
      await lock(async () => save([
        ...await read(), {
          id: crypto.randomUUID(), name: label || new URL(url).hostname, url, events, lastSuccess: now(), error: false,
        },
      ]));
    } finally {
      pendingAdds.delete(url);
    }
  }

  /**
   * Refresh one subscription, coalescing overlapping refreshes and retaining the last good snapshot.
   * @param {string} id Subscription ID.
   * @returns {Promise<void>}
   */
  function refresh(id) {
    const active = pendingRefreshes.get(id);
    if (active) return active.work;
    const controller = new AbortController();

    /** @returns {Promise<void>} Saves a snapshot or error when the subscription still exists. */
    async function sync() {
      const subscription = (await read()).find((item) => item.id === id);
      if (!subscription || controller.signal.aborted) return;
      let result;
      let failure;
      try {
        const events = await loadFeed(subscription.url, {
          now, signal: controller.signal, recentStartsMs: REMINDER_ALARM_GRACE_MS[REMINDER_KIND.AT_START],
        });
        result = { events, lastSuccess: now(), error: false };
      } catch (error) {
        failure = calendarErrorCode(error);
        result = { error: true };
      }

      await lock(async () => {
        const existing = await read();
        const index = existing.findIndex((item) => item.id === id);
        if (controller.signal.aborted || index < 0) return;
        const previous = existing[index];
        existing[index] = { ...previous, ...result };
        try {
          await save(existing);
        } catch {
          failure = 'feed-unavailable';
          existing[index] = { ...previous, error: true };
          await save(existing).catch(() => {});
        }
      });
      if (failure && !controller.signal.aborted) throw new Error(failure);
    }

    const work = sync().finally(() => pendingRefreshes.delete(id));
    pendingRefreshes.set(id, { controller, work });
    return work;
  }

  /**
   * Refresh all subscriptions independently. Feed failures are recorded per subscription.
   * @returns {Promise<void>}
   */
  async function refreshAll() {
    const subscriptions = await read();
    await Promise.allSettled(subscriptions.map(({ id }) => refresh(id)));
  }

  /**
   * Remove one subscription and abort any refresh already in flight.
   * @param {string} id Subscription ID.
   * @returns {Promise<void>}
   */
  async function disconnect(id) {
    await lock(async () => {
      const subscriptions = await read();
      if (!subscriptions.some((item) => item.id === id)) return;
      await save(subscriptions.filter((item) => item.id !== id));
      pendingRefreshes.get(id)?.controller.abort();
    });
  }

  return { add, disconnect, list, read, refresh, refreshAll };
}
