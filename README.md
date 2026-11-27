# ✈ Plane Reminder

A Manifest V3 extension for Chrome, Edge and Yandex Browser.
**10 minutes before** a meeting and **when it starts**, a paper plane flies across the current page
towing a banner such as “In 10 min: Team call · 2:30 PM” or “Starting: …”.

## Features

- Add reminders from the popup: a title plus date and time, or a single **quick add** line
  like `tomorrow at 3pm team call`.
- **Select a date on any page → right-click → “✈ Remind me about a meeting”.**
  A small window opens with the date and title already filled in
  (the title is taken from the text around the date or from the tab title).
- Manual reminders can use the Vercel animation. The extension uses its bundled copy if
  Vercel takes more than four seconds to respond. Calendar reminders always use the bundled copy.
- A system notification is sent when the plane cannot be shown in the focused tab.
- **Plane themes:** the **Plane** tab in the popup offers nine themes (paper, rocket, biplane, airship,
  notebook, pixel, UFO, bumblebee, holiday) or **Random**, which picks a new one for every flight.
  Each theme changes the aircraft, banner, rope and flight style. The choice is saved in `chrome.storage.sync`.

## Calendar subscriptions

Open **Calendars** in the popup and connect up to ten iCal feeds. You can add an optional
name or use the feed’s domain. Google Calendar also offers a secret iCal address. For Yandex
Calendar, use the export link. Outlook and iCloud offer iCal links after you publish a calendar,
subject to your organization’s settings. Anyone with a feed link can read the calendar it shares.
The link must return an iCalendar feed directly over HTTPS, without sign-in or redirects.
`webcal://` links are converted to HTTPS.

While the browser is running, the extension checks feeds at startup and about every five
minutes. It schedules timed events up to seven days ahead. Each feed retains up to 1,000
upcoming events, ordered by start time. Connections are limited to 12 seconds and responses
to 2 MiB. If a refresh fails, the previous successful schedule remains until the next successful
refresh. Use **Refresh** to retry and **Disconnect** to remove a feed and its alarms.
Calendar controls are available in English, Russian, and Chinese. Feed links and calendar event
data are stored locally. Calendar titles stay out of the Vercel animation.

## Google Calendar authorization

