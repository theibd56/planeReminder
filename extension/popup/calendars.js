const ERROR_TEXT = new Map([
  ['invalid-url', 'calendarInvalidUrl'],
  ['invalid-feed', 'calendarInvalidFeed'],
  ['feed-unavailable', 'calendarFeedUnavailable'],
  ['duplicate-feed', 'calendarDuplicateFeed'],
  ['calendar-limit', 'calendarLimit'],
]);

/**
 * Bind the calendar form and render sanitized subscription state with text-only DOM operations.
 * @param {Document} document Popup document.
 * @param {(message: object) => Promise<object>} request Trusted worker messaging.
 * @param {() => {translate: Function, locale: string}} language Current popup language and date locale.
 * @returns {{load: () => Promise<void>, render: () => void}} Reload and retranslate controls.
 */
export function mountCalendarControls(document, request, language) {
  const form = document.getElementById('calendar-form');
  const url = document.getElementById('calendar-url-input');
  const name = document.getElementById('calendar-name-input');
  const submit = document.getElementById('calendar-submit');
  const list = document.getElementById('calendar-list');
  const feedback = document.getElementById('calendar-feedback');
  const refreshing = new Set();
  const disconnecting = new Set();
  let calendars = [];
  let queryNumber = 0;
  let feedbackKey = '';

  /**
   * Rebuild subscription rows using only display fields and the current locale.
   * @returns {void}
   */
  function render() {
    const { translate, locale } = language();
    const formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' });
    list.replaceChildren(...calendars.map(({ id, name: label, lastSuccess, error }) => {
      const row = document.createElement('li');
      row.className = 'reminder-item calendar-item';
      const details = document.createElement('div');
      details.className = 'calendar-item__details';
      const heading = document.createElement('div');
      heading.className = 'reminder-item__title';
      heading.textContent = label;
      heading.title = label;
      const status = document.createElement('div');
      status.className = 'reminder-item__schedule';
      const lastUpdated = translate('calendarLastUpdated', { time: formatter.format(lastSuccess) });
      status.textContent = error ? `${translate('calendarRefreshFailed')} · ${lastUpdated}` : lastUpdated;
      details.append(heading, status);

      const actions = document.createElement('div');
      actions.className = 'calendar-item__actions';
      const refresh = document.createElement('button');
      refresh.type = 'button';
      refresh.className = 'button calendar-refresh';
      refresh.textContent = translate(refreshing.has(id) ? 'calendarRefreshing' : 'calendarRefresh');
      refresh.disabled = refreshing.has(id) || disconnecting.has(id);
      refresh.addEventListener('click', () => changeCalendar('calendar-refresh', id, refreshing));
      const disconnect = document.createElement('button');
      disconnect.type = 'button';
      disconnect.className = 'button calendar-disconnect';
      disconnect.textContent = translate('calendarDisconnect');
      disconnect.disabled = disconnecting.has(id);
      disconnect.addEventListener('click', () => changeCalendar('calendar-disconnect', id, disconnecting));
      actions.append(refresh, disconnect);
      row.append(details, actions);
      return row;
    }));
    feedback.textContent = feedbackKey ? translate(feedbackKey) : '';
  }

  /**
   * Load the latest sanitized snapshot and ignore out-of-order responses.
   * @returns {Promise<void>}
   */
  async function load() {
    const query = ++queryNumber;
    const result = await request({ type: 'calendar-list' }).catch(() => null);
    if (query !== queryNumber) return;
    if (Array.isArray(result?.calendars)) calendars = result.calendars;
    else feedbackKey ||= 'calendarFeedUnavailable';
    render();
  }

  /**
   * Apply one subscription action and turn worker errors into localized feedback.
   * @param {object} message Popup action.
   * @returns {Promise<boolean>} Whether the operation succeeded.
   */
  async function apply(message) {
    feedbackKey = '';
    const result = await request(message).catch(() => null);
    if (result && !result.error) {
      if (result.warning) feedbackKey = 'alarmScheduleWarning';
      return true;
    }
    feedbackKey = ERROR_TEXT.get(result?.error) ?? 'calendarFeedUnavailable';
    return false;
  }

  /**
   * Refresh or disconnect one row, then load the current list.
   * @param {string} type Popup action name.
   * @param {string} id Subscription ID.
   * @param {Set<string>} pending Rows busy with this action.
   * @returns {Promise<void>}
   */
  async function changeCalendar(type, id, pending) {
    pending.add(id);
    render();
    await apply({ type, id });
    pending.delete(id);
    await load();
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      if (await apply({ type: 'calendar-add', url: url.value, name: name.value })) form.reset();
      await load();
    } finally {
      submit.disabled = false;
    }
  });
  return { load, render };
}

