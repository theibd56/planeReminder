import { parseDateTime } from '../lib/date-parser.js';
import {
  REMINDER_LEAD_TIME_MINUTES, getReminders,
} from '../lib/reminders.js';
import {
  SUPPORTED_LANGUAGES, LOCALE_BY_LANGUAGE, getCurrentLanguage, saveLanguage, createTranslator,
} from '../lib/i18n.js';
import { mountCalendarControls, mountGoogleCalendarControls } from './calendars.js';
import { getReminderViews, mountPopupTabs } from './views.js';
import { mountThemePicker } from './themes.js';
import { getPlaneThemeSetting, savePlaneThemeSetting } from '../lib/plane-themes.js';

const MILLISECONDS_PER_MINUTE = 60e3;
const TOAST_VISIBLE_MILLISECONDS = 2200;
const CONTEXT_MENU_WINDOW_CLOSE_DELAY_MILLISECONDS = 900;

const languageSwitcher = document.getElementById('language-switcher');
const reminderForm = document.getElementById('reminder-form');
const quickAddInput = document.getElementById('quick-add-input');
const quickAddHint = document.getElementById('quick-add-hint');
const meetingTitleInput = document.getElementById('meeting-title-input');
const meetingDateTimeInput = document.getElementById('meeting-datetime-input');
const meetingDateTimeHint = document.getElementById('meeting-datetime-hint');
const reminderList = document.getElementById('reminder-list');
const emptyListHint = document.getElementById('empty-list-hint');
const allReminderList = document.getElementById('all-reminder-list');
const allEmptyListHint = document.getElementById('all-empty-list-hint');
const previewButton = document.getElementById('preview-button');
const themePreviewButton = document.getElementById('theme-preview-button');
const toastElement = document.getElementById('toast');

const pageParameters = new URLSearchParams(location.search);
const isOpenedFromContextMenu = pageParameters.get('openedFrom') === 'context-menu';

let currentLanguage = await getCurrentLanguage();
let translate = createTranslator(currentLanguage);
let toastHideTimerId = null;
let reminderRenderVersion = 0;
const calendarControls = !isOpenedFromContextMenu && mountCalendarControls(
  document,
  (message) => chrome.runtime.sendMessage(message),
  () => ({ translate, locale: LOCALE_BY_LANGUAGE[currentLanguage] }),
);
const googleCalendarControls = !isOpenedFromContextMenu && mountGoogleCalendarControls(
  document,
  (message) => chrome.runtime.sendMessage(message),
  () => ({ translate, locale: LOCALE_BY_LANGUAGE[currentLanguage] }),
);

const themePicker = !isOpenedFromContextMenu && mountThemePicker(document, {
  getSetting: getPlaneThemeSetting,
  saveSetting: savePlaneThemeSetting,
  getTranslate: () => translate,
});

const padToTwoDigits = (number) => String(number).padStart(2, '0');

function formatForDateTimeInput(date) {
  const datePart = `${date.getFullYear()}-${padToTwoDigits(date.getMonth() + 1)}-${padToTwoDigits(date.getDate())}`;
  const timePart = `${padToTwoDigits(date.getHours())}:${padToTwoDigits(date.getMinutes())}`;
  return `${datePart}T${timePart}`;
}

function formatMeetingDate(date) {
  return date.toLocaleString(LOCALE_BY_LANGUAGE[currentLanguage], {
    weekday: 'short', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
  });
}

function formatTimeUntilMeeting(meetingStartsAt) {
  if (meetingStartsAt <= Date.now()) return translate('meetingAlreadyPassed');
  const minutesUntilMeeting = Math.round((meetingStartsAt - Date.now()) / MILLISECONDS_PER_MINUTE);

  const relativeTimeFormatter = new Intl.RelativeTimeFormat(LOCALE_BY_LANGUAGE[currentLanguage], {
    style: 'short', numeric: 'always',
  });
  if (minutesUntilMeeting < 60) return relativeTimeFormatter.format(minutesUntilMeeting, 'minute');
  const hoursUntilMeeting = Math.round(minutesUntilMeeting / 60);
  if (hoursUntilMeeting < 24) return relativeTimeFormatter.format(hoursUntilMeeting, 'hour');
  return relativeTimeFormatter.format(Math.round(hoursUntilMeeting / 24), 'day');
}

function showToast(translationKey, toastType = 'success') {
  const toastIcon = document.createElement('span');
  toastIcon.className = 'toast__icon';
  toastIcon.textContent = toastType === 'success' ? '✓' : '!';
  const toastText = document.createElement('span');
  toastText.className = 'toast__text';
  toastText.textContent = translate(translationKey);

  toastElement.replaceChildren(toastIcon, toastText);
  toastElement.className = toastType === 'success' ? 'toast' : 'toast is-warning';
  toastElement.hidden = true;
  void toastElement.offsetWidth;
  toastElement.hidden = false;

  clearTimeout(toastHideTimerId);
  toastHideTimerId = setTimeout(() => {
    toastElement.hidden = true;
  }, TOAST_VISIBLE_MILLISECONDS);
}

