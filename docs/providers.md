# Providers of the calendar and contacts layers, and of mail

The calendar and contacts layers (D-246 to D-255) keep a home's linked calendars and address books in its shared
`events` and `contacts` tables, both ways. They never call Google or Microsoft themselves: each provider is one module
in `packages/bots/src/server` (`googleApps.js`, `microsoftApps.js`) behind a Connect app (`plugins/<id>/plugin.json`),
and the layers reach it through the bots' connected apps, as the person who linked the calendar or book
(`layerAccess.js` `layerAsk` → `appConnected.js` `run`). This page is the interface a provider answers, so a new one
(CalDAV, CardDAV) is one module, its Connect app, a few names and its tests.

## How a call reaches a provider

`layerAsk(owner, action, input)` sends `{ app, action, input, account }` to `connected().run`, where `app` is the
Connect app the layer's map names for the calendar's or book's provider (`CALENDAR_PROVIDERS` in `calendarSync.js`,
`CONTACT_PROVIDERS` in `contactsSync.js`) and `account` its account's address ("" for every account). The bots' tools
pick the account's key and call the module named for that Connect app (`CALENDARS` in `botActions.js`, `CONTACTS` in
`accountTools.js`, `CONTACT_APPS` in `contactTools.js`). Every module function takes the key first.

What comes back to the layer:

- A read (`calendar_info`, `contacts_info`) answers the function's value as it is.
- A change (`add_calendar_event`, `change_calendar_event`, `delete_calendar_event`, `contact_change.*`) goes through
  the person's approvals: `{ status: "done", result }` with the function's value as `result`, or
  `{ status: "waiting_for_approval" }`, and the layer changes nothing here until it is done.
- A refusal is `{ error }`. One whose app may not use the Connect app has `code: "apps_connected_not_allowed"`
  (`scriptConnected.js` `NOT_ALLOWED`), which the parts show as a switch to turn on, not a failure.

## Calendars

| Action | Module function | Takes | Answers |
| --- | --- | --- | --- |
| `calendar_info` `calendars` | `listCalendars(key)` | | `[{ id, name, primary?, access, colour?, timeZone }]`, one entry per calendar the account sees; `access` `owner` or `writer` means events can be changed |
| `calendar_info` `changes` | `calendarChanges(key, …)` | `calendarId`, `syncToken`, `pageToken`, `pageSize` | `{ expired, events, nextPageToken, syncToken }` |
| `calendar_info` `watch` | `watchCalendar(key, …)` | `calendarId`, `address`, `channelId`, `channelToken` | `{ channelId, resourceId, ends }` |
| `calendar_info` `stop` | `stopWatching(key, …)` | `channelId`, `resourceId` | `{ stopped: true }` |
| `add_calendar_event` | `addCalendarEvent(key, …)` | `calendarId`, `title`, `start`, `end` (UTC), `description` | the event, with `id` and `etag` |
| `change_calendar_event` | `changeCalendarEvent(key, …)` | `eventId`, `calendarId`, `title`, `start?`, `end?`, `description` | the event, with `etag` (or `updated`) |
| `delete_calendar_event` | `deleteCalendarEvent(key, …)` | `eventId`, `calendarId` | anything; done means gone |

**Changes.** With no `syncToken`, every event from 30 days back; with one, what changed since. One page holds at most
`pageSize` events and ends with either `nextPageToken` (more to read) or the `syncToken` to ask from next time, never
both. `expired: true` when the provider forgot the token: the layer reads everything again. Each event is
`{ id, etag, cancelled, title, start, end, location, description }`: `start` and `end` are ISO times, or dates
(`2030-03-04`) for an all-day event, `end` the day after its last; `etag` changes whenever the event changes, since the
layer skips an event whose `etag` it already holds (so its own change coming back changes nothing). A repeating event
comes one occurrence at a time. The bots' `calendar_info` and `contacts_info` take a `syncToken` or `pageToken` of up to
4,000 characters (`calendarTools.js`, `accountTools.js`): Outlook's are Graph's whole addresses, often past 2,000.

**Lists.** `calendars` and `books` read every page of the provider's list, up to 10 pages: Google's calendar list (250 a
page) and contact groups (1,000 a page), Outlook's calendars and contact folders (`googleApps.js` `calendarList`,
`microsoftApps.js` `everyPage`). A bots' read of events (`calendar_events`) whose calendar list had more pages than that
says `incomplete`, as one whose calendar had more events than a read takes does, so no day after is called free.
A read of events across calendars (`calendar_events`) asks Google once per calendar it shows and Outlook once per calendar, in parallel
(`googleApps.js`, `microsoftApps.js`): neither API reads several calendars' events in one request, so the requests
follow the calendars, not the events.

