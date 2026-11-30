/**
 * Set up a single visible panel with click and keyboard navigation.
 * @param {HTMLElement} tablist Container for buttons linked to their panels by aria-controls.
 * @returns {void}
 */
export function mountPopupTabs(tablist) {
  const buttons = [...tablist.querySelectorAll('[role="tab"]')];
  /** @param {number} index Active tab index. @returns {void} */
  function select(index) {
    // Keep the popup from shrinking when a shorter panel is shown: the toolbar popup sizes itself to the content.
    const body = tablist.ownerDocument.body;
    if (body) body.style.minHeight = `${Math.max(parseFloat(body.style.minHeight) || 0, body.offsetHeight)}px`;
    buttons.forEach((button, position) => {
      const selected = position === index;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      tablist.ownerDocument.getElementById(button.getAttribute('aria-controls')).hidden = !selected;
    });
  }

  select(0);
  tablist.addEventListener('click', ({ target }) => {
    const index = buttons.indexOf(target);
    if (index >= 0) select(index);
  });
  tablist.addEventListener('keydown', (event) => {
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    let next;
    switch (event.key) {
      case 'ArrowLeft': next = (index + buttons.length - 1) % buttons.length; break;
      case 'ArrowRight': next = (index + 1) % buttons.length; break;
      case 'Home': next = 0; break;
      case 'End': next = buttons.length - 1; break;
      default: return;
    }
    event.preventDefault();
    select(next);
    buttons[next].focus();
  });
}

/**
 * Sort the combined timeline and limit the home view to the next five events.
 * @param {Array<{startsAt: number, isCompleted?: boolean}>} manual Local reminders.
 * @param {Array<{startsAt: number, source: string}>} calendar Calendar snapshot.
 * @param {number} now Current epoch milliseconds.
 * @returns {{nearest: Array, all: Array}} Upcoming entries and the full retained list.
 */
export function getReminderViews(manual, calendar, now) {
  const entries = [
    ...manual.map((entry) => ({ ...entry, isCalendar: false })),
    ...calendar.map((entry) => ({ ...entry, isCalendar: true })),
  ];
  const upcoming = [];
  const past = [];
  for (const entry of entries) {
    const target = entry.startsAt > now && !entry.isCompleted ? upcoming : past;
    target.push(entry);
  }
  upcoming.sort((first, second) => first.startsAt - second.startsAt);
  past.sort((first, second) => second.startsAt - first.startsAt);
  return { nearest: upcoming.slice(0, 5), all: [...upcoming, ...past] };
}
