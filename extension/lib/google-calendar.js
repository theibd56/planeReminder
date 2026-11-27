import { REMINDER_ALARM_GRACE_MS, REMINDER_KIND } from './reminders.js';
import { readCalendarBody } from './calendar-network.js';

const GOOGLE_STORAGE_KEY = 'googleCalendar';
const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.events.owned.readonly';
const EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const LOOKAHEAD_MS = 7 * 86_400_000;
const API_TIMEOUT_MS = 12_000;
const MAX_PAGES = 20;
const MAX_EVENTS = 1000;
const TIMED_START = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;
const API_OPTIONS = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' };
const GOOGLE_ERRORS = new Set([
  'google-calendar-unavailable', 'google-calendar-unconfigured', 'google-calendar-auth',
  'google-calendar-sync', 'google-calendar-busy',
]);

/**
 * Return a stable display error without Chrome or Google response details.
 * @param {unknown} error Failure from the authorization or sync operation.
 * @returns {string} Public error code.
 */
export function googleCalendarError(error) {
  return GOOGLE_ERRORS.has(error?.message) ? error.message : 'google-calendar-sync';
}

/**
 * Read a bounded snapshot of the authorized primary calendar.
 * @param {typeof fetch} fetchGoogle HTTP client.
 * @param {string} token Chrome-managed bearer token.
 * @param {number} now Snapshot time in milliseconds.
 * @param {AbortSignal} signal Sync cancellation signal.
 * @returns {Promise<Array<{id: string, title: string, startsAt: number}>|null>} Opaque event data, or null when Google rejects the token.
 */
async function loadEvents(fetchGoogle, token, now, signal) {
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(API_TIMEOUT_MS)]);
  const firstStart = now - REMINDER_ALARM_GRACE_MS[REMINDER_KIND.AT_START];
  const lastStart = now + LOOKAHEAD_MS;
  const url = new URL(EVENTS_URL);
  url.search = new URLSearchParams({
    timeMin: new Date(firstStart).toISOString(), timeMax: new Date(lastStart).toISOString(),
    singleEvents: 'true', orderBy: 'startTime', showDeleted: 'false', maxResults: '250',
    fields: 'items(id,summary,start/dateTime,status),nextPageToken',
  });
  const events = new Map();
  const pageTokens = new Set();
  for (let page = 0; page < MAX_PAGES; page++) {
    lifetime.throwIfAborted();
    const response = await fetchGoogle(url.href, {
      ...API_OPTIONS, headers: { Authorization: `Bearer ${token}` }, signal: lifetime,
    });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error('google-calendar-sync');
    const body = JSON.parse(await readCalendarBody(response, lifetime));
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('google-calendar-sync');
    const { items = [], nextPageToken } = body;
    if (!Array.isArray(items) || items.length > 250) throw new Error('google-calendar-sync');
    for (const event of items) {
      const eventId = event?.id;
      const dateTime = event?.start?.dateTime;
      if (event?.status === 'cancelled' || typeof eventId !== 'string' || !eventId || eventId.length > 1024
        || typeof dateTime !== 'string' || !TIMED_START.test(dateTime)) continue;
      const startsAt = Date.parse(dateTime);
      if (!Number.isFinite(startsAt) || startsAt <= firstStart || startsAt > lastStart) continue;
      const title = typeof event.summary === 'string' ? event.summary.trim().slice(0, 140) : '';
      events.set(eventId, { title, startsAt });
    }
    if (!nextPageToken || events.size >= MAX_EVENTS) break;
    if (typeof nextPageToken !== 'string' || nextPageToken.length > 4096 || pageTokens.has(nextPageToken)
      || page + 1 === MAX_PAGES) throw new Error('google-calendar-sync');
    pageTokens.add(nextPageToken);
    url.searchParams.set('pageToken', nextPageToken);
  }
  lifetime.throwIfAborted();
  const sorted = [...events].sort(([, a], [, b]) => a.startsAt - b.startsAt);
  return Promise.all(sorted.slice(0, MAX_EVENTS).map(async ([eventId, event]) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(eventId));
    const id = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return { id, ...event };
  }));
}