**Outlook** (`microsoftApps.js`). Its page and sync tokens are Graph's own addresses (`@odata.nextLink`,
`@odata.deltaLink`), and they come back from a script or a bot, so one is followed only at `https://graph.microsoft.com`
(`graphUrl`): any other address is refused, because the account's key goes with every request. Graph's calendar delta
keeps the stretch of its first read (a month back to two years ahead), so its sync token is marked with the month it was
read in (`m<month>~<link>`, `deltaFrom`): one from an earlier month, or one kept before tokens were marked, answers
`expired`, and the calendar comes again whole with this month's stretch, as a CalDAV calendar's week does. A token is
read only when it is that calendar's own delta address (`https://graph.microsoft.com/v1.0/me/calendars/<its
id>/calendarView/delta…`, the id plain, percent-encoded or as `calendars('<id>')`, Graph's words in any case;
`isDeltaOf`), and an address book's only when it is that book's (`…/v1.0/me/contacts/delta`, or
`…/v1.0/me/contactFolders/<its id>/contacts/delta`): anything else under Graph (the person's `/messages`, another
calendar or folder, another user) answers `expired` with nothing sent, so a token can't read something else as events or
contacts (security pass, 2026-12-06). A watched calendar's id that could leave its calendar in the subscription's path (a
dot segment, `?`, `#`, a space, a backslash) is refused before anything is sent.

**Ids in addresses.** An id a provider answered goes into a request's address encoded, as one part of it (Gmail's
message and draft ids, Google Calendar's event ids, Graph's `/events/<id>`); a Google contact's id is only
`people/<id>`, encoded, and anything else is refused in words before anything is sent (`googleApps.js` `personAddress`).

**Links.** An event's page (`htmlLink`, `webLink`) or a file's address is kept on a chat's line only when it is http or
https (`botActions.js` `webLink`); the event and its words are kept either way.

**Notices.** `watch` asks the provider to POST to `address` (the platform's, `/api/hooks/layers/<home>.<calendar>.<seal>`,
`layerSchedule.js`) when the calendar changes, carrying `channelToken` where the provider can. The address is the proof:
the route only brings that calendar's sync forward, so a provider's notice body is never read. A provider that checks the
address first by sending `validationToken` gets it back as plain text (Microsoft's check). `ends` is when the channel
stops by itself; the layer asks again a day before. A provider with no notices refuses `watch` with `{ error }`: the
calendar then syncs every 15 minutes, and its row says so. `watch` takes only an address on this copy's own origin
under `/api/hooks/` (an app's webhook or the layers'), refused in words before the provider is asked otherwise
(`calendarTools.js` `ownHook`, D-136 amended 2026-12-06).

**Words from outside.** An event's title, place and notes, a calendar's or address book's name and a contact's name,
organisation, role and address are whoever wrote them, so a bot reads them marked as information only
(`connectedApps.js` `markedForBot`); the layer and apps' scripts get them as the provider answered (D-258, D-249
amended 2026-12-06). A read's `from` and `to` are a local date or time (`2026-10-28`, `2026-10-28T09:00`).

**A server keeping a repeating event as one object** (CalDAV, `caldavApps.js`): its changes come as the object's
occurrences, 30 days back to a year ahead and at most 100, each `{ …, series, span }` with id `<object>#<its original
start>` (a series cut at its cap says its span ends at the last occurrence read, so nothing past it looks gone; the
sync token carries the week the dates were worked out in, `w<week>~<token>`, and one from an earlier week answers
`expired`, so the calendar comes again whole and the dates move on); the layer (`closeSeries`) cancels an occurrence kept for that series within the span that no longer comes,
leaves older ones, and cancels them all for `{ id: <object>, cancelled: true, series: <object> }`. One occurrence is
changed or removed only in the person's calendar app. A series repeating by the day, hour or minute (one rule, no
`COUNT`, no added dates) is stepped from just before the asked span rather than from its first date (`steppedFrom`), so
one begun years ago still shows within the 5,000 dates a series is walked; weekly and longer ones reach any span within
them. Working out the dates has a fixed number of steps besides (`SERIES_STEPS` 10,000 a series and `READ_STEPS` 50,000
a read, each check of a date against its rule and each year a yearly rule looks through a step; `ruleBudget`), since
ical.js looks for a rule's next date with no end, and a rule that never comes (`FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30`)
would hold the server for good (D-258, amended 2026-12-06): a series past its steps, or any once the read's are spent,
is cut where it got to, covering only to its last date found. A bots' read of a CalDAV calendar or a feed
(`calendar_events`) cut at a series' or the feed's most, or at its steps, before the span's end says `incomplete`
(`cutShort`, the budget's `cut`). An event added with no calendar named goes to the account's first calendar,
as Google's main one would (the account's home holds no events); an account with none refuses it in words. A provider with no live notices answers `watch` with
`{ none: true }`: the calendar comes every 15 minutes, and its row says so without a problem. Every provider is offered
in an app's Calendars as Google and Outlook are, one the app may not use yet named as not allowed, with who allows it
(D-258 amended 2026-12-06; `ALWAYS_OFFERED` is gone).

