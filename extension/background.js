import { PLANE_ANIMATION_URL } from './config.js';
import { getPlaneThemeSetting, resolvePlaneTheme } from './lib/plane-themes.js';
import { parseDateTime } from './lib/date-parser.js';
import {
  REMINDER_KIND,
  REMINDER_LEAD_TIME_MINUTES,
  addReminder,
  getReminders,
  markReminderCompleted,
  pruneOldReminders,
  removeReminder,
  formatTimeOfDay,
} from './lib/reminders.js';
import { LOCALE_BY_LANGUAGE, getCurrentLanguage, createTranslator, isLanguageChange } from './lib/i18n.js';
import { calendarErrorCode, createCalendarSubscriptions, isPopupMessage } from './lib/calendar-subscriptions.js';
import { CALENDAR_SYNC_ALARM, calendarAlarmId, createAlarmScheduler } from './lib/calendar-alarms.js';
import { createGoogleCalendar, googleCalendarError } from './lib/google-calendar.js';
import { createWebAuthIdentity } from './lib/google-web-auth.js';

const CONTEXT_MENU_ITEM_ID = 'plane-reminder-add-from-selection';
const NOTIFICATION_ID_PREFIX = 'plane-reminder-';
const OVERLAY_SESSION_KEY_PREFIX = 'overlay:';
const MILLISECONDS_PER_MINUTE = 60e3;
const OVERLAY_LIFETIME_MS = 60e3;
const CALENDAR_READY_TIMEOUT_MS = 2000;
const MINIMUM_MEANINGFUL_TITLE_LENGTH = 3;
const MAXIMUM_TITLE_LENGTH = 140;
const MAXIMUM_SELECTED_TEXT_LENGTH = 300;
const REMINDER_FORM_WINDOW_SIZE = { width: 380, height: 560 };
const POPUP_URL = chrome.runtime.getURL('popup/popup.html');
const OVERLAY_URL = chrome.runtime.getURL('overlay/overlay.html');
const storage = chrome.storage.local;
const storageReady = storage.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).then(() => true, () => false);
const calendars = createCalendarSubscriptions({ storage, storageReady });
const manifest = chrome.runtime.getManifest?.();
// launchWebAuthFlow works in Chrome, Edge and Yandex Browser; getAuthToken is Chrome-only.
const googleIdentity = createWebAuthIdentity({
  identity: chrome.identity, clientId: manifest?.oauth2?.client_id, session: chrome.storage.session,
});
const googleCalendar = createGoogleCalendar({ storage, storageReady, identity: googleIdentity, manifest });
const scheduler = createAlarmScheduler({ alarms: chrome.alarms, readManual: getReminders, readCalendars });
const pendingCalendarOverlays = new Map();

/** @returns {Promise<Array>} Private source snapshots for calendar alarm reconciliation. */
async function readCalendars() {
  const [feeds, google] = await Promise.all([calendars.read(), googleCalendar.read()]);
  return [...feeds, ...google];
}

/** @returns {Promise<Array<{id: string, title: string, startsAt: number, source: string}>>} Combined upcoming events for the trusted popup. */
async function listCalendarEvents() {
  const now = Date.now();
  const snapshots = await readCalendars();
  return snapshots.flatMap(({ id, name, events }) => events.filter(({ startsAt }) => startsAt > now).map((event) => ({
    id: calendarAlarmId(id, event.id), title: event.title, startsAt: event.startsAt, source: name,
  }))).sort((a, b) => a.startsAt - b.startsAt || a.id.localeCompare(b.id));
}

async function createContextMenuInCurrentLanguage() {
  const translate = createTranslator(await getCurrentLanguage());
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: CONTEXT_MENU_ITEM_ID,
    title: translate('contextMenuTitle'),
    contexts: ['selection'],
  });
}

/**
 * Recover local schedules before fetching updates on installation or browser startup.
 * @returns {Promise<void>}
 */
async function initializeExtension() {
  await Promise.allSettled([createContextMenuInCurrentLanguage(), pruneOldReminders()]);
  await scheduler.reconcile().catch(() => {});
  await syncCalendars().catch(() => {});
}

