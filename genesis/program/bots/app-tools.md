# Bots' Apps tools

Lets every bot work with its home's app data, and the home's Builder make tables and apps, from
chat (D-35).

## Sources

- Main: `packages/bots/src/server/appTools.js`
- `packages/bots/src/server/builderTools.js`
- `packages/bots/src/server/viewTools.js`
- `packages/bots/src/server/tableTools.js`
- `packages/bots/src/server/bulkData.js`
- `packages/bots/skills/shared-tables.md`
- `packages/bots/skills/views.md`
- `packages/bots/skills/building-apps.md`
- `packages/bots/src/server/scriptWriter.js`
- `packages/bots/src/server/botAgent.js`
- `src/components/apps/MercbotFieldRemovalCard.vue`
- `packages/bots/src/server/builderTestTools.js`

## Public contract

- A tool's refusal reaches the bot in its own words; the server's own failure (a fault in the code, the database's error,
  itself or as the cause of the data layer's, the database not reached) is logged, and the bot reads only "Something
  went wrong on Mercbot's side, so this didn't finish. ..." (`appTools.js` `isInternal`), never the query's words; the
  Builder's draft checks and tests say it the same way.
- Every bot: `data_tables`, `data_query` (CEL filter over field names, results marked as data,
  never instructions; a sort by a field the table hasn't is refused naming the fields it may sort by), `data_create`, `data_update`, `data_mark_obsolete` — through the data gate,
  audited as the bot (`via: chat`). More than 5 records of a shared table in one reply (`data_update`,
  `data_mark_obsolete`, `data_change_many`, `data_import`), or every open record of one taken off, wait on one
  `change_many_records` card listing them and how many someone else added, and who (`gate.makers`, D-311). Each
  change is asked at the tool's entry, before anything is awaited, and decided at its write on the reply's total, once
  every change asked has read its table (a file, its rows): the AI SDK runs a step's calls together once the model's
  answer has ended, so a step's calls count each other before any is made. Past the line, the step's every change of
  the table and every later one wait on the one card, which reads the step's titles and makers once for them all, and
  the bot's result says why; what an earlier step already changed stays changed, and the note ("Nothing else is
  changed") and the card say so; nothing is put back (`manyRecords` in `appTools.js`, bug 64). Every record write of
  these tools asks that counter first (one gateway, D-311): `data_attach_file` counts as a change and past the line isn't attached;
  ticking a catalog list's take-off field (Shopping list's `removed`, `listFieldsOf`) takes the thing off as a put-away
  does, its finished field (`done`) is an ordinary change, and whether a step empties the list of its open things (not
  put away, ticked off or finished, as the app lists them) is read once for the step, filtered in the query, however many things it takes off: whether any open thing is left beside them, then which of them are open, a page at a time (their ids 100 to an `id in`, as the data gate takes them); `data_create` counts nothing towards the line. A command's `mercbot-data` writes count too,
  and are refused past the count; a table each person has their own rows of, and `app_call`, aren't counted. A bot
  reads a link or person by its label, a file by its path, and tags as
  their list.
- Shared tables (D-130, `tableTools.js`), for every bot:
  - `data_tables` lists each table's `linksTo`, `linkedFrom` and `extendedBy`, the tables closed to the person the bot
    helps (`closed`, by name, never to be made again, D-138), and `sharedTablesToAdd` (the catalog's tables the home
    lacks, closed ones aside, with their other names).
  - `table_ensure` adds a shared table by its name or another word for it, with what it links to, in one line
    (`postLead`) and no card. A table already there is reused.
  - `table_field_add` and `table_extend` (a one-to-one extension) always ask on a card (`TABLE_ACTIONS` in
    `botActions.js`, run on the person's yes as the bot that asked; approval cards get `apps`), which names the table by
    its name, never its key.
  - `data_attach_file` copies one of the bot's files onto a record's file or picture field; in a private chat, never
    one that is really in the chat's own folder (`existingFile`'s `folder`), whatever its path says.
  - Bulk actions (D-183, `bulkData.js`): `data_export` writes a table's records, or those a filter picks, as a CSV in
    the bot's files (`id`, then each live field by its name; at most 50,000, else a filter is asked for); `data_import`
    adds a CSV's rows as new records (the gate's `importRecords`); `data_change_many` changes the records its `id`
    column names (an empty cell leaves the field, an `obsolete` column of yes marks one obsolete; the gate's
    `changeRecords`). An import or a change is the whole file in one call, up to 10,000 rows, all or none (2026-12-12).
    Both are refused before the file is
    read when the person may only read the table, with `check_only`; audited `via { kind: "import", file }`. The same
    operations answer a command's `mercbot-data` (`commandDataHandler`, given to `files.shell.start` as `data` by
    `commandTools.js` for a `run_command` with `tables: true`, which then runs in a sandbox of its own; refused in work
    another bot asked for), which counts the rows a command writes (at most 20,000). `botGateCtx` is the gate ctx every bot tool works in; `data_tables`' listing is
    `bulkData.tables()`.
  - The apps rules in every bot's instructions (`botAgent.js` `APPS_RULES`) and `shared-tables.md`: records go in
    tables, never a spreadsheet unless asked, and never a second table for what a shared one is for; the one file a bot
    keeps unasked is its notes document, kept "as your template says" (a general bot has no Getting started skill).
  - A reply whose turn saved a spreadsheet nobody asked for is sent back once (`SPREADSHEET_CHECK`, replyChecks.js:
    the turn's `savedFiles()` decide it).
- The home's Builder also: `apps_overview`, `app_get`, `app_create` (the app recorded as made for the turn's person
  and by the Builder, `madeByUserId` and `madeByBotId`, never from what the model says, so its drafts float as that
  person's bubbles alone, `genesis/program/application/amazing-mode.md`), `app_save_draft` (errors come
  back to fix; success posts one `app_draft` card per app, whose summary, which the card and the version show, is the
  whole draft's change since the live version, never one save's step or a test), `table_create`, `field_add`,
  `field_rename`, `field_formula` (a calculated field's new formula, D-78), `field_remove` (posts a card;
  nothing changes until a person confirms). `table_create` and `field_add` take a field's `formula` to make
  it calculated; `data_tables` shows each calculated field's formula by names (`calculated`) and
  `needsAttention` when it can't be worked out; `data_query` refuses a filter or sort on one by name.
  Their descriptions (`CALCULATED_LIMITS`), `BUILDER_RULES` and `building-apps.md` tell the Builder to
  say, whenever it adds one, that lists can't be filtered, sorted or grouped by it and that a sum or
  average of one covers at most 5,000 records, and to offer a stored field filled in by a rule script
  when the person will want that (D-78, the owner 2026-11-12).