**A calendar feed** (ICS, `icsApps.js`, D-260) is read whole each time and read-only: its calendar and its events are
named by an id made from its link (`feed:<hash>`, `calendarSync.js` `feedIdOf`), never the link, which is the feed's
secret (a feed linked by its link before keeps the link as its id, and the picker matches it by the id made from it); its events all come as
one series (that id), so one gone from it is cancelled (a feed past 200 events says its span ends before the first left
out); its link may redirect up to 3 times (301, 302, 303, 307, 308), each to an https address and asked through the
account's fetch, which reaches public addresses only, both when it is connected (`icsCredentials.js`) and each time it is
read (`feedAnswer`): a fourth redirect, or one to an address that isn't https, is refused in words; the feed's hash,
marked with the week, is the sync token, so nothing comes when it hasn't changed that week; a feed with no events left comes as its series removed, but one whose events were cut at their steps before the span (D-260, amended 2026-12-06) never does. Its writes are refused, and the layer refuses changes
to its events in words before asking (`READ_ONLY`).

## Contacts

| Action | Module function | Takes | Answers |
| --- | --- | --- | --- |
| `contacts_info` `books` | `addressBooks(key)` | | `[{ id, name, count, primary }]`: the account's whole contacts (`primary`) and its groups or folders |
| `contacts_info` `changes` | `contactChanges(key, …)` | `bookId`, `syncToken`, `pageToken`, `pageSize` | `{ expired, contacts, nextPageToken, syncToken }` |
| `contact_change.change` | `updateContact(key, …)` | `contactId`, `bookId`, `changes` | the contact, with `etag` |
| `contact_change.add` | `createContact(key, …)` | `bookId`, `changes` | the contact, with `id` and `etag` |
| `contact_change.remove` | `deleteContact(key, …)` | `contactId` | anything; done means gone |

