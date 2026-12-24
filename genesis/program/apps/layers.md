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
- `packages/apps/src/server/platformTables.js`
- `packages/apps/src/server/registerRoutes.js`
- `packages/account/src/server/workCheck.js`
- `packages/apps/src/server/homeLayers.js`
- `packages/apps/src/server/accountLayers.js`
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
  `external_id`, `linked_by`, `cursor` and `page_cursor`, and a calendar's `channel_id` and `channel_resource` (each
  handed to the provider as the linker; Outlook's are Graph addresses), its put-away, a row made already linked, and a `calendar_events` or `contact_sources`
  row tying a record to a linked one are made, changed and put away only by the layer (`ctx.layer`: a part, a script's
  `calendars`/`addressBooks`, a bot's link), else 409 `apps_layer_locked`; a name or colour, and an unlinked ("This
  app") calendar, stay free, as do a practice copy's rows (`layerLocks.js` `checkLinking`, `created`). The link fields
  of `calendars`, `address_books`, `calendar_events` and `contact_sources` (`tableCatalog.js` `LAYER_LINKS`, the one
  list the locks and reads share) can't be removed or renamed, by a member or an owner (409 `apps_field_layer_kept`,
  data.md), and the lock judges only live fields, so a field of the same name added after one was removed is still the
  lock's.
