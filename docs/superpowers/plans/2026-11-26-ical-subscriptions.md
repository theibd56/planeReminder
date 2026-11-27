# iCal Subscriptions Implementation Plan

> For agentic workers, use `subagent-driven-development` and track work in the steps below.

**Goal** — Connect multiple iCal subscriptions to Plane Reminder.

**Architecture** — The extension service worker owns calendar fetches, persistence and alarm reconciliation. The popup sends user actions and displays sanitized subscription state. Calendar events use the packaged animation and the existing notification path.

**Stack** — Manifest V3, JavaScript modules, `node:test`, a pinned and bundled RFC 5545 parser.

**Spec** — `docs/superpowers/specs/2026-11-26-ical-subscriptions-design.md`.

## Global constraints

- Read-only feeds, five-minute refresh, seven-day window, reminders ten minutes before and at start.
- Every new or changed helper has JSDoc and behavioral test coverage. Write tests first.
- Secrets stay in trusted extension storage. Remote feed content is untrusted and rendered as text. Calendar names and titles stay off Vercel.
- Keep manual reminders compatible with saved data and prioritize them when calendar timers exhaust the available quota.

## Implementation

- [x] **Feed input** — Add an extension-local feed module. Test URL normalization, HTTPS-only fetches, no cookies or referrer, redirect behavior, body and time limits, sanitized errors, empty and malformed feeds, recurrence exceptions, DST and all-day events. Pin and ship a reviewed parser with its license. Convert events to stable occurrence IDs, titles and start timestamps.
- [x] **Subscription lifecycle** — Add background-only storage and synchronization. Test duplicate URLs, in-flight disconnect, refresh overlap, last successful snapshot on error, and independent failures across providers. Expose sanitized list, add, refresh and disconnect messages to the extension popup only.
- [x] **Alarm delivery** — Integrate recurring sync and calendar occurrences into alarm handling. Test startup, move, cancellation, unchanged refreshes, simultaneous calendar and manual reminders, quota priority and local-only announcement rendering.
- [x] **Popup and verification** — Implement the localized controls and state feedback. Run the full test suite and exercise the unpacked extension with synthetic fixtures on available browsers. Submit the complete change to independent review with attention to URL and title disclosure, untrusted input, resource limits and races.

## Verification

All 56 automated tests passed. Chrome and Edge passed the synthetic subscription flow, including calendar overlay readiness. Edge restored the periodic sync alarm, manual alarms and calendar alarms after a full restart. The parser accepted Google's public holiday feed. Yandex Browser and live feeds from Yandex Calendar, Outlook and iCloud were unavailable for verification.