const GOOGLE_FEEDBACK = {
  'google-calendar-unavailable': 'googleCalendarUnavailable',
  'google-calendar-unconfigured': 'googleCalendarUnconfigured',
  'google-calendar-auth': 'googleCalendarAuthError',
  'google-calendar-sync': 'googleCalendarSyncError',
  'google-calendar-busy': 'googleCalendarWorking',
  'google-calendar-revoke': 'googleCalendarRevocationWarning',
  'alarm-scheduling': 'alarmScheduleWarning',
};

/**
 * Bind Google Calendar actions without exposing OAuth tokens to the popup.
 * @param {Document} document Popup document.
 * @param {(message: object) => Promise<object>} request Worker messaging.
 * @param {() => {translate: Function, locale: string}} language Current language and date locale.
 * @returns {{load: () => Promise<void>, render: () => void}} Load state and update labels.
 */
export function mountGoogleCalendarControls(document, request, language) {
  const status = document.getElementById('google-calendar-status');
  const connect = document.getElementById('google-calendar-connect');
  const refresh = document.getElementById('google-calendar-refresh');
  const disconnect = document.getElementById('google-calendar-disconnect');
  let state;
  let feedback = '';
  let busy = false;
  let requestVersion = 0;

  /** @returns {void} Renders the current Google connection and feedback. */
  function render() {
    const { translate, locale } = language();
    const needsAuthorization = state?.errorCode === 'google-calendar-auth' || feedback === 'googleCalendarAuthError';
    connect.hidden = Boolean(state?.connected) && !needsAuthorization;
    connect.disabled = busy || !state?.available || !state?.configured;
    refresh.hidden = !state?.connected || needsAuthorization;
    disconnect.hidden = !state?.connected;
    refresh.disabled = disconnect.disabled = busy;
    let message;
    if (busy) message = translate('googleCalendarWorking');
    else if (feedback) message = translate(feedback);
    else if (!state?.available) message = translate('googleCalendarUnavailable');
    else if (!state.configured) message = translate('googleCalendarUnconfigured');
    else if (state.error) message = translate(needsAuthorization ? 'googleCalendarAuthError' : 'googleCalendarSyncError');
    else if (state.connected && Number.isFinite(state.lastSuccess)) {
      const time = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(state.lastSuccess);
      message = translate('calendarLastUpdated', { time });
    } else message = translate(state.connected ? 'googleCalendarConnected' : 'googleCalendarReadOnly');
    status.textContent = message;
  }

  /** @returns {Promise<void>} Fetches current state without starting authorization. */
  async function load() {
    if (busy) return;
    const version = ++requestVersion;
    const result = await request({ type: 'google-calendar-status' }).catch(() => null);
    if (version !== requestVersion) return;
    state = result?.googleCalendar;
    render();
  }

  /** @param {string} type User-initiated worker action. @returns {Promise<void>} Updated connection state. */
  async function run(type) {
    if (busy) return;
    requestVersion++;
    busy = true;
    render();
    try {
      const result = await request({ type }).catch(() => null);
      state = result?.googleCalendar ?? state;
      const code = result?.error || result?.warning;
      feedback = '';
      if (!result || code) feedback = Object.hasOwn(GOOGLE_FEEDBACK, code) ? GOOGLE_FEEDBACK[code] : 'googleCalendarSyncError';
    } finally {
      busy = false;
      render();
    }
  }

  connect.addEventListener('click', () => run('google-calendar-connect'));
  refresh.addEventListener('click', () => run('google-calendar-refresh'));
  disconnect.addEventListener('click', () => run('google-calendar-disconnect'));
  return { load, render };
}