chrome.runtime.onInstalled.addListener(initializeExtension);
chrome.runtime.onStartup.addListener(initializeExtension);

/**
 * Revalidate through Chrome when an account signs out. Chrome selects the account for its OAuth token.
 * @param {chrome.identity.AccountInfo} _account Profile account whose sign-in state changed.
 * @param {boolean} signedIn Whether the account signed in.
 * @returns {Promise<void>} Authorization and alarm revalidation after sign-out.
 */
async function handleGoogleAccountChange(_account, signedIn) {
  if (signedIn) return;
  await googleIdentity?.clearAllCachedAuthTokens().catch(() => {});
  await googleCalendar.refresh().catch(() => {});
  await scheduler.reconcile().catch(() => {});
}

chrome.identity?.onSignInChanged?.addListener(handleGoogleAccountChange);

chrome.storage.onChanged.addListener((storageChanges, storageAreaName) => {
  if (isLanguageChange(storageChanges, storageAreaName)) createContextMenuInCurrentLanguage();
});

/**
 * Build the localized payload for both notification and overlay delivery.
 * @param {string} reminderKind Reminder stage.
 * @param {string} meetingTitle Meeting title to display as text.
 * @param {number} meetingStartsAt Meeting start timestamp.
 * @param {boolean} [isCalendar=false] Require the bundled animation for calendar data.
 * @returns {Promise<object>} Localized announcement.
 */
async function buildAnnouncement(reminderKind, meetingTitle, meetingStartsAt, isCalendar = false) {
  const language = await getCurrentLanguage();
  const translate = createTranslator(language);
  const meetingTime = formatTimeOfDay(meetingStartsAt, LOCALE_BY_LANGUAGE[language]);
  const isAtStart = reminderKind === REMINDER_KIND.AT_START;
  return {
    reminderKind,
    meetingTitle: meetingTitle || translate('defaultMeetingTitle'),
    isCalendar,
    ...(isCalendar ? {} : { planeAnimationUrl: PLANE_ANIMATION_URL }),
    planeTheme: resolvePlaneTheme(await getPlaneThemeSetting()),
    meetingTime,
    bannerLabel: isAtStart
      ? translate('bannerLabelAtStart')
      : translate('bannerLabelBeforeStart', { minutes: REMINDER_LEAD_TIME_MINUTES }),
    notificationText: isAtStart
      ? translate('notificationTextAtStart', { time: meetingTime })
      : translate('notificationTextBeforeStart', { minutes: REMINDER_LEAD_TIME_MINUTES, time: meetingTime }),
  };
}

chrome.contextMenus.onClicked.addListener(async (clickInfo, clickedTab) => {
  if (clickInfo.menuItemId !== CONTEXT_MENU_ITEM_ID) return;

  const selectedText = (clickInfo.selectionText || '').trim();
  const parseResult = parseDateTime(selectedText);
  const textAroundDate = parseResult?.remainingText ?? '';
  const suggestedTitle = textAroundDate.length >= MINIMUM_MEANINGFUL_TITLE_LENGTH ? textAroundDate : clickedTab?.title || '';

  const reminderFormParameters = new URLSearchParams({
    openedFrom: 'context-menu',
    selectedText: selectedText.slice(0, MAXIMUM_SELECTED_TEXT_LENGTH),
    title: suggestedTitle.slice(0, MAXIMUM_TITLE_LENGTH),
  });
  if (parseResult) {
    reminderFormParameters.set('startsAt', String(parseResult.date.getTime()));
    if (!parseResult.hasTime) reminderFormParameters.set('timeMissing', 'true');
  }

  await chrome.windows.create({
    url: chrome.runtime.getURL(`popup/popup.html?${reminderFormParameters}`),
    type: 'popup',
    focused: true,
    ...REMINDER_FORM_WINDOW_SIZE,
  });
});

/**
 * Refresh subscriptions and reconcile future alarms using the latest saved snapshots.
 * @returns {Promise<void>}
 */
