# Apps data: tables, records and audit

Each home's own tables, made by its Builder bot and shared by every app, bot and person of the
home, with every change audited and nothing ever deleted (D-35).

## Sources

- Main: `packages/apps/src/server/dataGate.js`
- `migrations/20270205120000_audit_events_actor_id.cjs`
- `migrations/20270206120500_unique_field_keys.cjs`
- `migrations/20270207120000_links_in_indexed_slots.cjs`
- `migrations/20270213120000_apps_gone_homes_records.cjs`
- `packages/apps/src/server/changeRecords.js`
- `packages/apps/src/shared/fieldTypes.js`
- `packages/apps/src/server/manyRecords.js`
- `packages/apps/src/shared/sheetColumns.js`
- `packages/apps/src/server/registry.js`
- `packages/apps/src/server/tables.js`
- `packages/apps/src/server/anyapi.js`
- `packages/apps/src/server/homePurge.js`
- `packages/apps/src/server/everyRead.js`
- `packages/apps/src/shared/rhythm.js`
- `packages/apps/src/server/validate.js`
- `packages/apps/src/server/sqlPlan.js`
- `packages/apps/src/server/recordChecks.js`
- `packages/apps/src/server/dataUpgrades.js`
- `packages/apps/src/server/recordFiles.js`
- `packages/apps/src/server/fileEndings.js`
- `packages/apps/src/server/relatedRecords.js`
- `packages/apps/src/server/sheetInput.js`
- `packages/apps/src/server/auditReads.js`
- `packages/apps/src/server/tableCatalog.js`
- `packages/apps/src/server/starterApps.js`
- `packages/apps/catalog/calendar_notices.json`
- `packages/apps/catalog/contacts.json`
- `packages/apps/catalog/crm_contacts.json`
- `packages/apps/catalog/deals.json`
- `packages/apps/catalog/departments.json`
- `packages/apps/catalog/event_attendees.json`
- `packages/apps/catalog/events.json`
- `packages/apps/catalog/graphics.json`
- `packages/apps/catalog/list_items.json`
- `packages/apps/catalog/organisations.json`
- `packages/apps/catalog/place_categories.json`
- `packages/apps/catalog/places.json`
- `packages/apps/catalog/shopping_item_shops.json`
- `packages/apps/catalog/shopping_items.json`
- `packages/apps/catalog/shopping_purchases.json`
- `packages/apps/catalog/shopping_shops.json`
- `packages/apps/catalog/shopping_units.json`
- `packages/apps/catalog/shopping_wants.json`
- `packages/apps/catalog/todo_lists.json`
- `packages/apps/catalog/todos.json`
- `packages/files/src/server/recordFileStore.js`
- `packages/apps/src/server/schema.js`
- `packages/apps/src/shared/where.js`
- `packages/apps/src/shared/formulas.js`
- `packages/apps/src/shared/calculated.js`
- `migrations/20261113120000_baseline.cjs`
- `migrations/20261125120000_app_settings_starter_apps.cjs`
- `migrations/20270119120000_app_settings_sample_calendar.cjs`
- `migrations/20270125120000_app_settings_starter_claims.cjs`
- `src/components/apps/AppsTable.vue`
- `src/components/apps/RecordDialog.vue`
- `src/components/apps/RecordFileField.vue`
- `src/components/apps/uploadFile.js`
- `src/components/apps/fieldValues.js`
- `src/components/apps/tableLinks.js`
- `src/components/apps/linkPickers.js`
- `src/components/apps/AppsActivity.vue`
- `src/components/apps/sheets.js`
- `packages/apps/src/server/rollups.js`
- `packages/apps/src/server/tableGuard.js`
- `packages/apps/src/server/homeZone.js`
- `packages/apps/src/server/periodTotals.js`
- `packages/apps/src/server/calculatedTotals.js`
- `packages/apps/src/server/totalsRead.js`
- `packages/apps/src/shared/fieldChecks.js`
- `packages/apps/src/server/patterns.js`
- `packages/apps/src/shared/tableAccess.js`
- `migrations/20261204120000_app_settings_time_zone.cjs`
- `migrations/20261205150000_app_tables_access.cjs`
- `packages/apps/src/server/platformTables.js`
- `packages/apps/src/shared/index.js`
- `src/components/apps/UploadCard.vue`

## Public contract