- The Builder's save also counts each chips part's rows on the draft's data as it loads them, and more than 6 comes back
  as "draft saved, but a screen breaks the guide" with the select to write (D-283, `chipWalls`); `app_try` answers
  `phone` too (`phoneView.js`): the tried screen at 390 px, top to bottom, each part as the control drawn, and how
  strong what's behind the words is, which the guide has it read before saying an app is done.
- `app_try` (D-71) runs a draft's screen on its practice data and can press a button or submit a
  form with given values (genesis/program/apps/practice.md), its `row` a record's id or the record, by its id; its writes stay in the copy, which the
  person's preview shows and Reset clears. The Builder's guidance (`building-apps.md`, `BUILDER_RULES`)
  is to try each screen and every saving button or form with realistic values, read the record
  back, fix what fails, then tell the person in a line or two and remind them to press Publish.
- `app_test_save` and `app_test_run` (D-175, the Builder's alone) keep a tryout that worked as one of the app's tests and replay
  them (genesis/program/apps/practice.md): `app_test_save` runs the test first (its presses checked on the screens as they run, a records piece as its
  parts) and saves it into the draft, by name, only when it
  passes, keeping the draft's summary of its change (a test is no change of the app's); every `app_save_draft` answers the tests ("Tests: 4 of 5 pass" and the first failure), and a definition sent without
  `tests` keeps the draft's own. The skill's Tests section and `BUILDER_RULES` say: one test for each main action, one for each
  data upgrade, what a person does and sees and never how it looks, few.
- The Builder's scripts (genesis/program/apps/scripts.md): `script_list`, `script_remove`, `script_save` (saved
  only when every test passes) and `script_write`, our own small coding loop (`scriptWriter.js`):
  the model drafts code and tests, they run in the sandbox, failures go back (an answer that wasn't usable JSON is
  said so, and the object alone asked for), at most 5 rounds and
  10 minutes (D-324; each round may write 128,000 tokens; one round when the model call itself fails: a refusal of the work, such as the spending limit, in its own words, a
  provider's failure as "The AI provider didn't answer just now." and any other as "Something went wrong on Mercbot's
  side.", the error itself only in the log), metered like other model calls, each round kept for the Logic tab; nothing is saved
  unless every test passes, and settings the model can't fix fail before any model call. What
  scripts can do is in the Builder's instructions (`BUILDER_RULES`), so a long chat never drops it. Its script guide
  (`SCRIPT_GUIDE`, which `script_write`'s model reads) says the reach rules the gate keeps (D-138 and D-145, amended
  2026-12-23; genesis/program/apps/scripts.md): a job reaches everyone's records only of the personal tables its code
  names in quotes or watches, and only an owner or admin publishes such a job; a job adding to a personal table sets
  whose each record is; a member's button, screen or rule script that read a personal table changes no shared table
  and sends nothing out in that run (web.fetch, ai, mail, connected apps, calendars, address books, an online
  computer.run, chat.tell to anyone but the person using it); and a private table is read only when both the person
  using the app and whoever published it may see it.
- `template_list` and `template_install` (genesis/program/apps/templates.md), and `template_check` and
  `template_update`, which bring an app made from a template up to the template's latest version as a draft (D-130).
- No tool publishes, restores or deletes; people do that from cards and screens.
- Every bot also has `watch_create`, `watch_list`, `watch_pause`, `watch_resume` and `watch_remove`
  (genesis/program/apps/automation.md). `packages/bots/src/server/appJobRunner.js` runs the tasks
  Apps queues (watch runs, button hand-offs) through `runAppTask` in `botReplies.js`, drained on
  shutdown, a task that fails logged with why; a reply claiming a watch change without a watch tool is sent back once.
- Every bot also has `view_save`, `view_list` and `view_get` (D-55): a view saved at once, with one `view` card
  per reply, for what the person it's working for can see. Only the Builder may change a view an app shares. No
  tool shares, restores or retires a view.

## Proved by

- `tests/server/builderDraftMaker.integration.test.js`
- `tests/server/appsScriptWriter.integration.test.js`
- `tests/server/builderInstructions.test.js`
- `tests/server/appsBotTools.integration.test.js`
- `tests/server/appsBulkData.integration.test.js`
- `tests/server/appsTableTools.integration.test.js`
- `tests/server/spreadsheetCheck.test.js`
- `tests/server/appsRules.test.js`