async function syncCalendars() {
  await Promise.allSettled([calendars.refreshAll(), googleCalendar.refresh()]);
  await scheduler.reconcile();
}

/**
 * Deliver a meeting alarm or refresh calendars on the periodic tick.
 * @param {chrome.alarms.Alarm} alarm Fired Chrome alarm.
 * @returns {Promise<void>}
 */
async function handleAlarm(alarm) {
  if (alarm.name === CALENDAR_SYNC_ALARM) return syncCalendars();
  const reminder = await scheduler.findReminder(alarm);
  if (!reminder) return;
  await announceReminder(await buildAnnouncement(reminder.kind, reminder.title, reminder.startsAt, reminder.isCalendar));
  if (!reminder.isCalendar && reminder.kind === REMINDER_KIND.AT_START) await markReminderCompleted(reminder.id);
  await scheduler.reconcile();
}

chrome.alarms.onAlarm.addListener((alarm) => handleAlarm(alarm).catch(() => {}));

/**
 * Reconcile after a committed popup change, keeping scheduling failure separate from persistence.
 * @returns {Promise<{warning?: string}>} Recoverable scheduling warning, when needed.
 */
async function popupSchedulingState() {
  try {
    await scheduler.reconcile();
    return {};
  } catch {
    return { warning: 'alarm-scheduling' };
  }
}

/**
 * Run a trusted Google Calendar action and return status with any safe error code.
 * @param {string} type Popup message type.
 * @returns {Promise<object>} Display status and optional error or warning.
 */
async function handleGoogleCalendarMessage(type) {
  let result = {};
  try {
    switch (type) {
      case 'google-calendar-connect':
        await googleCalendar.connect();
        break;
      case 'google-calendar-refresh':
        await googleCalendar.refresh();
        break;
      case 'google-calendar-disconnect':
        result = await googleCalendar.disconnect();
        break;
    }
  } catch (error) {
    result = { error: googleCalendarError(error) };
  }
  const googleStatus = await googleCalendar.status().catch(() => null);
  const scheduling = type === 'google-calendar-status' ? {} : await popupSchedulingState();
  return { ...scheduling, ...result, ...(googleStatus ? { googleCalendar: googleStatus } : { error: 'google-calendar-sync' }) };
}

/**
 * Perform a popup action and return only the fields the interface displays.
 * @param {object} message Trusted popup request.
 * @returns {Promise<object>} Popup response.
 */
async function handlePopupMessage(message) {
  switch (message.type) {
    case 'calendar-add':
      await calendars.add(message);
      break;
    case 'calendar-refresh':
      if (typeof message.id === 'string') await calendars.refresh(message.id);
      break;
    case 'calendar-disconnect':
      if (typeof message.id === 'string') await calendars.disconnect(message.id);
      break;
    case 'calendar-list':
      return { calendars: await calendars.list() };
    case 'calendar-events':
      return { events: await listCalendarEvents() };
    case 'google-calendar-status':
    case 'google-calendar-connect':
    case 'google-calendar-refresh':
    case 'google-calendar-disconnect':
      return handleGoogleCalendarMessage(message.type);
    case 'manual-add': {
      if (typeof message.title !== 'string' || !Number.isFinite(message.startsAt)) return { error: 'invalid-reminder' };
      const reminder = await addReminder({ title: message.title.slice(0, MAXIMUM_TITLE_LENGTH), startsAt: message.startsAt });
      return { reminder, ...await popupSchedulingState() };
    }
    case 'manual-remove':
      if (typeof message.id === 'string') await removeReminder(message.id);
      return popupSchedulingState();
    case 'show-plane-preview': {
      const previewStartsAt = Date.now() + REMINDER_LEAD_TIME_MINUTES * MILLISECONDS_PER_MINUTE;
      const title = typeof message.meetingTitle === 'string' ? message.meetingTitle.slice(0, MAXIMUM_TITLE_LENGTH) : '';
      const announcement = await buildAnnouncement(REMINDER_KIND.BEFORE_START, title, previewStartsAt);
      return { wasPlaneShown: await showPlaneInActiveTabs(announcement) };
    }
  }
  const scheduling = await popupSchedulingState();
  return { calendars: await calendars.list(), ...scheduling };
}

