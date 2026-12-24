# Practice data and trying drafts

A draft's preview, and the Builder trying it, read and write a practice copy of the home's records
instead of the live ones, so Save works in a preview without touching the live app (D-71).

## Sources

- Main: `packages/apps/src/server/practice.js`
- `packages/apps/src/server/trial.js`
- `packages/apps/src/server/phoneView.js`
- `packages/apps/src/server/trialLook.js`
- `packages/apps/src/server/screenPictures.js`
- `packages/apps/src/server/pictureTickets.js`
- `packages/apps/src/server/draftPictures.js`
- `packages/apps/src/server/appTests.js`
- `packages/apps/src/shared/appTests.js`
- `packages/apps/src/shared/presses.js`
- `migrations/20261113120000_baseline.cjs`
- `packages/apps/src/server/runtime.js`
- `packages/apps/src/shared/choices.js`

## Public contract

- One `app_practices` row per draft version (`ux_app_practices_version`) holds the copy's id, the
  tables copied into it so far (`copied`) and when it was last used (`used_at`, touched at most
  hourly). `of(app, versionId)` finds or makes it (two first uses at once get the same row).
- The copy's records are AnyAPI's, under the tenant `ws:<home>:p:<copy id>` (`anyapi.js`
  `practiceFor`), with the same tables and fields as the home's; a new field or table is there at
  once and a removed field drops out. `ensure` copies a table the first time the copy needs it,
  under the row's lock: its newest `PRACTICE_RECORDS` (1,000) records by AnyAPI's row id, with their
  ids, so links between copied records hold. A link to a record outside them shows as missing.
  Those records are read (`anyapi.newestRecords`) and the copy's AnyAPI instance built before the
  lock, and only the writes (`anyapi.copyTable`) run under it: a read waiting for the lock holds a
  connection, so the one copying must need no other, or a fresh copy read by as many as the pool
  holds hangs them all (the views preview after Reset did).
- The data gate takes a practice in its ctx (`ctx.practice`): reads and writes go to the copy,
  linked tables copied as needed, nothing is audited or announced, and each write is listed in
  `practice.changes`. `runtime.js` gives a draft's queries and buttons a practice, never a
  visitor's; scripts run on it with web calls other than GET simulated (`practice.simulated`), and
  their runs aren't kept; askBot is only reported (`wouldSend`).
- `remove(versionId, txOptions)` drops a copy inside the caller's transaction (publishing calls it);
  `reset` drops it and makes a new one (`POST …/apps/:slug/practice/reset`); `sweep`, run with the
  watch loop's pruning on every serving server, clears copies unused for 7 days, each claimed with
  SKIP LOCKED, then records under a copy whose row is gone. A dropped copy takes its records, links, unique keys and
  slots (`anyapi.js` `clearPractice`). A deleted account's homes' copies go with the homes' own records (`homePurge.js`,
  D-314, data.md).