function setFieldHint(hintElement, { translationKey = '', placeholderValues = {}, hintType = '' } = {}) {
  hintElement.dataset.translationKey = translationKey;
  hintElement.dataset.placeholderValues = JSON.stringify(placeholderValues);
  hintElement.textContent = translationKey ? translate(translationKey, placeholderValues) : '';
  hintElement.className = hintType ? `form-field__hint is-${hintType}` : 'form-field__hint';
}

function clearFieldHint(hintElement) {
  setFieldHint(hintElement);
}

function translateFieldHint(hintElement) {
  const { translationKey, placeholderValues } = hintElement.dataset;
  if (translationKey) hintElement.textContent = translate(translationKey, JSON.parse(placeholderValues || '{}'));
}

/**
 * Update translations across both reminder lists and the popup controls.
 * @returns {void}
 */
function applyCurrentLanguage() {
  document.documentElement.lang = currentLanguage;
  for (const element of document.querySelectorAll('[data-i18n-text]')) {
    element.textContent = translate(element.dataset.i18nText);
  }
  for (const element of document.querySelectorAll('[data-i18n-placeholder]')) {
    element.placeholder = translate(element.dataset.i18nPlaceholder);
  }
  for (const element of document.querySelectorAll('[data-i18n-aria-label]')) {
    element.ariaLabel = translate(element.dataset.i18nAriaLabel);
  }
  for (const languageOption of languageSwitcher.children) {
    languageOption.ariaChecked = String(languageOption.dataset.language === currentLanguage);
  }
  translateFieldHint(meetingDateTimeHint);
  if (quickAddInput.value.trim()) showQuickAddParseResult();
  else translateFieldHint(quickAddHint);
  renderReminderList();
  if (calendarControls) calendarControls.render();
  if (googleCalendarControls) googleCalendarControls.render();
  if (themePicker) void themePicker.render();
}

function renderLanguageSwitcher() {
  for (const [languageCode, languageLabel] of Object.entries(SUPPORTED_LANGUAGES)) {
    const languageOption = document.createElement('button');
    languageOption.type = 'button';
    languageOption.role = 'radio';
    languageOption.className = 'language-switcher__option';
    languageOption.dataset.language = languageCode;
    languageOption.textContent = languageLabel;
    languageOption.addEventListener('click', async () => {
      if (languageCode === currentLanguage) return;
      currentLanguage = languageCode;
      translate = createTranslator(currentLanguage);
      applyCurrentLanguage();
      await saveLanguage(languageCode);
    });
    languageSwitcher.append(languageOption);
  }
}

/**
 * Render a reminder and expose deletion for local entries.
 * @param {object} reminder Manual or calendar reminder.
 * @returns {HTMLLIElement} Reminder row.
 */
function createReminderListItem(reminder) {
  const listItem = document.createElement('li');
  const isPast = reminder.isCompleted || reminder.startsAt <= Date.now();
  listItem.className = isPast ? 'reminder-item is-completed' : 'reminder-item';

  const titleElement = document.createElement('div');
  titleElement.className = 'reminder-item__title';
  titleElement.textContent = reminder.title || translate('defaultMeetingTitle');
  titleElement.title = titleElement.textContent;

  const scheduleElement = document.createElement('div');
  scheduleElement.className = 'reminder-item__schedule';
  scheduleElement.textContent = [
    formatMeetingDate(new Date(reminder.startsAt)), formatTimeUntilMeeting(reminder.startsAt),
  ].join(' · ');

  const headerElement = document.createElement('div');
  headerElement.className = 'reminder-item__header';
  headerElement.append(titleElement);
  if (reminder.isCalendar && reminder.source) {
    const sourceBadge = document.createElement('span');
    sourceBadge.className = 'reminder-item__source';
    sourceBadge.textContent = reminder.source;
    sourceBadge.title = reminder.source;
    headerElement.append(sourceBadge);
  }

  const detailsElement = document.createElement('div');
  detailsElement.className = 'reminder-item__details';
  detailsElement.append(headerElement, scheduleElement);
  listItem.append(detailsElement);
  if (reminder.isCalendar) return listItem;

  const deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.className = 'reminder-item__delete-button';
  deleteButton.textContent = '×';
  deleteButton.title = translate('deleteReminderButton');
  deleteButton.addEventListener('click', async () => {
    const response = await chrome.runtime.sendMessage({ type: 'manual-remove', id: reminder.id }).catch(() => null);
    if (!response || response.error) showToast('manualSaveError', 'warning');
    else if (response.warning) showToast('alarmScheduleWarning', 'warning');
    renderReminderList();
  });

  listItem.append(deleteButton);
  return listItem;
}

/** @returns {Promise<void>} Updates both reminder views using the latest available snapshots. */
async function renderReminderList() {
  if (isOpenedFromContextMenu) return;
  const version = ++reminderRenderVersion;
  const [manual, calendar] = await Promise.all([
    getReminders(), chrome.runtime.sendMessage({ type: 'calendar-events' }).catch(() => null),
  ]);
  if (version !== reminderRenderVersion) return;
  const { nearest, all } = getReminderViews(manual, calendar?.events ?? [], Date.now());
  reminderList.replaceChildren(...nearest.map(createReminderListItem));
  allReminderList.replaceChildren(...all.map(createReminderListItem));
  emptyListHint.hidden = nearest.length > 0;
  allEmptyListHint.hidden = all.length > 0;
}