const POPUP_MESSAGE_TYPES = new Set([
  'calendar-add', 'calendar-refresh', 'calendar-disconnect', 'calendar-list', 'calendar-events',
  'google-calendar-status', 'google-calendar-connect', 'google-calendar-refresh', 'google-calendar-disconnect',
  'manual-add', 'manual-remove', 'show-plane-preview',
]);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'calendar-overlay-ready') {
    const pending = pendingCalendarOverlays.get(message.key);
    if (pending && sender?.id === chrome.runtime.id && sender.url === `${OVERLAY_URL}#${message.key}`
      && sender.frameId > 0 && sender.tab?.id === pending.tabId) pending.complete(true);
    return;
  }
  if (!POPUP_MESSAGE_TYPES.has(message?.type) || !isPopupMessage(sender, chrome.runtime.id, POPUP_URL)) return;
  handlePopupMessage(message).then(sendResponse, (error) => sendResponse({ error: calendarErrorCode(error) }));
  return true;
});

/**
 * Find the currently visible browser window, if one is focused.
 * @returns {Promise<number|undefined>} Focused window ID.
 */
async function getFocusedWindowId() {
  const lastFocusedWindow = await chrome.windows.getLastFocused().catch(() => null);
  if (lastFocusedWindow?.focused && lastFocusedWindow.state !== 'minimized') return lastFocusedWindow.id;
}

/**
 * Show the animation or post an independent OS notification when unavailable.
 * @param {object} announcement Localized meeting text and rendering settings.
 * @returns {Promise<void>}
 */