- Records live in json-rest-api's AnyAPI storage (taken from JSKIT's `@jskit-ai/resource-runtime/server/anyapi`, the
  copy JSKIT runs; no Mercbot package declares json-rest-api), one tenant per home (`ws:<id>`); tables and
  fields have permanent ids (`t_…`, `f_…`) that are AnyAPI's resource and field names, while keys
  and labels live in `app_tables`/`app_fields`. Renaming changes only the registry. A field a calendar or contacts layer
  keeps (D-252, layers.md) is never removed (`apps.js` `removeField`), renamed (`renameField`) or given checks of its own
  (`changeChecks`: required, pattern, min/max, unique, which would refuse what its provider sends and stop the sync),
  409 `apps_field_layer_kept` (`registry.js` `keepLayerField`); its label stays free. The layer tables' link fields
  (`tableCatalog.js` `LAYER_LINKS`: a calendar's or book's provider, account, id there, who linked it, reading place and
  channel; an event's or contact's link rows) are kept the same way, by a member and an owner alike (D-252, amended
  2026-12-06). Each server keeps one AnyAPI
  instance per home (`anyapi.js`), declaring every table; a change to tables or fields is announced
  (`apps-registry`), and every server drops its instance to build it again, except the one that made a new table or
  field, whose instance has it already (`changed(…, { inPlace })`), so making one costs what it changes, not the
  home's other tables. Field types:
  text, email, phone, choice, link, number, money (whole cents), date (YYYY-MM-DD), yesno, and
  (D-130) person (a member's user id, checked against the home's members whenever a write sets it,
  so a record keeps a member who has left until someone sets another, and labelled by name,
  "Former member" once gone), tags (a list of words, optionally from `choices`),
  url (http or https), longtext (up to 20,000 characters), datetime (an ISO moment) and file and
  image (below). A link takes an indexed text slot as it's made (`fieldStorage` in `anyapi.js`, for a new table and an
  added field alike), so filtering by it is indexed. Five to a table, removed ones included; a sixth is refused
  (`apps_table_slots_full`). AnyAPI refuses to declare indexed a field stored in a plain slot, so a link made before
  links were indexed was moved into an indexed slot, its values kept, by the record store's own `moveAnyApiFieldSlot`
  (migration `20270207120000_links_in_indexed_slots.cjs`, which fails naming any field it can't move). A link may be `unique`: one live record at most per target, kept by the database as a unique field is
  (below; 409 `apps_link_unique_taken`), and reported for an import's rows once among them and against the table, in
  one read per such field (`uniqueTakenIn`), which makes its table a one-to-one extension. In filters, `"x" in tags` is one `jsonb_exists`
  (only for a list field: `"x" in` a text is no database query), and an empty field, `""` to formulas and null in
  the database, is found by a `== ""` written in the formula (null or empty text; a date and time's, a number's and
  a yes/no's slot is only ever null). An empty yes/no is No, as formulas read it: `== false` and `!= true` find it too
  (null or false, D-159). `!=` finds an empty field too, as formulas read it (D-205): `status != "Resolved"` keeps a
  record with no status, as `(slot <> value or slot is null)`, unless the field is compared with what an empty field
  reads as itself (`""` for text, `0` for a number, No for a yes/no: `sqlPlan.js` `emptyIn`), which it doesn't differ
  from. `!(a == b)` is written as `a != b` and `!(a != b)` as `a == b`, so they agree with SQL too; other negations
  stay a SQL `not`. An order comparison (`<`, `<=`, `>`, `>=`) leaves an empty field out, in formulas as in SQL
  (D-205, amended): SQL compares null with nothing, and a formula reads an empty field (`""`, or `-0` for an empty
  number or amount, `formulaValue`) as neither before nor after anything (`formulas.js`'s guard, through
  `patches/@marcbachmann+cel-js+8.0.0.patch`'s `useOrderGuard`), though it is still 0 or `""` to arithmetic and `==`.
  So `due < today()` leaves undated records out, in a list, a script's test and a watch alike, and its negation finds
  them (`(not … or slot is null)`, `emptyKept`). An empty value the formula
  reads (a signed-out visitor's email, a missing `params.id`, `me.id` for a bot) is compared as it is,
  so `owner == visitor.email` never reaches every record nobody owns.
- **A home that goes takes its records** (D-314). AnyAPI's tables key a home only by its tenant, with no foreign key to
  `workspaces`, so `homePurge.js` deletes them. A home goes only with its owner's account: on JSKIT's `account.deleting`,
  every tenant of the homes the person owns (`ws:<id>` and its practice copies', `anyapi.js` `tenantsOf`, which reads
  those homes' slots alone) loses its records and links 1000 rows a statement (`clearSome`), then its unique keys and
  slots (`dropTenant`), before the account and its homes go, wholly, in the request (a failure stops the deletion, and
  asking again finishes it). What homes deleted before this left, migration `20270213120000` deleted once, the same way,
  for every tenant whose home's row is gone; a home marked deleted but kept keeps its records.
- Each table has a fixed number of AnyAPI slots for each kind of value (`schema.js`'s `SLOTS`: 10 for tags, files
  and pictures together), taken for good by every field made, removed ones included; a field past them is refused
  (409 `apps_table_slots_full`, naming the kinds and the number) and the table stays as it was.
- **Database files** (D-130): a file or picture field's value is `{ path, name, size, type }` (never
  required, `apps_file_required`: its file goes on once the record exists), set only by the gate (`attachFile`, `recordFiles.js`; a value sent by path is refused,
  `apps_value_file_from_upload`). The files feature plugs its writer in at start
  (`useRecordFiles`), which copies the file to `/files/db/tables/<table>/<record>/<field>/<name>`
  in the home's storage before the change; a change that fails removes it, and one that replaces
  or clears it removes the old one after it's in: inside a script run's or a button's grouped steps, once their whole
  transaction commits, and a file written in one that is undone goes with it (`fileEndings.js`). A draft's practice
  copy holds the live records' paths, so clearing a file there removes nothing. A picture is PNG, JPEG, GIF or WebP by its
  bytes. A draft's practice data and a visitor add none. Uploads come through
  `POST app-data/tables/:key/records/:id/files/:field` (the files' size limit and picture and
  video check), sent by `uploadFile.js` through XMLHttpRequest (how much has gone up, and `signal` for Cancel; inside a
  phone app with the headers JSKIT gives that address, so the app's token goes only to its own server, D-251). A chosen
  file shows as a card (`UploadCard.vue`, used by `RecordFileField.vue` and the Files area): its name and size; while it
  goes up a bar with "Uploading… N%", "Uploaded; saving it…" once all of it has gone, and Cancel; failed, "Didn't
  upload: <why>" with Try again and Remove. A new record's file goes up once the record is made (the form's button and
  the record dialog's Save say "Waiting for the file…"); one that fails or is cancelled takes the record away again
  (`obsoleteRecord`), the form keeping what was typed and the file (the person's choice, 28 Nov). A request cut short
  (Cancel, a lost connection) sets nothing (`apps_file_incomplete`). `recordFile` serves one by record and field through the gate's visitor rules, for
  a copy's public routes. Files lists `/files/db` read-only in every place (files.md).
- **Related records** (`gate.related`, `relatedRecords.js`): the records linking to one, grouped by
  table and link field, the first 10 of each with its count. That's one read per link field
  pointing at the table, whatever the counts. A visitor gets only the tables their app lets them list, by a link field
  they may read: any other is left out, as a private table is, rather than refusing the answer.
- **The catalog** (`tableCatalog.js`, `packages/apps/catalog/*.json`, D-130): twenty-four shared tables (the layers'
  `calendars`, `calendar_events`, `address_books` and `contact_sources` are layers.md's; Shopping's six `shopping_*` are
  told in templates.md; `calendar_notices`, which Calendar lists, holds what Google and Outlook sent),
  checked at start (`catalogProblems`; a broken file stops the server, naming the problem).
  `ensureTable` makes one with the tables its links need first, once (a same-key table is reused
  and only gains fields, and a choice field the choices the catalog added since, such as a layer's new provider, through
  `registry.addChoices`: added after its own, none taken away, audited; a tags field with no list of its own keeps
  none; seed rows go only into a table it made). `ensureExtension` and
  `ensureOwnTable` make a one-to-one extension and a template's own table. `catalogMatch` finds a
  shared table by key, label or alias, singular or plural. A list table names its own yes/no fields (`"list"`, `listOf`,
  D-311): `takeOff`, ticking which takes a thing off the list (Shopping list's `removed`), and `finished`, marking it
  done or bought (`done` on Shopping list and List items); a bot's ticks of `takeOff` count as taking things off. On
  `mercbot.apps` as `catalog`.
- **Starter apps** (`starterApps.js`): the home's list of apps (`GET /apps`, which its sidebar
  reads as it opens) first installs Contacts and To-dos, empty and published, and makes the shared List items table
  (`STARTER_TABLES`, D-141), once per home
  (`app_settings.starter_apps_at`, set once they're added; a server takes the home's turn first under a row lock,
  `starter_apps_claimed_at`, cleared and retried at the next open after a failure, and a claim ten minutes old, a
  server that stopped part way (D-19), is taken again at the next open, 2026-12-11). A home with an app of that name
  keeps its own. Calendar, the sample app (D-277), comes the same way, with Planner, the bot its template brings
  (D-144), as its bot: to a new home with the others, to a home that had them before at its next open
  (`app_settings.sample_calendar_at` and `sample_calendar_claimed_at`, claimed in the same transaction, cleared and
  retried on its own). A home with an app named Calendar or one from its template, live or removed (a removed app keeps its
  row, D-149), gets none; the note keeps one removed from coming back. One read when they're all there.
- Every write goes through the data gate (`create`, `update`, `markObsolete`, `restore`): values
  are checked by type, links must point to existing records, removed fields are refused, and an
  `audit_events` row (actor, via, field old → new) is written in the same transaction. A write
  whose audit fails doesn't happen. A save given a transaction (a script's run, a template update's tests, a button's
  grouped steps, an import's or bulk change's rows) reads, checks its links and runs its rules in it, so they see what
  earlier steps wrote (D-200, `dataGate.js` `joined`). On a record a calendar or contacts layer keeps, the layers' lock
  (`layerLocks.js`, D-252, layers.md) checks the values written after the table's rules have run, in a single update as
  in many and in a bulk change, so a rule can't fill in a kept field. A put-away record brought back (`restore`) is
  checked as one made now is: the table's rules on creating run on it whole with nothing before it (`broughtBack`), so it
  comes back only where it could be made today (not into an expense claim approved since, not over a room booked since),
  refused `apps_rule_refused` as a save is (2026-12-11). There is no delete. A draft's preview writes to its practice
  copy instead, unaudited (practice.md).
- Many at once (`createMany`, `updateMany`, `markObsoleteMany`, `manyRecords.js`, D-223; a script's
  `records.createMany` and the like): up to 100 records of one table (`MANY_MAX`, else 400 `apps_many_too_many`), each
  with the checks a single write gives it, all or none, in the caller's transaction when it has one; their links and the
  table's rules read once, one insert or update, their audit entries written together, one notice. Not a visitor's.
- Import (`importRecords`) adds a spreadsheet's rows, a whole file of up to 10,000 (`IMPORT_LIMITS.rows`, `sheetColumns.js`;
  else 400 `apps_import_too_many` "An import takes at most 10,000 rows: split the file into smaller ones.", params
  `{ max }`) per call, in one transaction (2026-12-12: a file once went in 500-row calls, and a row refused as a later
  one was written kept the ones before it):
  every row is checked, and one failing row (or a dry run) writes nothing; errors name the file's
  rows. Every row gets create()'s checks (`checkNew`: who may write, types, the rules, read once
  through `beforeSaveEach`, and links, against the records already read for titles) before
  anything is written. Only the linked records the sheet names are read, whatever the linked table
  holds: those whose title, trimmed and lowercased, is a cell's text (a plan field marked `trim`),
  then those whose id is a text no title matched, a query per `PAGE_MAX` texts (another page only while the first's
  total says more match); then the records go in and their audit entries are written together, so a
  dry run writes nothing and each row costs only AnyAPI's insert (a chunk of 500 rows is one insert of records, its id
  update and one insert of their audit entries). Cells are converted first: money
  in units ("$1,250.50" → 125050 cents), yes/no words, dates with a time cut to the day, a link by
  the linked record's title (or id). Each record is audited `via { kind: "import", file }`. The
  Data tab sends the whole file in one request (the route's body limit `IMPORT_LIMITS.bytes`, 20 MB; a file with more
  rows or bytes is refused in the dialog's words before it's sent, `sheets.js` `importRows`), and lists at most 20 rows
  with problems, the server's most: "Nothing was imported", and a list of 20 says it's the first and the file may have
  more (`importProblemsLead`); export writes live records with
  labels as headings, money in units and links as titles, so a file exported can be imported back. The cells and
  columns (`toCell`, `matchColumns`, `rowsFromSheet`) are `@local/apps/shared`'s `sheetColumns.js`, which the bots'
  bulk actions share (D-183).
- Bulk change (`changeRecords`, `changeRecords.js`, D-183) changes a spreadsheet's records, a whole file of up to
  10,000 per call as an import (else 400 `apps_import_too_many` "A change of many records takes at most 10,000 rows:
  split the file into smaller ones.", 2026-12-12), in one transaction: each row `{ id, values, obsolete }`, its cells
  converted as an import's (link titles and members read once for all rows), update() or markObsolete() each with its
  own checks and audit entry, and the whole transaction rolled back when any row fails or for a dry run, so a check
  runs every real check and writes nothing. An empty cell changes nothing.
- Upgrades (D-169, `gate.upgrade(ctx, steps, { dryRun, writable })`, `dataUpgrades.js`): a template's (or the Builder's)
  fills and copies on the home's live records, as the ctx's person, never a visitor's or a practice copy's. The steps
  are checked against the home's tables first (`stepProblems`: tables and fields that exist, values that fit, never a
  computed, owner, unique or file field set, but for a key fill, never a personal table copied), then run in order in
  one transaction (the
  ctx's `txOptions`, an update's, or one of their own): each table through `tableAs` (403 for a private one the person
  may not change, or read for a copy's source), a fill as one UPDATE on AnyAPI's slots through its storage adapter
  (where the field is empty, and its source isn't, `where` compiled as a list's; a key fill's `from` lists 2 or 3 fields
  whose values, joined by ":", fill a unique text field where no other live record of the same person shares or holds
  that key, those that do left empty), a copy reading its source's live
  records at once (more than 10,000 refused 409 `apps_upgrade_copy_too_many`, in words), each new record cleaned as a
  create's (`cleanRecord`, its unique values reported by `uniqueTakenIn`, the database keeping them) and made with AnyAPI's `postMany`, its marks
  one UPDATE. Every change is audited (`via { kind: "upgrade", … }`, the entries written together, the table's notice
  once) and roll-ups follow. A step refused (a 4xx) throws `apps_upgrade_step_failed` with its status, naming the step,
  why and what came before; a step that fails for the server's own reason stays a server error, never a refusal's
  text; either way nothing of the run stays; a dry run runs them and rolls them back, answering the same counts. Its
  statements are as many for 500 records as for 5. The scripts' rules on saving don't run for an upgrade's records.
  A third kind, `own` (`{ own: { table } }`, a template's, the review's Q20), makes a table everyone shared each
  person's own: refused 409 `apps_upgrade_own_rollup` while a roll-up of a shared table adds it up, then two UPDATEs give
  each record without a `whose` (put away ones too) the person who made it, the actor of its first create in the trail
  (`appsRepository.recordMaker`'s subquery, `ix_audit_events_record`), and the rest (a bot's, a job's) the person
  running it (`givenToYou`), each audited; then `registry.makeOwner` makes the table's plain `whose` person field its
  owner field, labelled Whose, in the same transaction (audited `madePersonal`), and the home's cached tables are
  dropped once it commits (`registry.changed`, by the run or by `updateFromTemplate`).
- Reads hide obsolete records unless asked; filters are CEL formulas compiled to SQL on AnyAPI's
  slots through a row policy; totals use `aggregate()` under the same policy, at most 100 groups (`TOTALS_GROUPS`), the largest first (a
  `grandTotal` is the figure across all of them); `totalsListed` (`totalsRead.js`) answers them as `{ totals, capped }`, reading one
  group past the 100 (a period's or a calculated sum's, all of them) so `capped` says more were left out, which a
  screen's totals part says (D-164, amended 2026-12-12); `totals` is the list alone (a script's `records.totals` saved
  saying neither `all` nor `page`). With `page` and `pages`, `totalsListed` answers those pages of 100 (a grouped
  statement each, ties by the group; a calculated sum's sorted alike, `largestFirst`), `capped` when more follow: a
  script's `records.totals` `all` and `page` (`scripts.md`). A page holds up to
  `PAGE_MAX` (200, `@local/apps/shared`) records, and each home's AnyAPI is given the same cap
  (`queryMaxLimit`; json-rest-api's own is 100), so a shorter page is the last one.
  Linked records are read in one query per link field (the row policy's `ids`), so a page costs
  the same at any size.
- **How often (D-164, `everyRead.js`, `anyapi.js` `everyGroups`):** `gate.every(ctx, table, { where, groupBy, date,
  amount })` (field ids: a stored field, a stored date field, a stored number or money field, else 400
  `apps_every_fields`) works out for each group, in one statement however many groups and records, `count` (its dated
  records), `last` (the last day), `perDay` (the amounts before the last day over the days from the first to the last;
  an empty amount, or no amount field, is one), `usualDays` (1 / perDay), `lastsDays` (the last day's amount / perDay)
  and `dueOn` (last + lastsDays, to the nearest day); null with fewer than two different days. So one odd record
  never breaks the query, usualDays and lastsDays are 0 to `EVERY_DAYS_MAX` (36,500) and an amount counts as at most
  `EVERY_AMOUNT_MAX` (1e15) either way, or one when it isn't a number. `rhythm.js` defines
  them and `everyOf` works them out the same way in memory for script tests. It is held as a list is: `tableAs` (private
  tables), `mineWhere` (personal tables), a visitor's fence, the home's AnyAPI tenant and the table (the storage
  adapter's base query), obsolete records left out, in a run's transaction when the api is bound to one (`boundTo`'s
  `trx`). The soonest due first, then by key, at most `EVERY_GROUPS` (100), `capped` when there were more.
- The Data tab's record form picks a link from the target table's first 100 records, or those whose
  text has what the person types, searched on the server (`src/components/apps/linkPickers.js`); the
  record a field links to now is always offered, under its label; a page of choices that couldn't load says so under
  its field until a later one answers. A newer read wins in the Data tab and in Activity: an
  answer for a table, page, search or filter left meanwhile is never shown over the next one's, and another table opens
  at its first page in its own order. Activity's failed read says "The changes couldn't load. Try again." with Try
  again, never "No changes yet"; with a filter of the person's own on, nothing found says "No changes match these
  filters." with Clear filters. Activity's filters (Table, App, Who, From, To) are a row of outlined fields that wraps
  rather than squeezes a label; under 600px they are one Filters button, `$tune`, chosen and counting the person's own
  filters while any is on ("Filters: 2 on"), opening a sheet (the shared dialog frame, full screen on a phone) of the
  same fields, each with its whole label: Apply sets them together, so the trail is read once; Clear is Clear filters;
  closed otherwise, they stay as they were. A change's description wraps at any width, a word longer than its line
  breaking, never cut (2026-12-07). The Data tab's failed read says why (the server's words for a refusal, such as a
  private table) with Try again; a search that finds nothing says "Nothing matches that search." with Clear search; a
  record's history that couldn't load says so in its drawer with Try again, never "No changes recorded."
- Calculated fields (D-78): a field whose `options.formula` is a CEL formula over the same record's
  other fields, stored by field ids (`=f_… * f_…`) and handed to browsers and bots by names
  (`fieldByNames`). Types text, number, money (rounded to whole cents), date or yesno; never
  required, never the title, and no AnyAPI slot: the data gate works the values out on every read
  (`withCalculated` in `toRecord`), in dependency order, a failing formula (say, on a removed field)
  giving null ("—") to it and to what is worked out from it. The registry checks each one when a
  table is made, a field added or its formula changed (`changeFormula`, audited `changedFormula`):
  known fields, built-in functions only (a table serves every app) and none that loops or matches a
  pattern (`map`, `filter`, `all`, `exists`, `exists_one`, `matches`), the field's type, and no chain
  back to itself (`a → b → a`), reading the fields in its transaction with the table's row locked
  (`lockedTable`), so concurrent changes can't make a chain. A value of the wrong type, a date that
  isn't one or a text past 10,000 characters (`TEXT_MAX`) is null. Writes and imports never set one (`apps_field_calculated`; an
  import skips its column). Filters, sorts and groups run in SQL, so they use stored fields only
  (`storedFieldIds`): the gate drops a calculated sort and refuses a calculated group; a sum or
  average of one is worked out from the matching records, read a page at a time, up to 5,000
  (`calculatedTotals.js`), grouped by a stored field, or by a date's day, week, month or year folded as stored fields'
  totals are (`periodStart`, the newest 100 periods, `newestPeriods`); past that it is refused after a count, unread
  (`apps_calculated_totals_too_many`). The owner keeps these limits
  (2026-11-12), said up front: the Data tab's table names under its search box the calculated fields search and
  sorting leave out, and its Fields says why they can't be filtered, sorted or grouped by (`AppsTable.vue`).
  Removing a field lists the calculated fields worked out from it (`fieldImpact`'s `calculated`).
- **Home first (D-130):** a transaction that locks or changes a home's apps or tables takes the rows in the order a
  delete of the home does, so the two never deadlock: `registry.js` `holdHomeOf` holds the home's row shared first
  (`changeFormula`, whose check locks its table's row; `apps.js` uses it for its own), and `addChoices`, `renameField`,
  `changeChecks` and `chooseAccess` write their audit row, which names the home, before changing the field's or table's
  row. The registry takes JSKIT's homes repository (`createRegistry({ …, homes })`).
- Several servers stay in sync: AnyAPI's `onSchemaChanged` and the registry publish notices, and
  json-rest-api's version check catches missed ones.
- Routes under `/api/w/:workspaceSlug/` (sign-in, CSRF, home membership): `app-data/tables`
  (with record counts and the apps using each: every listed table's live records, a personal table's the caller's own,
  in one statement however many tables, `gate.counts` over `anyapi.liveCounts`; `app=<id>` keeps and counts only the tables that app
  uses, for its details, and `brief=true` answers the tables alone, for pickers and filters), `app-data/tables/:key/records` (search, sort,
  pages, show obsolete; create; `PATCH :id`; `:id/obsolete`; `:id/restore`; `:id/history`, whose `before` and Activity's
  are an entry's id, anything else refused 400 `apps_page_before_invalid`, `validate.js` `pageBefore`, 2026-12-11), `app-data/tables/:key/import`
  (`{rows, dryRun, firstRow, file}`, rows keyed by field id),
  `app-data/tables/:key/records/:id/related`, `app-activity` (filters table, app, person or bot, dates; paged by id; From and To are whole days in the home's time
  zone, To running to its next midnight there (`homeZone.js` `dayStart`), and one that isn't a day such as 2026-12-01
  is refused 400 `apps_activity_day_invalid` saying so; a change to a person field names the person, "Former member"
  once gone, with one read of names whatever the page). A script's change, in a record's history and in Activity, is
  said as the person it ran for through its app ("Pat added it (through Shopping)") or, for no one, as "Shopping's job"
  (`appRuntime.js` `changedBy`): the reads name `via.personName` in that same read of names and `via.appName` in one
  read of the page's apps (`auditReads.js` `namedVias`), and a script's actor is named by its key, never its summary
  (2026-12-18). The person-or-bot filter's list is two statements however
  many actors: the audit_events handle's `distinctValues` over `actor_id` lists the home's actor ids, jumping from one
  to the next along `ix_audit_events_actor_id` (home, actor id), ownership applied by the handle (the first 1,000
  actors, `ACTORS_MAX`, the handle's page limit, with `actorsMore: true` when there are others, and the filter says
  "Who lists the first 1,000 people and bots who changed something.", 2026-12-11); then `appsRepository.js`
  `latestActors` reads each one's latest entry for its type and name, one step down `ix_audit_events_actor` (home,
  actor id, id desc) each. One actor's page reads only their entries there too, so neither grows with the home's
  history. `actor_id` is `actor`'s id, set by the database on every write (a trigger), so writers never set it, the
  release before during a deploy included; the entries written before it were filled in by its migration
  (`20270205120000_audit_events_actor_id.cjs`, in id ranges, the index then built CONCURRENTLY) before the servers that
  read it start.

- **Roll-ups (D-140):** a number or money field with `rollup { from, link, measure: sum|count|min|max, field?,
  where? }` (stored by ids, `rollupByNames` gives names back) is a stored column, so filters, sorts and groups use it.
  `rollups.js` follows every create, change, move, mark-obsolete, restore and import of the records it totals, in the
  write's transaction (`dataGate.js` `followed`): one grouped read per roll-up filter, one read of the parents and one
  bulk write of those that changed, whatever how many records each totals; a roll-up of roll-ups follows, three tables
  up at most. Nobody sets one (400 `apps_field_rollup`; imports skip it). `registry.addField` checks it
  (`apps_rollup_invalid`, `apps_rollup_new_table` in `createTable`) and works it out for every record.
- **Field checks (D-140, `shared/fieldChecks.js`):** `min`/`max` (number, money in cents, date), `pattern` with
  `patternMessage` (text, phone; `patternProblem` refuses back-references, nested repeats, look-around and over 200
  characters) and
  `unique` (text, email and url without case, phone, number), kept on every save, change and import (400
  `apps_value_out_of_range`, 409 `apps_value_unique_taken`). Unique is the database's (D-140 amended 2026-12-17): a
  unique field or one-to-one link is declared unique to AnyAPI (`anyapi.js` `uniqueDeclaration`: `ignoreCase` for
  text, email and url, `liveWhenNull` the record's `obsolete_at`, `scope` a personal table's owner field), whose
  trigger fills its key column (`unique_key_1` to `_5` of `any_records`, mapped in `any_unique_keys`) on every write, so
  no server's cached tables and no write past the gate let a second live record hold a value; an empty value never
  counts. The gate answers the database's refusal in the field's words (`recordChecks.js` `uniqueRefusal`, through
  `dataGate.js` `written`), never retried; inside a button's or script's run the value is first looked for without a
  lock (the record store allows no savepoint, so a refusal would fail the run whole), and a change of many records
  empties the unique values it gives first (`patchedMany`), so two may swap. A table has at most 5 unique fields,
  one-to-one links included (`apps_field_unique_too_many`). `registry.changeChecks` changes the checks
  (`apps_field_check_invalid`; making a field unique or no longer unique declares its table again in the change's own
  transaction, `anyapi.redeclare`, which fills every live record's key, or refuses while two live records share a value,
  `apps_field_unique_shared` naming it and how many hold it, read by `anyapi.sharedValue`; removing unique frees the key;
  `apps_field_checks_worked_out` for a calculated field or a roll-up). Migration `20270206120500_unique_field_keys.cjs`
  gave the fields unique before their keys; one whose live records shared a value stopped being unique, with a warning. The
  server runs people's patterns, and `.matches()` in formulas, on RE2's linear-time engine (re2js, a JavaScript port with no native build; `patterns.js`, loaded by
  `validate.js`; `.matches()` through `patches/@marcbachmann+cel-js+8.0.0.patch`'s `useRegExpEngine`), so no pattern
  holds it up whatever the value: JavaScript's own took 34 s for `\d*\d*\d*\d*x` on 800 characters. A pattern must
  compile on RE2 as well as in a browser. Browsers keep their own RegExp, which only checks what
  their own person types (`fieldChecks.js` `usePatternEngine`).
- **Each person's own (D-145, `tableGuard.js` `mineWhere`, `reaches`, `ownerOfNew`; `shared/tableAccess.js`
  `ownerFieldOf`, `isPersonal`):** a table made with `personal: true` has a `whose` field (a person, `options.owner`,
  indexed; the plain `whose` person field a template's update adds before its own step makes it the owner takes an
  indexed slot too, `fieldStorage`, as AnyAPI keeps a field's slot from when it's added) the gate alone sets: a new record is the acting person's whatever was sent, and it never changes. Every read
  (lists, search, one record, totals, counts, link pickers and labels, link checks, imports, history) is ANDed with
  `whose == <the acting person>`; a change or put-away of another's answers 404. A job's run (`everyone`) reaches all and
  names `whose` on what it adds, else 400. Visitors, a bot's watch, a roll-up onto a shared table and removing `whose` are
  refused; Activity shows a personal table's values only to who made the change. `data_tables` and the Data tab say so.
  A table everyone shared becomes personal only through a template's `own` upgrade (above), never by adding the field.
- **Private tables (D-138):** `app_tables.access` { read, change, people } (null is everyone), set by owners and admins
  (`registry.chooseAccess`, `PUT /app-data/tables/:key/access`, 403 `apps_table_access_forbidden` for others, before
  anything is read; change never wider than read,
  `apps_table_access_wider_change`; `apps_table_access_people_missing`; audited). `tableGuard.js` reads who a ctx is
  once (a member's or a bot's person from the call, a job's runs-as person, none once they left) and every gate read,
  get, totals, count, history, related, create, change, import and file goes through `tableAs` (403
  `apps_table_private`); a link into an unreadable table is `{ id, label: null }`, a roll-up over one reads empty,
  related records leave it out, and table lists leave it out (`gate.canReach`), but a bot's `data_tables` names one
  closed to the person it helps under `closed` (D-138, amended 2026-12-18). A visitor keeps to visitor access.
- **The home's time zone (D-140):** `app_settings.time_zone` (null is UTC), chosen by owners and admins
  (`PUT /api/w/:home/apps-time-zone`, audited); until one is (`GET …/apps-theme` answers `timeZoneChosen`), an owner's
  or admin's page sets it from their browser's (`browserTimeZone.js`, with `unlessChosen`, which leaves a zone set
  meanwhile), so a home's apps take their creator's zone, and
  an account still on JSKIT's default UTC takes the browser's too, once on each device; `homeZone.js` holds it (kept a minute a home) around every gate call
  and screen query, so `today()` in a filter follows it, and every date function reads a date and time field as the day
  it falls on there, `formatDate`'s `HH:mm` its time of day there (`formulas.js`, `tests/server/appsDates.test.js`).
  A number that isn't whole is shown with at most 10 significant digits (`showValue`), so arithmetic's noise never shows. Totals group a date field by day, week, month or year
  (`periodTotals.js`: groups read by day, 200 days a read, at most 4,000, folded into the newest 100 periods; records
  on exactly 4,000 different days are all totalled, one more different day refused `apps_period_too_long`).
- **Filters (D-140):** a comparison of two of a record's fields, or of arithmetic over number fields and calculated
  number or money fields made of it, compiles to a `compareExpr` plan built from fixed SQL pieces (`sqlPlan.js`); such a
  calculated field also sorts in the database (`calculatedOrder`).

- **List items (D-141):** the shared `list_items` table for simple lists: `kind` (required, the app's kind of list:
  its namespace), `list_name`, `title`, `done`, `quantity`, `unit`, `group`, `amount`, `due`, `person`, `link`,
  `notes`, `position`; apps filter on and preset their kind, so apps of one kind share the list. An app adds its own
  field to it or an extension table.
- Field and table names: `registry.js` refuses the formula language's reserved words and type names (`namespace`,
  `list`, `map`, `for`, …) besides the names formulas read (`apps_key_reserved`).

## Proved by

- `tests/server/appsPersonalTables.integration.test.js`
- `tests/server/ownerOnlyRoutes.test.js`
- `tests/server/appsBulkData.integration.test.js`
- `tests/server/appsUpgrades.integration.test.js`

- `tests/server/appsRegistry.integration.test.js`
- `tests/server/appsForeignIds.integration.test.js`
- `tests/server/appsDataGate.integration.test.js`
- `tests/server/appsImport.integration.test.js`
- `tests/server/appsWhere.test.js`
- `tests/server/appsCalculated.test.js`
- `tests/server/appsCalculated.integration.test.js`
- `tests/client/appsLinkPickers.vitest.js`
- `tests/server/appsFieldTypes.test.js`
- `tests/server/appsSharedFields.integration.test.js`
- `tests/server/appsRecordFiles.integration.test.js`
- `tests/server/tableCatalog.test.js`
- `tests/server/appsCatalog.integration.test.js`
- `tests/server/appsStarter.integration.test.js`
- `tests/server/appsPeriodTotals.test.js`
- `tests/client/fieldValues.vitest.js`
- `tests/client/tableLinks.vitest.js`
- `tests/server/appsRollups.integration.test.js`
- `tests/server/appsForms.test.js`
- `tests/server/appsPrivateTables.integration.test.js`
- `tests/server/appsDates.test.js`
- `tests/server/appsDates.integration.test.js`
- `tests/server/appsFieldFilters.integration.test.js`
- `tests/server/appsEvery.integration.test.js`
- `tests/server/appsTotalsCapped.integration.test.js` (100 groups say nothing, 150 say `capped`, counted, summed by a calculated field and by day; the same queries at 5 groups and 150)
- `tests/server/appsRegistryHoldHome.integration.test.js`
- `tests/server/appsManyRecords.integration.test.js`
- `tests/server/appsLayerLockRules.integration.test.js`
- `tests/server/appsContactsLayer.integration.test.js`
- `tests/server/layerLockSteering.test.js`
- `tests/client/uploadFile.vitest.js`