function fillFormFromParsedDate(parseResult, { shouldFillTitle }) {
  meetingDateTimeInput.value = formatForDateTimeInput(parseResult.date);
  meetingDateTimeInput.classList.toggle('is-time-guessed', !parseResult.hasTime);
  if (parseResult.hasTime) clearFieldHint(meetingDateTimeHint);
  else setFieldHint(meetingDateTimeHint, { translationKey: 'timeNotFound', hintType: 'warning' });
  if (shouldFillTitle && parseResult.remainingText) meetingTitleInput.value = parseResult.remainingText;
}

function showQuickAddParseResult() {
  const parseResult = parseDateTime(quickAddInput.value.trim());
  if (!parseResult) {
    setFieldHint(quickAddHint, { translationKey: 'dateNotRecognized', hintType: 'warning' });
    return null;
  }
  setFieldHint(quickAddHint, { hintType: 'success' });
  quickAddHint.textContent = `→ ${formatMeetingDate(parseResult.date)}`;
  return parseResult;
}

quickAddInput.addEventListener('input', () => {
  if (!quickAddInput.value.trim()) {
    clearFieldHint(quickAddHint);
    return;
  }
  const parseResult = showQuickAddParseResult();
  if (parseResult) fillFormFromParsedDate(parseResult, { shouldFillTitle: true });
});

meetingDateTimeInput.addEventListener('input', () => {
  meetingDateTimeInput.classList.remove('is-time-guessed');
  clearFieldHint(meetingDateTimeHint);
});

reminderForm.addEventListener('submit', async (submitEvent) => {
  submitEvent.preventDefault();
  const meetingStartsAt = new Date(meetingDateTimeInput.value).getTime();
  if (!Number.isFinite(meetingStartsAt)) return;
  if (meetingStartsAt <= Date.now()) {
    setFieldHint(meetingDateTimeHint, { translationKey: 'selectedTimeAlreadyPassed', hintType: 'warning' });
    return;
  }

  const response = await chrome.runtime.sendMessage({
    type: 'manual-add',
    title: meetingTitleInput.value.trim() || translate('defaultMeetingTitle'),
    startsAt: meetingStartsAt,
  }).catch(() => null);
  if (!response || response.error) {
    showToast('manualSaveError', 'warning');
    return;
  }

  const isWithinLeadTime = meetingStartsAt - REMINDER_LEAD_TIME_MINUTES * MILLISECONDS_PER_MINUTE <= Date.now();
  if (response.warning) showToast('alarmScheduleWarning', 'warning');
  else if (isWithinLeadTime) showToast('reminderAddedWithinLeadTime', 'warning');
  else showToast('reminderAdded');

  reminderForm.reset();
  clearFieldHint(quickAddHint);
  clearFieldHint(meetingDateTimeHint);
  renderReminderList();
  if (isOpenedFromContextMenu && !response.warning) setTimeout(() => window.close(), CONTEXT_MENU_WINDOW_CLOSE_DELAY_MILLISECONDS);
});

async function showPlanePreview() {
  const { wasPlaneShown } = await chrome.runtime.sendMessage({
    type: 'show-plane-preview',
    meetingTitle: translate('previewMeetingTitle'),
  });
  if (wasPlaneShown) window.close();
  else showToast('previewUnavailableOnThisTab', 'warning');
}

previewButton.addEventListener('click', showPlanePreview);
themePreviewButton.addEventListener('click', showPlanePreview);

function fillFormFromContextMenuSelection() {
  document.body.classList.add('is-context-menu-window');
  meetingTitleInput.value = pageParameters.get('title') || '';
  const selectedStartsAt = Number(pageParameters.get('startsAt'));
  if (selectedStartsAt) {
    fillFormFromParsedDate(
      { date: new Date(selectedStartsAt), hasTime: pageParameters.get('timeMissing') !== 'true' },
      { shouldFillTitle: false },
    );
  } else {
    setFieldHint(meetingDateTimeHint, {
      translationKey: 'selectedTextHasNoDate',
      placeholderValues: { selectedText: pageParameters.get('selectedText') || '' },
      hintType: 'warning',
    });
  }
}

renderLanguageSwitcher();
if (isOpenedFromContextMenu) fillFormFromContextMenuSelection();
else mountPopupTabs(document.getElementById('popup-tabs'));
applyCurrentLanguage();
if (calendarControls) {
  void calendarControls.load();
  void googleCalendarControls.load();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if ('calendarSubscriptions' in changes) void calendarControls.load();
    if ('googleCalendar' in changes) void googleCalendarControls.load();
    if ('reminders' in changes || 'calendarSubscriptions' in changes || 'googleCalendar' in changes) void renderReminderList();
  });
}
(isOpenedFromContextMenu ? meetingDateTimeInput : quickAddInput).focus({ preventScroll: true });