async function announceReminder(announcement) {
  const windowId = await getFocusedWindowId();
  if (windowId !== undefined) {
    const wasPlaneShown = await showPlaneInActiveTabs(announcement, windowId).catch(() => false);
    if (wasPlaneShown && windowId === await getFocusedWindowId()) return;
  }

  await chrome.notifications.create(`${NOTIFICATION_ID_PREFIX}${crypto.randomUUID()}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: announcement.meetingTitle,
    message: announcement.notificationText,
    priority: 2,
    requireInteraction: announcement.reminderKind === REMINDER_KIND.AT_START,
  });
}

chrome.notifications.onClicked.addListener(async (notificationId) => {
  if (!notificationId.startsWith(NOTIFICATION_ID_PREFIX)) return;
  chrome.notifications.clear(notificationId);

  const lastFocusedWindow = await chrome.windows.getLastFocused().catch(() => null);
  if (!lastFocusedWindow) return;
  const restoredWindowState = lastFocusedWindow.state === 'minimized' ? 'normal' : lastFocusedWindow.state;
  chrome.windows.update(lastFocusedWindow.id, { focused: true, state: restoredWindowState });
});

/**
 * Remove only expired overlay payloads, leaving other current flights intact.
 * @returns {Promise<void>}
 */
async function removeOutdatedOverlayData() {
  const sessionData = await chrome.storage.session.get(null);
  const outdatedOverlayKeys = Object.keys(sessionData).filter((key) => (
    key.startsWith(OVERLAY_SESSION_KEY_PREFIX) && !(sessionData[key]?.expiresAt > Date.now())
  ));
  if (outdatedOverlayKeys.length) await chrome.storage.session.remove(outdatedOverlayKeys);
}

/**
 * Reserve a short readiness wait for one trusted calendar iframe.
 * @param {string} key Opaque overlay session key.
 * @param {number} tabId Target tab ID.
 * @returns {{ready: Promise<boolean>, cancel: () => void}} Results and early cleanup.
 */
function waitForCalendarOverlay(key, tabId) {
  let resolve;
  const ready = new Promise((complete) => { resolve = complete; });
  const timer = setTimeout(() => complete(false), CALENDAR_READY_TIMEOUT_MS);
  /** @param {boolean} shown Whether the bundled animation reported ready. @returns {void} */
  function complete(shown) {
    clearTimeout(timer);
    pendingCalendarOverlays.delete(key);
    resolve(shown);
  }
  pendingCalendarOverlays.set(key, { tabId, complete });
  return { ready, cancel: () => complete(false) };
}

/**
 * Offer an overlay to an active tab, passing only a lookup key to the page.
 * @param {object} announcement Trusted localized payload stored in the extension.
 * @param {number} [windowId] Focused target window for a scheduled announcement.
 * @returns {Promise<boolean>} Whether a tab accepted the overlay.
 */
async function showPlaneInActiveTabs(announcement, windowId) {
  const activeTabs = await chrome.tabs.query(windowId === undefined ? { active: true } : { active: true, windowId });
  if (!activeTabs.length) return false;
  await removeOutdatedOverlayData();
  const overlayDataKey = crypto.randomUUID();
  const sessionKey = `${OVERLAY_SESSION_KEY_PREFIX}${overlayDataKey}`;
  await chrome.storage.session.set({
    [sessionKey]: { ...announcement, expiresAt: Date.now() + OVERLAY_LIFETIME_MS },
  });

  const readiness = announcement.isCalendar ? waitForCalendarOverlay(overlayDataKey, activeTabs[0].id) : null;
  let shown = false;
  try {
    const injectionResults = await Promise.allSettled(
      activeTabs.map((activeTab) => chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: injectPlaneOverlayIntoPage,
        args: [overlayDataKey],
      })),
    );
    if (!injectionResults.some((item) => item.status === 'fulfilled' && item.value.some(({ result }) => result === true))) return false;
    shown = readiness ? await readiness.ready : true;
    return shown;
  } finally {
    readiness?.cancel();
    if (!shown) await chrome.storage.session.remove(sessionKey);
  }
}

/**
 * Inject the extension overlay only on a page without an existing flight.
 * @param {string} overlayDataKey Opaque extension-session key.
 * @returns {boolean} Whether this page accepted the overlay.
 */
function injectPlaneOverlayIntoPage(overlayDataKey) {
  const OVERLAY_ELEMENT_ID = 'plane-reminder-overlay';
  const OVERLAY_SAFETY_TIMEOUT_MILLISECONDS = 60e3;

  if (document.getElementById(OVERLAY_ELEMENT_ID)) return false;

  const overlayFrame = document.createElement('iframe');
  overlayFrame.id = OVERLAY_ELEMENT_ID;
  overlayFrame.src = `${chrome.runtime.getURL('overlay/overlay.html')}#${overlayDataKey}`;
  overlayFrame.setAttribute('allowtransparency', 'true');
  overlayFrame.setAttribute('aria-hidden', 'true');
  overlayFrame.tabIndex = -1;
  overlayFrame.style.cssText = [
    'position:fixed', 'inset:0', 'width:100vw', 'height:100vh', 'border:0', 'margin:0', 'padding:0',
    'z-index:2147483647', 'pointer-events:none', 'background:transparent', 'color-scheme:normal',
  ].map((cssDeclaration) => `${cssDeclaration} !important`).join(';');

  const removeOverlay = () => {
    overlayFrame.remove();
    window.removeEventListener('message', handleOverlayMessage);
  };
  const handleOverlayMessage = (messageEvent) => {
    const isFlightFinishedMessage =
      messageEvent.source === overlayFrame.contentWindow
      && messageEvent.data?.source === 'plane-reminder'
      && messageEvent.data.type === 'flight-finished';
    if (isFlightFinishedMessage) removeOverlay();
  };
  window.addEventListener('message', handleOverlayMessage);
  setTimeout(removeOverlay, OVERLAY_SAFETY_TIMEOUT_MILLISECONDS);

  (document.body || document.documentElement).appendChild(overlayFrame);
  return true;
}

void chrome.alarms.get(CALENDAR_SYNC_ALARM).then((alarm) => {
  if (!alarm) return scheduler.reconcile();
}).catch(() => {});