- Write-through (D-253): a change, removal or new record from a form, the Data tab, a bot's record tools or a script
  goes to Google or Outlook first, its values held to the gate's checks before any of it is sent, as the person who
  linked the calendar or book, and is saved here only once taken;
  refused is 422 `apps_layer_refused`, waiting for the person's yes 409 `apps_layer_waiting`, nothing changed. Any
  member may link a calendar or address book someone else in the home connected, and its changes go by the linker's
  rules alone, as on an account of their own (D-111; the owner, 21 Dec 2026, amending D-311). An account its connector
  keeps for themselves (`onlyConnectorWrites`, the owner, 21 Dec 2026) is linked by them alone, and takes only their
  changes: linking it as anyone else (a script's `calendars.link` or `addressBooks.link`, the bots' `calendars_link`,
  `linkCalendar`) is
  refused before anything is made or asked (the bots' `appConnected.js` `mayChange`), the picker's calendars of it
  carrying the refusal as `keptFor` so a bot's link asks no card; and a write-through of anyone else's change, though it
  acts as the linker, is refused 422 `apps_layer_refused` in the sentence naming the connector ("Sam keeps Google
  Calendar sam@example.com for themselves: only they can send or change things with it. Reading it is fine."): the
  layer passes who made the change (`layerAccess.js` `layerAsk` `writer`: a job's person, else the call's). Its reads,
  and the layer's own syncs, are everyone's. The
  caller's change access to the table (D-138) is checked first, before anything goes to the provider; only the kept
  values that differ from what is stored go (one read of the linked records; moments compared by time, links by id), so
  a whole record saved from the Data tab sends nothing unchanged (`layerWrites.js`). New events and contacts go to the
  one calendar or book chosen for them (`new_events`, `new_contacts`), else stay the home's own; they are checked by the
  gate's own `cleanRecord` (types, required fields) before the provider is asked (`checkedNew`), and made there and here
  while holding the link's lease (`apps_layer_busy` while a sync holds it). An app's rule that refuses the record runs
  only after the provider took it. Many linked events changed together (`layerWrites.js` `sendEvents`, `calendarSync.js`
  `changeEvents`) use the links, calendars and records already read once; each goes to its provider on its own, then
  what the providers took is written here a hundred a call (events, then their versions), so the statements are the same
  for 40 events as for 3; the first refused, or waiting for a yes, stops the rest, those taken before it written. Contacts are never merged: one contact a source (`comes_from`, D-249), whose words
  always start with the provider ("Google Contacts", "Outlook", "CardDAV").
- Linking: linking a calendar or book again after unlinking takes up its old row ("This app", account and id kept,
  `takenUp`) instead of bringing everything in twice. A link first claims its provider, account and id (D-254, D-15:
  `linkingOf`, `whileLinking`, a `layer_links` lease on the record id `linking:<sha256>`, which no record has), before
  the home's rows are looked at, and lets it go and takes it off the schedule once the calendar or book is made or taken
  up; two people linking the same one at once make one, and the second is refused: "This calendar is being linked by
  someone else right now: try again in a moment." ("This address book …" likewise). A linked calendar keeps its colour
  only as a #-code of 3, 6 or 8 hex digits, else none, as every member's picker draws it (`calendarSync.js` `link`), and
  a feed linked by its link before is listed by the id made from it, never by the link, its secret. A link made inside a script run's
  transaction lets its claim go before the run commits, so a second link in that moment can still make a second one. A provider's change saves the record here before its version, so
  one the home refused is read again at the next sync.
- One sync a link (D-15, `layerSchedule.js` `lease`; `layer_links.lease_until`/`lease_token`): every sync, whatever asks
  it (the schedule's turn, a part's Sync or read-on, an app's button, a bot's link) and on whichever server, claims the
  link's lease in one conditional statement on the database's clock (at most 5 minutes), else answers `busy` and reads
  nothing; a part stops reading on when `busy`. Several syncs claiming a link not yet on the schedule at the same moment
  make its row once, and one holds the lease.
- A whole read (a link, a relink, an expired place) marks the links it may close as not read again yet, and at its end
  cancels the events and puts away the contacts it didn't bring again: only the linked events starting within the days
  the provider's whole read covers are marked and closed, the days in the query (`WHOLE_READ`: Google from 29 days back,
  Outlook 29 back to 700 ahead; `coveredWhere`, `markUnseen`, `closeUnseen`), so older ones are never written over;
  their links are read a hundred at a time and written together. Contacts gone are put away a hundred a call, so a book
  that lost thousands still finishes its read. CalDAV and feeds close by series (`closeSeries`): a page's series' links
  are read together and the gone occurrences cancelled together, a few statements a page however many series or
  occurrences it holds.
- Parts: `POST /api/w/:home/apps/:slug/calendars` and `…/address-books` `{ path, op, input }`, `op` one of available,
  link, unlink, sync, newEvents (calendars) or newContacts (address books), as the member using the app; an input that
  isn't an object asks with none. A layer's refusal is 422 in its words; a fault in the code or a database error is
  the server's (500, logged), never shown to the member (`layerParts.js`). The parts read
  on a calendar or book still being read (at most 50 pages a visit), keep only their latest read, say a failed read with
  Try again, and Connect opens Connect accounts on the provider; a provider's problem from `available` is `notAllowed` when
  the app may not use it yet and `mercbotSide` when the refusal is Mercbot's own (an app this copy doesn't have, an
  action its app doesn't offer, an input the part got wrong, a failure on its side, `providerProblem`; a run's connected
  call keeps the refusal's code for it, `scriptConnected.js`), and neither offers Connect, which can't mend them (bug
  71); a read-on step's count is shown on its row from the step's
  own answer, and the list (every provider's) is read again once, when the reading stops (`layerPart.js` `showStep`,
  `readOn`) (the home's page with `?connect=<app>`). A public screen
  can't hold a Calendars or Address books part (the save check, `check.js`): their routes are for the home's people.
- Scripts: `calendars.*`, `addressBooks.*` (their `catchUp()` syncs the 3 linked calendars or books whose last sync
  started longest ago, so one whose syncs never finish still gets its turn) and `layers.refresh(kind, id?)`, which
  brings a sync forward to now and
  is one of the run's record calls (scripts.md), while `calendars.*` and `addressBooks.*` calls have an allowance of
  their own (as many as the run's record calls for calendars, 1,000 records for address books, `BOOK_RECORDS`); a public
  app's visitor is refused in words and the schedule is never asked (`scriptLayers.js`).
- Who unlinks and chooses (D-246, D-249, amended 2026-12-06): a linked calendar or book is unlinked, or chosen for (or
  taken off) the home's new events or contacts, only by the person who linked it or the home's owners and admins, by
  the run's person whether a part, a button or a job asks (`layerLocks.js` `checkKeeper`, `keeperUnlinks`,
  `keeperChooses`, from `scriptCalendars.js` and `scriptAddressBooks.js`); a run for no one is refused. 403
  `apps_layer_not_yours`: "This calendar is linked to Google Calendar by someone else: only they, or the home's owners
  and admins, unlink it or change whether the home's new events go to it." (a book's names its contacts). Taking the
  home's new records from someone else's to one's own is refused alike; the target is checked before any other is
  un-chosen. Anyone may sync and read on; one of the home's own is anyone's.
- An account that goes (D-315, `accountLayers.js` `forgetAccount`, `layers.forgetAccount` of `mercbot.apps`, asked by
  the integrations' `connections.withdraw` for every way an account goes: its bin, Remove from this home, its person
  leaving the home or deleting their account, a disconnect by whoever runs the copy) takes what was linked through it:
  each calendar and book whose provider is the account's app and whose account is its address, under the link's sync
  lease when it is free (a sync already under way isn't waited for, but writes no page once the calendar or book is
  gone, which goes first, or unlinked: `whileLinked`, under the row's lock in the page's transaction), its Google channel stopped as unlink stops it, off the schedule, and its events and `calendar_events`, or
  contacts and `contact_sources`, their Activity entries and the row itself deleted for good, put-away ones too, 200 a
  statement (AnyAPI's `deleteMany`). This is unlike a person's unlink, which keeps the copy as the home's own. An
  organisation the contacts named stays; a calendar unlinked before, and what another account linked, stay.
- Schedule (D-254): `layer_links`, one row per linked calendar or book, synced every 15 minutes by the apps' background
  loop (its own part of `runDue`, beside the scripts' jobs) as the person who linked it, so a home's private events or
  contacts are theirs to keep; a new link's first turn is 15 minutes on, so another server's loop can't read it before
  the link's transaction ends and drop it. Provider notices at `POST /api/hooks/layers/<home>.<calendar>.<seal>` (120 a
  minute from one client address, the route's rate limit, as the address is anyone's who has it; 202 when sealed and
  the calendar is on the schedule, else 404 `apps_layer_hook_missing`; Microsoft's `validationToken` echoed; a failure
  of the server's own 500 `apps_layer_hook_failed`, logged) bring its turn forward to now, but only while it hasn't come
  and its last turn was a minute ago or more (`layerSchedule.js` `notice`, `NOTICE_FLOOR_SECONDS`; `platformTables.js`
  `turnForwardable`, on the database's clock), so however many notices come they bring at most one turn a minute.
  Notices and Microsoft's check are both asked of `listening(token)` first: a home a copy's publish check refuses (`mercbot.publish-check`, D-267, `kind: "layer-notice"`, the calendar's id) is 403
  `apps_layer_hook_refused`, "This calendar isn't taking notices.", its turn left where it was. Each turn the loop
  claims (its next turn already set) asks the copy's optional work check first (D-338 amended 2026-12-23,
  `mercbot.work-check`, kind `layer-sync`, the calendar's or book's record id, the person who linked it; scripts.md):
  a refused turn reads and writes nothing, and the link waits for its next. An app's nudge (`layers.refresh`) keeps
  bringing a turn forward as before.
- Adopting (D-254, amended; `adopt`, `adoptDue`; `layer_homes`, filled once by its migration with the homes that had an
  old Calendar's `cal_calendars` or shared `calendars` or `address_books`): each look first claims up to five due homes (SKIP
  LOCKED, the next look an hour on) and puts every linked calendar and book with no `layer_links` row on the schedule,
  due now, as whoever linked it, else as no one (D-254, amended 2026-12-06): a calendar the old Calendar's update copied
  names no one, so its rows are read as the home's owner (JSKIT's homes `findById`) but no account is used and no
  provider asked; its row says "Syncing with Google failed: no one is kept as the person who linked it: link it again.
  It's tried again every 15 minutes." until someone switches it on again, which links it as them. A home with no old
  Calendar left leaves the list.
- The layers' own reads and writes (the schedule's and a calendar linked from a chat) go to the gate past the
  write-through, but in the home's time zone as every other call (`appsRuntime.js` `layerGate`), so a formula they work
  out reads the home's day.
- Bots (D-255): AppsFeature's `layers`: `stateLine(options)` names the linked calendars and books in every bot's state
  note, each name and account on one line of at most 80 characters, line breaks and control or format characters as
  spaces, given inside the home's data marking (`dataOnly`, information only), so no name adds a state line of its own;
  it names at most 100 calendars and 100 books, adding "and more" when there are others (`SAID_ROWS`); `calendarChoices` and `linkCalendar` back the bots' `calendars_link`
  tool.
- Providers answer the interface in `docs/providers.md`: Google, Outlook and CalDAV calendars and calendar feeds (D-258, D-260, a feed read only; a repeating
  CalDAV event as its occurrences, closed by series within the span read), Google, Outlook and CardDAV address books
  (D-259); a provider other than Google and Outlook is offered in an app only once its owners allow it.
- A layer reaches a provider only through the bots' connected apps, as the person who linked it; never with a key of
  its own, and never for a fenced visitor.
- A sync reads at most a few pages per turn, so a big calendar or book comes in over several turns; one link's failure
  is logged and retried at its next turn.
- A page is applied whole or not at all: its events (or contacts) and the links naming them by their id there are
  written in one transaction (`together`, `layerAccess.js` `inOneTransaction`), a script run's own when it has one, else
  the page's, which asks no provider. A page whose links' write fails leaves no event unlinked, so its next read makes
  each once, never a second copy.
- The notices' seal is derived from the copy's secret, never stored; a notice's token is compared in constant time
  (`calendarSync.js` `takeNotices`).
- An Outlook page or sync token is read only as that calendar's or book's own Graph delta address, else `expired` with
  nothing sent (`docs/providers.md`, D-246 and D-249 amended 2026-12-06); a repeating rule's dates are worked out within a
  fixed number of steps, a cut read saying so and closing nothing past it (D-258, D-260 amended).

## Proved by

- `tests/server/calendarSync.test.js`, `tests/server/contactsSync.test.js`
- `tests/server/appsCalendarLayer.integration.test.js`, `tests/server/appsContactsLayer.integration.test.js`
- `tests/server/appsCalendarTemplate.integration.test.js`, `tests/server/appsLayerSchedule.integration.test.js`
- `tests/server/appsHomeLayers.integration.test.js`, `tests/server/layerTools.test.js`, `tests/server/caldavApps.test.js`, `tests/server/carddavApps.test.js`
- `tests/client/appAddressBooks.vitest.js`, `tests/client/appCalendars.vitest.js`
- `tests/client/appScreenParts.vitest.js` ("a layer part on a screen": a `calendars` and an `address_books` part drawn by their type)
- `tests/server/appsCalendarSync.integration.test.js`, `tests/server/layerLinksDue.integration.test.js`
- `tests/server/scriptLayers.test.js`, `tests/server/appsLayerHomeZone.integration.test.js`
- `tests/server/appsLayerLockRules.integration.test.js`, `tests/server/appsCheck.test.js`
- `tests/server/layerKeepers.test.js`, `tests/server/layerLockSteering.test.js`, `tests/server/layerPartsFailures.test.js`
- `tests/server/homeLayersStateLine.test.js`, `tests/server/outlookDeltaPlaces.test.js`, `tests/server/repeatingRuleSteps.test.js`
- `tests/server/outsideWordsMarked.test.js`
- `tests/server/calendarSeriesCounts.integration.test.js`, `tests/server/layerLinkRace.integration.test.js`
- `tests/server/layerWriteCounts.integration.test.js`, `tests/server/layerPageWhole.integration.test.js`
- `tests/server/appsPublishCheck.integration.test.js` (a refused home's notices, D-267)
- `tests/server/appsWorkCheck.integration.test.js` (a refused home's calendar isn't read at its turn, D-338)
- `tests/server/appsMemberRoutes.test.js` (the notices' route and its limit)
- `tests/server/accountRemovalForgetsSync.integration.test.js` (an account that goes takes its copies, D-315)
- `tests/server/onlyConnectorWrites.test.js` (an account its connector keeps: linking it, and another member's write-through, refused)
