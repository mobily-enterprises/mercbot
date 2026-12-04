# Calendar and contacts layers

Keeps a home's linked Google and Outlook calendars and address books in its shared `events` and `contacts` tables, both
ways (D-246 to D-255): linked by picking, in a Calendars or Address books part or from a chat; kept current by the
platform, with no particular app installed; each change made anywhere in the home sent to the provider first. Every
linked calendar and book is the home's: everyone in it sees its events and contacts.

## Sources

- Main: `packages/apps/src/server/calendarSync.js`
- `packages/apps/src/server/contactsSync.js`
- `packages/apps/src/server/layerLocks.js`
- `packages/apps/src/server/layerWrites.js`
- `packages/apps/src/server/layerAccess.js`
- `packages/apps/src/server/layerSchedule.js`
- `packages/apps/src/server/layerParts.js`
- `packages/apps/src/server/homeLayers.js`
- `packages/apps/src/server/scriptLayers.js`
- `packages/apps/src/server/scriptCalendars.js`
- `packages/apps/src/server/scriptAddressBooks.js`
- `src/components/apps/AppCalendars.vue`
- `src/components/apps/AppAddressBooks.vue`
- `src/components/apps/layerPart.js`
- `src/components/apps/layerPart.css`
- `migrations/20261230120000_layer_links.cjs`
- `docs/providers.md`

## Public contract

- Layer tables (catalog `layer` and `managed`): `events` (calendars: title, starts, ends, notes, status) and `contacts`
  (contacts: name, first and last name, email, phone, organisation, role, address, birthday, comes from), each linked
  record tied to its calendar or book by `calendar_events` or `contact_sources`. A managed field can't be removed or
  renamed (`apps_field_layer_kept`); a linked record's managed fields, of every provider, change only through the layer
  (409 `apps_layer_locked` for a direct write that bypasses it, a bot's bulk change included, D-252).
- Write-through (D-253): a change, removal or new record from a form, the Data tab, a bot's record tools or a script
  goes to Google or Outlook first, as the person who linked the calendar or book, and is saved here only once taken;
  refused is 422 `apps_layer_refused`, waiting for the person's yes 409 `apps_layer_waiting`, nothing changed. New
  events and contacts go to the one calendar or book chosen for them (`new_events`, `new_contacts`), else stay the
  home's own. Contacts are never merged: one contact a source (`comes_from`, D-249).
- Parts: `POST /api/w/:home/apps/:slug/calendars` and `…/address-books` `{ path, op, input }`, `op` one of available,
  link, unlink, sync, newEvents (calendars) or newContacts (address books), as the member using the app. The parts read
  on a calendar or book still being read (at most 50 pages a visit), keep only their latest read, say a failed read with
  Try again, and Connect opens Connect apps on the provider (the home's page with `?connect=<app>`).
- Scripts: `calendars.*`, `addressBooks.*` and `layers.refresh(kind, id?)`, which brings a sync forward to now.
- Schedule (D-254): `layer_links`, one row per linked calendar or book, synced every 15 minutes by the apps' background
  loop as its linker; provider notices at `POST /api/hooks/layers/<home>.<calendar>.<seal>` (202 when sealed, else 404;
  Microsoft's `validationToken` echoed) bring its turn forward.
- Bots (D-255): AppsFeature's `layers`: `stateLine(options)` names the linked calendars and books in every bot's state
  note; `calendarChoices` and `linkCalendar` back the bots' `calendars_link` tool.
- Providers answer the interface in `docs/providers.md`: Google, Outlook and CalDAV calendars and calendar feeds (D-258, D-260, a feed read only; a repeating
  CalDAV event as its occurrences, closed by series within the span read), Google, Outlook and CardDAV address books
  (D-259); a provider other than Google and Outlook is offered in an app only once its owners allow it.
- A layer reaches a provider only through the bots' connected apps, as the person who linked it; never with a key of
  its own, and never for a fenced visitor.
- A sync reads at most a few pages per turn, so a big calendar or book comes in over several turns; one link's failure
  is logged and retried at its next turn.
- The notices' seal is derived from the copy's secret, never stored.

## Proved by

- `tests/server/calendarSync.test.js`, `tests/server/contactsSync.test.js`
- `tests/server/appsCalendarLayer.integration.test.js`, `tests/server/appsContactsLayer.integration.test.js`
- `tests/server/appsCalendarTemplate.integration.test.js`, `tests/server/appsLayerSchedule.integration.test.js`
- `tests/server/appsHomeLayers.integration.test.js`, `tests/server/layerTools.test.js`, `tests/server/caldavApps.test.js`, `tests/server/carddavApps.test.js`
- `tests/client/appAddressBooks.vitest.js`