Chrome, Edge and Yandex Browser builds with a registered OAuth client can connect the Google
account's primary calendar from **Calendars → Connect Google Calendar**. Sign-in uses
`chrome.identity.launchWebAuthFlow`, so it does not depend on the browser profile's account.
Google prompts for read-only access to events on calendars you own. Plane Reminder reads timed
events from the primary calendar and checks for changes on the same schedule as iCal subscriptions.
The short-lived access token is kept only in session storage and is renewed silently while you stay
signed in to Google in that browser. The event snapshot is stored locally and deleted on disconnect.
If Google authorization is lost, its reminders pause until you connect again.
If Google revocation cannot be confirmed, you can remove access in your [Google Account connections](https://myaccount.google.com/connections).

The repository ships without a Google OAuth client ID. To enable the connection in your build:

1. The manifest's `key` pins the extension ID to `jmilckhbpopibdkfdnjdhmjljbmodlgk` in every
   browser and on every machine, so one redirect URI covers all unpacked installs. The matching
   private key (`extension-key.pem`) is git-ignored; keep it if you need to pack a `.crx`.
   Store listings get their own IDs: add a redirect URI for each one.
2. In a [Google Cloud project](https://console.cloud.google.com/), enable the Google Calendar API.
   Configure Google Auth Platform branding, audience and data access. Add your Google account under
   **Audience → Test users** while the app is in Testing, and add the scope shown below under **Data Access**.
3. Under **Clients**, create a **Web application** OAuth client. Under **Authorized redirect URIs**
   add `https://jmilckhbpopibdkfdnjdhmjljbmodlgk.chromiumapp.org/`.
4. Add the following top-level member to `extension/manifest.json`, replacing the example value
   with the client ID issued by Google:

   ```json
   "oauth2": {
     "client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com",
     "scopes": ["https://www.googleapis.com/auth/calendar.events.owned.readonly"]
   }
   ```

5. Reload the extension and open **Calendars** to connect. For a public release, complete Google's
   publishing and OAuth verification requirements. [Google Calendar scopes](https://developers.google.com/workspace/calendar/api/auth)

## Languages

Russian, English and Chinese. The initial language follows the browser UI language
(`ru*` → Russian, `zh*` → Chinese, anything else → English). The **RU · EN · 中文** switcher
in the popup header changes the language everywhere at once: popup, context menu item,
plane banner and system notifications. The choice is saved in `chrome.storage.sync`.

All interface strings live in `extension/lib/i18n.js`. The extension name and description
shown on `chrome://extensions` live in `extension/_locales/`.

## Supported date formats

| Language | Examples |
| --- | --- |
| Russian | `15.10.2026 14:30`, `15.10 в 9:05`, `15 октября в 18:00`, `3 марта 2027 г.`, `завтра в 10:00`, `в пятницу в 16 часов` |
| English | `Oct 20, 3:30 pm`, `tomorrow at 9am`, `on Friday 18:00` |
| Chinese | `明天 15:00`, `10月15日 下午3点半`, `2026年11月5日`, `周五`, `下周一 10点`, `晚上8点` |
| Any | `2026-11-05T08:15`, `14:30` |

A date without a time defaults to 09:00 and the form highlights it for review.

## Project structure

```
extension/                  the folder loaded into the browser
  manifest.json
  config.js                 PLANE_ANIMATION_URL — the Vercel URL of the animation
  background.js             alarms, context menu, showing the plane, notifications
  lib/date-parser.js        extracts a date and time from free text
  lib/reminders.js          reminder storage and alarm scheduling
  lib/calendar-*.js         subscription lifecycle and shared alarm reconciliation
  lib/ical-feed.js          private feed retrieval and occurrence parsing
  lib/i18n.js               translations (ru / en / zh) and language selection
  lib/plane-themes.js       theme ids, saved theme setting, resolving “Random”
  _locales/                 extension name and description per browser language
  popup/                    popup and the form window opened from the context menu
  popup/themes.js           the theme picker in the Plane tab
  overlay/                  overlay iframe plus the bundled copy of the animation
web/                        deployed to Vercel (the animation page)
  themes.js                 theme data: SVG, rope anchor, banner style, flight parameters
scripts/sync-plane.mjs      copies web/* into extension/overlay/
tests/                      date parsing, calendar sync, alarms, rendering and translations
```

## Installing the extension

1. Open `chrome://extensions` (`edge://extensions` in Edge, `browser://extensions` in Yandex Browser).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder.

To check it, open a regular website, open the popup and click **✈ Preview a reminder**.

## Deploying the animation to Vercel

```bash
cd web
npx vercel --prod
```

Then set the URL once in `extension/config.js`:

```js
export const PLANE_ANIMATION_URL = 'https://<project>.vercel.app';
```

and reload the extension. Users do not need to configure anything.

Redeploy after changing anything in `web/`, including themes. An older deployment ignores the
selected theme, so manual reminders fall back to the paper plane until Vercel is updated.

`web/vercel.json` allows the page to be embedded in an iframe (`frame-ancestors`), including from
the extension. The meeting title is **never put into the URL**: it is delivered to the iframe via
`postMessage`, so it does not appear in Vercel logs.

Demo mode: open `https://<project>.vercel.app/?theme=rocket&kind=at-start&title=Team%20call&time=15:00&lang=en`.
Click to replay; add `&freezeAt=3` to freeze the frame at the third second.

## Development

```bash
npm test        # run the automated suite
npm run sync    # after editing web/, refresh the copy in extension/overlay/
```

After editing `extension/`, click **Reload** on the extension card in `chrome://extensions`.

### How a reminder is shown

```
alarm → background.js → executeScript into the focused window's active tab
  → <iframe overlay/overlay.html#key>   (pointer-events: none, maximum z-index)
      → reads the reminder from chrome.storage.session by key (the page cannot see it)
      → packaged animation (calendar) or configured animation (manual)
          → the plane leaves the screen → { type: 'flight-finished' } → the iframe is removed
```