**Changes** page as a calendar's do. Each contact is `{ id, etag, removed?, name, firstName, lastName, emails, phones,
organisation, role, address, birthday }`, `emails` and `phones` lists (the layer keeps the first of each), `organisation`
a name (the layer finds or adds the home's organisation), `birthday` `YYYY-MM-DD` or "". A contact deleted, or no longer
in the book, comes `removed: true`.

CardDAV (`carddavApps.js`, D-259) answers the same: address books from the account's home, changes by WebDAV sync
paged as CalDAV's are (`davCommon.js` `syncPage`), vCards read and written with ical.js, a change written with If-Match.
A contact added with no address book named goes to the account's first one, as Google's My Contacts would (the
account's home holds none); an account with none refuses it.

**Writing.** `changes` holds only the fields being changed, by these names: `name`, `firstName`, `lastName`, `email`,
`phone`, `organisation` (a name), `role`, `address`, `birthday` ("" clears one). A provider changes exactly those and
keeps what the person has there that the home doesn't: other emails and phones stay, the new one first.

## Mail

Mail has no layer table (the owner, 4 Dec: too much for the database): apps' scripts read it when they ask, through
`scriptMail.js` (`mail.mailboxes`, `arrived`, `read`, `draft`), and the caller keeps its position. Each provider answers:

| Action | Module function | Takes | Answers |
| --- | --- | --- | --- |
| `mail_account` `labels` (Gmail, Outlook) | `mailLabels(key)` | | `[{ id, name, system? }]`: the mailboxes (Gmail's inbox and the person's labels; Outlook's folders) |
| `mail_account` `arrived` (Gmail, Outlook) | `mailArrived(key, …)` | `mailbox`, `position`, `pageSize` | `{ messages, position, more, expired? }` |
| `read_email` (Gmail, Outlook) | `readEmail(key, id)` | `id` | `{ id, from, to, cc, subject, date, text }` |
| `mail_drafts` `create` (Gmail, Outlook) | `createDraft(key, …)` | `to`, `cc`, `subject`, `text` | the draft |
| `sedna_lists` `teams`, `sedna_messages` `since` and `read`, `sedna_mail` `save_draft` | `sednaApi.js` | as the others, a team as the mailbox | as the others, under `result` |

An Email account (any provider, `imapApps.js`) answers every Gmail function the mail tools call, over IMAP and SMTP
(`@local/account/mail-servers`): its ids are `<uid>@<folder>`, its labels its folders, its drafts the Drafts folder,
sending its own SMTP with a copy in Sent (not on Gmail, which keeps one), and its arrived position `<UIDVALIDITY>|<uid>`.

**Header lines.** Gmail's raw email and the Email provider's message refuse a line break in a value that becomes a header
line (to, cc, the message answered, a file's type: "An email's to can't have a line break in it.", `connectedApps.js`
`oneLineHeaders`) before anything is sent; Outlook takes JSON, with no header lines built. `mail.draft`'s to and cc are
plain addresses, refused in words otherwise (`scriptMail.js`, D-256 amended 2026-12-06), and a script's
`connected.run` input meets the tool's own checks first (D-136 amended 2026-12-06).

**Arrived.** Oldest first, at most `pageSize` a read, each message `{ id, threadId, from, to, subject, received, snippet,
unread }`. The position is opaque to the caller and the provider's own: Gmail's history id (`users.history.list`, the
page token after a `|` when a read stopped part way), Outlook's `<time>|<ids at that time>` (messages received at or
after it, the ones already handed out at that very time left out), Sedna's feed cursor as JSON. No position starts now,
with nothing (Sedna: at its newest events). A position the provider forgot answers `expired: true` with a fresh one.
`more` says another read now has more. A provider never sends: drafts are the only way out.

**Requests at any size** (Data pass, 2026-12-06). Reading or sorting many messages costs a few requests, never one a
message:
- **Gmail** (`googleApi.js` `batchGet`, `batchCalls`, `BATCH_MOST`): the messages a read found (new mail's summaries,
  search, recent mail, the drafts list) are read in one request to Gmail's batch endpoint for every 50, each part
  answered as its own; the bin and its undo (`trash`, `untrash`) go the same way. Other sorting changes the labels of up
  to 1,000 messages in one `batchModify` (`googleApps.js` `organiseEmails`).
- **Sorting by search words** (`organise_email`'s `query`): each provider's `emailIds` lists the matches' ids alone in
  one request (Gmail's `messages.list`, Graph's search or folder list, IMAP's SEARCH), up to 100 (50 for Gmail's bin, one batch of trash calls: `sortMost`), and they're sorted as
  ids are: never a read of each message, so a tidy's sorting costs the same for 40 emails as for 400. Gmail's words
  leave out what a star or a label wouldn't change (`unsortedWords`: `-is:starred`, `-label:<name>`), so its undo
  changes back only what it changed; Outlook's and IMAP's have none yet. Outlook's sort by words looks in the inbox
  unless the words name a folder (IMAP's search already does), never Sent Items, Deleted Items or Junk.
- **Outlook** (`graphApi.js` `graphBatch`, `microsoftApps.js` `organiseEmails`): moving, flags and read marks go through
  Graph's `$batch`, 20 calls a request; a label reads the messages' categories in one batch and writes them in another.
  Graph's own call, refusal and address check (`call`, `graphUrl`) live in `graphApi.js` too.
- **The Request pace counts each call a batch carries** (D-96, amended 2026-12-06): `appRequests.js` `fetchFor` takes
  `init.turns` (a whole number, 1 unless given, never sent to the app), and a batch of 40 takes 40 turns, as Google and
  Microsoft count each part against the account's quota; so after a big batch the account's next request may wait, or
  answer busy, for its share.
- **An Email account** (`imapApps.js`): a conversation is one fetch of its messages' envelopes and structures, then one
  fetch of their text parts for each part number among them (`readMany`); a move on a server without UIDPLUS, and a
  label's undo, find the messages by one search of their Message-IDs OR'd together for every 50 (`uidsByMessageId`,
  `SEARCH_MOST`), never a search a message.
- **Sedna's recent mail** keeps the person's place in the feed by a claim (`feedPositions.js` `keepFeedPosition` with
  `after`, D-15): it is kept only while the place is still the one the read started from, so two asks at once on two
  servers never hand the same mail twice; the one that loses reads again from the winner's place, and after 3 tries says
  "Another reply is reading this person's recent mail just now: ask again in a moment."

## Adding a provider

1. Its module in `packages/bots/src/server`, answering the functions above for the layer it serves, with its tests
   against a stand-in for the service (as `googleApps.test.js`).
2. Its Connect app (`plugins/<id>/plugin.json`): the actions above as switches, and the access each needs.
3. Its name in the maps: the layer's (`CALENDAR_PROVIDERS` / `CONTACT_PROVIDERS`) and the bots' (`CALENDARS`,
   `CONTACTS`, `CONTACT_APPS`); as a choice of the catalog's `provider` field (`calendars.json`, `address_books.json`);
   the layers' reads of linked rows follow those maps (`calendarSync.js` `linkedWhere`).
   For mail, its name in `scriptMail.js` `MAIL_PROVIDERS` and its arrived read as an action of its tools.
4. A layer test with its stand-in answering as above (as `calendarSync.test.js`, `contactsSync.test.js`).

The parts show each provider with its Connect app's logo (`layerPart.js` `providerLogo`), so they need nothing more.