/**
 * Manage an optional Google Calendar connection from the service worker.
 * @param {{storage: chrome.storage.LocalStorageArea, storageReady: Promise<boolean>, identity?: chrome.identity, manifest?: object, now?: () => number, fetchGoogle?: typeof fetch}} options Local storage, Chrome Identity and Google API dependencies.
 * @returns {object} Display status, trusted snapshot, and OAuth connection operations.
 */
export function createGoogleCalendar({ storage, storageReady, identity, manifest, now = Date.now, fetchGoogle = fetch }) {
  const available = typeof identity?.getAuthToken === 'function' && typeof identity?.removeCachedAuthToken === 'function'
    && typeof identity?.clearAllCachedAuthTokens === 'function';
  const oauth = manifest?.oauth2;
  const configured = typeof oauth?.client_id === 'string' && /^\d+-[a-z\d-]+\.apps\.googleusercontent\.com$/.test(oauth.client_id)
    && Array.isArray(oauth.scopes) && oauth.scopes.includes(GOOGLE_SCOPE);
  let active;
  let disconnecting;
  let writeTail = Promise.resolve();

  /**
   * Serialize local writes so a completed refresh cannot restore a removed snapshot.
   * @template T
   * @param {() => Promise<T>} operation Storage operation.
   * @returns {Promise<T>} Result of the operation.
   */
  function lock(operation) {
    const work = writeTail.then(operation);
    writeTail = work.catch(() => {});
    return work;
  }

  /** @returns {Promise<object|undefined>} Stored event snapshot, if connected. */
  async function readStored() {
    if (!await storageReady) throw new Error('google-calendar-sync');
    const stored = (await storage.get(GOOGLE_STORAGE_KEY))[GOOGLE_STORAGE_KEY];
    return stored?.clientId === oauth?.client_id ? stored : undefined;
  }

  /** @returns {Promise<object>} Connection information safe to send to the popup. */
  async function status() {
    const stored = available && configured && !disconnecting ? await readStored() : undefined;
    return {
      available, configured, connected: Boolean(stored),
      ...(stored ? { lastSuccess: stored.lastSuccess, error: stored.error } : {}),
      ...(stored?.errorCode ? { errorCode: stored.errorCode } : {}),
    };
  }

  /** @returns {Promise<Array>} Calendar records with access that Google has not rejected. */
  async function read() {
    if (!available || !configured || disconnecting) return [];
    const stored = await readStored();
    if (!stored || stored.errorCode === 'google-calendar-auth') return [];
    return [{ id: 'google-primary', name: 'Google Calendar', events: stored.events }];
  }

  /**
   * Revoke an in-memory token and clear the extension's Chrome Identity cache.
   * @param {string} [token] Token for Google's revocation request.
   * @returns {Promise<object>} Warning when an authorization cleanup could not be confirmed.
   */
  async function clearAuthorization(token) {
    if (!available) return {};
    const cleanup = [identity.clearAllCachedAuthTokens()];
    if (token) {
      cleanup.push(fetchGoogle(REVOKE_URL, {
        ...API_OPTIONS, method: 'POST', body: new URLSearchParams({ token }), signal: AbortSignal.timeout(API_TIMEOUT_MS),
      }).then((response) => {
        if (!response.ok) throw new Error('google-calendar-revoke');
      }));
    }
    const results = await Promise.allSettled(cleanup);
    return results.some(({ status: result }) => result === 'rejected') ? { warning: 'google-calendar-revoke' } : {};
  }

  /**
   * Request just the required scope. Any consent window requires an explicit connect action.
   * @param {boolean} interactive Whether Chrome may ask the user to authorize.
   * @param {object} operation Current cancellable sync operation.
   * @returns {Promise<string>} Google bearer token for this operation only.
   */
  async function getToken(interactive, operation) {
    operation.authorizing = true;
    try {
      const result = await identity.getAuthToken({ interactive, scopes: [GOOGLE_SCOPE] });
      if (operation.controller.signal.aborted) {
        await clearAuthorization(result?.token);
        throw new Error('google-calendar-auth');
      }
      if (!result?.token || result.grantedScopes?.includes(GOOGLE_SCOPE) === false) throw new Error('google-calendar-auth');
      operation.token = result.token;
      return result.token;
    } catch {
      throw new Error('google-calendar-auth');
    } finally {
      operation.authorizing = false;
    }
  }

  /**
   * Perform authorization or a background sync, retaining the previous snapshot on failure.
   * @param {boolean} interactive Whether to allow the initial consent prompt.
   * @param {object} operation Current cancellable sync operation.
   * @returns {Promise<void>}
   */
  async function sync(interactive, operation) {
    const { signal } = operation.controller;
    const previous = await readStored();
    if (signal.aborted || (!interactive && !previous)) return;
    let events;
    let failure;
    try {
      const token = await getToken(interactive, operation);
      events = await loadEvents(fetchGoogle, token, now(), signal);
      if (events === null && !signal.aborted) {
        await identity.removeCachedAuthToken({ token });
        signal.throwIfAborted();
        events = await loadEvents(fetchGoogle, await getToken(false, operation), now(), signal);
        if (events === null) throw new Error('google-calendar-auth');
      }
    } catch (error) {
      failure = googleCalendarError(error);
    }

    await lock(async () => {
      if (signal.aborted) return;
      if (!failure) {
        await storage.set({ [GOOGLE_STORAGE_KEY]: { clientId: oauth.client_id, events, lastSuccess: now(), error: false } });
      } else if (previous || operation.token) {
        const savedEvents = failure === 'google-calendar-auth' ? [] : previous?.events ?? [];
        await storage.set({
          [GOOGLE_STORAGE_KEY]: { ...previous, clientId: oauth.client_id, events: savedEvents, error: true, errorCode: failure },
        });
      }
    });
    if (failure && !signal.aborted) throw new Error(failure);
  }

  /**
   * Avoid overlapping fetches and consent windows.
   * @param {boolean} interactive Whether this is a user-initiated connect request.
   * @returns {Promise<void>}
   */
  async function run(interactive) {
    if (!available || !configured) {
      if (interactive) throw new Error(available ? 'google-calendar-unconfigured' : 'google-calendar-unavailable');
      return;
    }
    if (disconnecting || active?.controller.signal.aborted || (interactive && active && !active.interactive)) {
      if (interactive) throw new Error('google-calendar-busy');
      return;
    }
    if (active) return !interactive && active.interactive ? undefined : active.work;
    const operation = { interactive, controller: new AbortController() };
    active = operation;
    operation.work = sync(interactive, operation).finally(() => { active = undefined; });
    return operation.work;
  }

  /**
   * Cancel an in-flight sync, delete local events, and revoke Google access when possible.
   * @returns {Promise<object>} Safe warning when remote cleanup fails or consent is pending.
   */
  function disconnect() {
    if (disconnecting) return disconnecting;
    const operation = active;
    const awaitingToken = operation?.authorizing;
    operation?.controller.abort();
    disconnecting = lock(async () => {
      const stored = await readStored();
      await storage.remove(GOOGLE_STORAGE_KEY);
      return Boolean(stored);
    }).then(async (wasConnected) => {
      if (awaitingToken) {
        await clearAuthorization();
        return { warning: 'google-calendar-revoke' };
      }
      let token = operation?.token;
      if (!token && wasConnected && available && configured) {
        try {
          ({ token } = await identity.getAuthToken({ interactive: false, scopes: [GOOGLE_SCOPE] }));
        } catch {
          token = undefined;
        }
        if (!token) {
          await clearAuthorization();
          return { warning: 'google-calendar-revoke' };
        }
      }
      return clearAuthorization(token);
    }).finally(() => { disconnecting = undefined; });
    return disconnecting;
  }

  return { status, read, connect: () => run(true), refresh: () => run(false), disconnect };
}
