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
- `packages/apps/src/server/appsRuntime.js`
- `packages/apps/src/server/homeLayers.js`
- `packages/apps/src/server/scriptLayers.js`
- `packages/apps/src/server/scriptCalendars.js`
- `packages/apps/src/server/scriptAddressBooks.js`
- `src/components/apps/AppCalendars.vue`
- `src/components/apps/AppAddressBooks.vue`
- `src/components/apps/layerPart.js`
- `src/components/apps/layerPart.css`
- `migrations/20261230120000_layer_links.cjs`
- `migrations/20270107120000_layer_links_lease.cjs`
- `migrations/20270108120000_layer_homes.cjs`
- `packages/apps/catalog/calendars.json`
- `packages/apps/catalog/calendar_events.json`
- `packages/apps/catalog/address_books.json`
- `packages/apps/catalog/contact_sources.json`
- `docs/providers.md`

## Public contract

- Layer tables (catalog `layer` and `managed`): `events` (calendars: title, starts, ends, notes, status) and `contacts`
  (contacts: name, first and last name, email, phone, organisation, role, address, birthday, comes from), each linked
  record tied to its calendar or book by `calendar_events` or `contact_sources` (the catalog's `calendars`,
  `calendar_events`, `address_books` and `contact_sources`). A managed field can't be removed, renamed or given checks
  of its own (`apps_field_layer_kept`, data.md); a linked record's managed fields, of every provider, change only through
  the layer (409 `apps_layer_locked` in words naming its calendar or book, for a direct write that bypasses it, a bot's
  bulk change included, D-252). The lock checks the values written after the table's rules ran, so a rule can't fill in
  a kept field; it reads a record's sources and their calendars or books as the home keeps them, past the table-access
  fence (D-138) but within the home, so a member who may change events but not read the layer's own tables gets the
  lock's refusal, never a 403 (`layerLocks.js`).
- Link fields are the layer's alone (D-252, amended): a linked calendar's or address book's `provider`, `account`,
  `external_id` and `linked_by`, its put-away, a row made already linked, and a `calendar_events` or `contact_sources`
  row tying a record to a linked one are made, changed and put away only by the layer (`ctx.layer`: a part, a script's
  `calendars`/`addressBooks`, a bot's link), else 409 `apps_layer_locked`; a name or colour, and an unlinked ("This
  app") calendar, stay free, as do a practice copy's rows (`layerLocks.js` `checkLinking`, `created`).
- Write-through (D-253): a change, removal or new record from a form, the Data tab, a bot's record tools or a script
  goes to Google or Outlook first, as the person who linked the calendar or book, and is saved here only once taken;
  refused is 422 `apps_layer_refused`, waiting for the person's yes 409 `apps_layer_waiting`, nothing changed. The
  caller's change access to the table (D-138) is checked first, before anything goes to the provider; only the kept
  values that differ from what is stored go (one read of the linked records; moments compared by time, links by id), so
  a whole record saved from the Data tab sends nothing unchanged (`layerWrites.js`). New events and contacts go to the
  one calendar or book chosen for them (`new_events`, `new_contacts`), else stay the home's own; they are checked by the
  gate's own `cleanRecord` (types, required fields) before the provider is asked (`checkedNew`), and made there and here
  while holding the link's lease (`apps_layer_busy` while a sync holds it). An app's rule that refuses the record runs
  only after the provider took it. Contacts are never merged: one contact a source (`comes_from`, D-249), whose words
  always start with the provider ("Google Contacts", "Outlook", "CardDAV").
- Linking: linking a calendar or book again after unlinking takes up its old row ("This app", account and id kept,
  `takenUp`) instead of bringing everything in twice. A provider's change saves the record here before its version, so
  one the home refused is read again at the next sync.
- One sync a link (D-15, `layerSchedule.js` `lease`; `layer_links.lease_until`/`lease_token`): every sync, whatever asks
  it (the schedule's turn, a part's Sync or read-on, an app's button, a bot's link) and on whichever server, claims the
  link's lease in one conditional statement on the database's clock (at most 5 minutes), else answers `busy` and reads
  nothing; a part stops reading on when `busy`.
- A whole read (a link, a relink, an expired place) marks the links it may close as not read again yet, and at its end
  cancels the events and puts away the contacts it didn't bring again: events only starting within the days the provider's whole read
  covers, kept inside its ends (`WHOLE_READ`: Google from 29 days back, Outlook 29 back to 700 ahead); CalDAV and feeds
  close by series.
- Parts: `POST /api/w/:home/apps/:slug/calendars` and `…/address-books` `{ path, op, input }`, `op` one of available,
  link, unlink, sync, newEvents (calendars) or newContacts (address books), as the member using the app. The parts read
  on a calendar or book still being read (at most 50 pages a visit), keep only their latest read, say a failed read with
  Try again, and Connect opens Connect apps on the provider (the home's page with `?connect=<app>`). A public screen
  can't hold a Calendars or Address books part (the save check, `check.js`): their routes are for the home's people.
- Scripts: `calendars.*`, `addressBooks.*` and `layers.refresh(kind, id?)`, which brings a sync forward to now; a public
  app's visitor is refused in words and the schedule is never asked (`scriptLayers.js`).
- Schedule (D-254): `layer_links`, one row per linked calendar or book, synced every 15 minutes by the apps' background
  loop (its own part of `runDue`, beside the scripts' jobs) as the person who linked it, so a home's private events or
  contacts are theirs to keep; a new link's first turn is 15 minutes on, so another server's loop can't read it before
  the link's transaction ends and drop it. Provider notices at `POST /api/hooks/layers/<home>.<calendar>.<seal>` (202
  when sealed, else 404; Microsoft's `validationToken` echoed; a failure of the server's own 500
  `apps_layer_hook_failed`, logged) bring its turn forward.
- Adopting (D-254, amended; `adopt`, `adoptDue`; `layer_homes`, filled once by its migration with the homes that had an
  old Calendar's `cal_calendars` or shared `calendars` or `address_books`): each look first claims up to five due homes (SKIP
  LOCKED, the next look an hour on) and puts every linked calendar and book with no `layer_links` row on the schedule,
  due now, as whoever linked it, else as the home's owner (JSKIT's homes `findById`): a calendar the old Calendar's
  update copied names no one, so it is kept as the owner. A home with no old Calendar left leaves the list.
- The layers' own reads and writes (the schedule's and a calendar linked from a chat) go to the gate past the
  write-through, but in the home's time zone as every other call (`appsRuntime.js` `layerGate`), so a formula they work
  out reads the home's day.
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
- `tests/client/appAddressBooks.vitest.js`, `tests/client/appCalendars.vitest.js`
- `tests/server/appsCalendarSync.integration.test.js`, `tests/server/layerLinksDue.integration.test.js`
- `tests/server/scriptLayers.test.js`, `tests/server/appsLayerHomeZone.integration.test.js`
- `tests/server/appsLayerLockRules.integration.test.js`, `tests/server/appsCheck.test.js`