- `trial.tryScreen` backs the Builder's `app_try` (genesis/program/bots/app-tools.md): it runs a
  draft screen's queries on the copy and describes what it shows (text, fields, the first rows of a
  table with their buttons, a list row's switch by the name a screen reader hears and whether it's on, forms,
  totals, hidden parts and formula errors), optionally pressing a
  button, by its path or label (one whose label is a formula by any of the words it can show, any case), with a row
  and form values first (a saving box's − and + as "<label> −" and
  "<label> +", saving the value it shows moved by its step, `steppedValue` as the box does): what was saved, record by record,
  a refusal's message, effects and what was only reported. A button is pressed as the screen shows it (`asShown`,
  runtime.js, 2026-12-11): one its `disabled` turns off is refused, 409 `apps_button_disabled`, its form's `valid` and
  `changed` worked out as the browser's form works them out (required fields, a new record's presets, types and limits),
  so an app's test never proves a press nobody can make. A text given for a file or picture field the form shows is a
  file of that name chosen (`pickedFiles`), as the browser's form holds one until the record exists: the form's formulas
  see it by its name and it fills the field, the record is made without it, and "attach <name> as its <field>" is listed
  with what was only reported; it is never saved as a file, which only an upload stores. A press in a dialog that a
  row's steps open after naming the row in a screen value (`{ "set": { "state", "value": "=row.id" } }`, a lines part's
  Edit too) runs with that value set to the row given, as the row's Edit sets it on the screen, so the dialog's edit
  form saves that row's record (`rowOpening`, `appsTryEditForms.test.js`). It follows a `go` to the screen it ends on. Asked for
  `phone`, it adds what a 390 px phone shows of the screen, top to bottom (`phoneView.js`, D-283: chips past
  `MOST_CHOICES` drawn as a select, and how strong the backdrop is, measured as the save check measures it). Asked
  for `look` (`app_try`'s `look: true`, D-334, `trialLook.js`), it then has the screen it ended on, with its params,
  drawn as a picture (`screenPictures.drawDraft`, below) and described by the Builder's model (`lookAtPicture`, recorded
  for the home as the turn's work) to one fixed question: what shows top to bottom, anything cut off, overlapping,
  crowded, unreadable or too small to tap, empty areas and what stands out first, leaving out the parts the app can't
  change (the draft's "Practice data" notice and a "Test" badge). The description is `look`, beside
  `phone`, fenced as information only; a screen not drawn or a picture not looked at is said in words there, and the
  rest of the tryout stands. A Builder's turn has no cookies, so its look is drawn signed in as the person whose turn it
  is (the turn's own `userId`, never one a model gives): a one-off session of the server's sign-in (`auth.service`
  `oneOffSession`, purpose `screen-picture`, 60 s, for the person's sign-in account, `users.profiles`'
  `authProviderUserSid`) whose cookies the picture's browser carries for its loopback address, with any the server's
  pages also need (`mercbot.picture-cookies`: a person's own copy's key, D-81), and which is ended as soon as the
  picture is drawn or fails. In a chat others can open too, or one whose readers can't be told or name no one (`draftPictures.js`), the look isn't drawn
  (403 `apps_picture_shared_chat`: the picture shows what the person sees, D-112); a server without a one-off sign-in, a person without a sign-in account or
  a session refused is 503 `apps_picture_signin`, each said in words in the look.
- A draft screen as a picture (D-334): `POST …/apps/:slug/screen-picture` `{ screen?, params?, width? }` (width
  320–1024, 390 unless given; 20 a minute) answers anyone in the home the draft screen (its home screen unless named)
  as a PNG of the whole page at that width and at least 844 px high, drawn on a screen as tall as the page (at most
  16,384 px) so a bar fixed to the bottom sits at the picture's bottom, light theme, on the practice copy as the
  preview reads it, once nothing on the page is `aria-busy` (or as it is when the time runs short), at most
  `PICTURE_BYTES` (1 MB: a longer page is cut, its top kept). No draft is 409 `apps_draft_missing`,
  an unknown screen 404 `apps_screen_not_found`, someone outside the home JSKIT's 404. The server issues a one-time
  ticket (`pictureTickets.js`: random, `TICKET_MS` 60 s, bound to the asking request's cookies, the page's path and
  the draft's version) and opens `/w/<home>/apps/<slug>/<screen>?version=draft&in=picture&draft=<version>&ticket=…`
  in a headless Chromium from its PATH, on its own loopback address. An `onRequest` hook answers every `in=picture`
  page itself (403) unless it's a GET from this machine, not forwarded, with an unspent ticket for exactly that page
  and version, which it spends and gives the browser the person's cookies with; the single-user gate lets that page
  through to the hook (D-81). The browser reaches only that address (no other name resolves, every other request is
  aborted, no service worker). One picture at a time a server, three waiting at most (429 `apps_picture_busy`), each
  within `PICTURE_MS` (15 s, 504 `apps_picture_timeout`) of its browser's start, which is closed after each; a server
  with no Chromium, or no loopback address (a Unix socket), answers 503 `apps_picture_unavailable`. The route and a
  tryout's look draw through the same `drawDraftScreen` (`draftPictures.js`, `screenPictures.drawDraft(ctx, ask)`).

- An app's saved tests (D-175, `appTests.js`) run on a practice copy of their own: `practices.forTest(tables, options)` makes
  an id `x_<start in base 36>_<random>` with no `app_practices` row, every table of the home marked copied (so it starts empty and
  never takes live records), handed to the runtime as `ctx.testCopy` (`screenFor` takes its `practice()` for each call);
  `empty` clears it between two tests and `drop` when the run ends (`anyapi.clearPractice`, in the caller's transaction when it
  has one: a template update's). The sweep leaves a test copy younger than ten minutes alone (`testCopyInUse`). A test is
  `trial.tryScreen` steps (a row named by a field of its table and its value, `rowOf`, a value its rows don't have
  refused with the values one of them has; a form's link picked by the title of a `given` record, as
  `given` links one, a title none has failing the step in words, 2026-12-11) with `given` records made first through the
  gate, `expect` checked
  after each step, 2 s a test and 15 s a run on a clock the runner takes. `tryScreen` shows the screen with what the press set.
  A refusal (a 4xx) while making its `given` records or pressing fails the test in its words; a failure of the server's
  own (the database gone) is no failing test: it stays a server error.
- A saved test may give `today` ("YYYY-MM-DD", D-175 amended): while it runs, today() and now() in formulas, list
  filters and scripts are that day (`homeZone.js` `onDay`, formulas' `useDaySource`), so a test about dates passes on any
  day it's replayed. A script a test's press runs joins the caller's transaction (`scripts.js` passes its options on), so
  in a template update's tests it sees the records its test made.

## Proved by

- `tests/server/appsPractice.integration.test.js`
- `tests/server/appsTests.integration.test.js`
- `tests/server/appsTestTools.integration.test.js`
- `tests/server/appsTemplateTests.integration.test.js`
- `tests/server/appsTemplateTests2.integration.test.js`
- `tests/server/appsTemplateTests3.integration.test.js`
- `tests/server/appsTemplateTests4.integration.test.js`
- `tests/server/appsPhoneView.test.js`
