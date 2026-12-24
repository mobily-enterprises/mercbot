# Scripts

Gives apps abilities screens and formulas don't have (D-35, owner 2026-10-29: "make it
powerful"): the Builder writes small scripts with tests; they run sealed off in QuickJS, and
everything they read or write goes through the data gate, audited as the script.

## Sources

- Main: `packages/apps/src/server/scripts.js`
- `packages/apps/src/server/scriptChecks.js`
- `packages/apps/src/shared/bodges.js`
- `packages/apps/src/server/scriptRename.js`
- `packages/apps/src/shared/scriptReferences.js`
- `packages/apps/src/server/scriptPool.js`
- `packages/apps/src/server/scriptWorker.js`
- `packages/apps/src/server/webAccess.js`
- `packages/apps/src/shared/sandbox.js`
- `packages/apps/src/shared/formulas.js`
- `packages/apps/src/shared/check.js`
- `packages/apps/src/server/runtime.js`
- `packages/apps/src/server/dataGate.js`
- `packages/apps/src/server/watches.js`
- `src/components/apps/AppLogic.vue`
- `src/components/apps/AppsScripts.vue`
- `src/components/apps/scriptsList.js`
- `src/components/apps/scriptFunctions.js`
- `migrations/20261113120000_baseline.cjs`
- `packages/apps/src/server/scriptDrafts.js`
- `packages/apps/src/server/scriptPeople.js`
- `packages/apps/src/server/hostRefusal.js`
- `packages/apps/src/server/scriptSchedule.js`
- `packages/apps/src/server/scriptDocs.js`
- `packages/apps/src/server/scriptComputer.js`
- `packages/apps/src/shared/schedules.js`
- `migrations/20261205130000_app_scripts_drafts.cjs`
- `packages/apps/src/server/scriptTools.js`
- `packages/apps/src/server/everyRead.js`
- `packages/apps/src/shared/rhythm.js`
- `packages/apps/src/shared/route.js`
- `packages/bots/src/server/appTools.js`
- `packages/apps/src/shared/computerCheck.js`
- `packages/apps/src/server/appWebhooks.js`
- `migrations/20261221120000_app_webhooks.cjs`
- `packages/apps/src/server/appsRuntime.js`
- `packages/apps/src/server/registerRoutes.js`
- `packages/apps/src/server/totalsRead.js`
- `packages/apps/src/server/tableGuard.js`
- `packages/apps/src/server/jobReach.js`
- `packages/account/src/server/workCheck.js`

## Public contract

- A script (`app_scripts`, one per app and key, versioned and audited as action `script`) has a
  kind, a summary people read, code defining `main`, tests and settings. It is saved only when
  `checkScript` passes and every test passes against an in-memory stand-in of the record
  functions (seeded by the test's `records`, answering `web.fetch` from its `web`; its `records.totals` answers as the
  gate's does, the largest first and ties by the group, `all` and `page` alike, `tests/server/scriptTestTotals.test.js`,
  D-164 amended 2026-12-12); people read scripts in the app's Logic tab and never edit them. `checkScript` refuses a
  `records.totals` call whose options object's own settings say neither `all: true` nor `page` (`TOTALS_UNSAID`, the
  script guide's words): one inside another setting (`params: { page }`) is that setting's, options in a variable are
  out of sight, and a comment or text naming `records.totals(` is no call (2026-12-12). A save's tests run side by side
  (D-35, amended 2026-12-18): a script's tests, and every script a save checks together (`scripts.saveAll`: a template's
  install or update), go to the script pool at once, which runs as many as it has workers and queues the rest, so one
  save may hold all of its server's workers for a moment; the answers and results keep the order given, and a script
  with a failing test is refused as before ("N of M tests failed; nothing was saved.";
  `tests/server/scriptTestsSideBySide.test.js`, `tests/server/appsScriptSaveSideBySide.integration.test.js`).
- Kinds: `action` (button step `{ runScript: { script, input } }`, returns notify / go /
  openDialog; not on public screens), `source` (screen query `{ script, input }`: a list for
  tables, `[{ label, value }]` for totals and charts, one object for single values; allowed on
  public screens, where it runs with the visitor's access and reaches only what the app lists,
  D-66), `rule` (settings `{ table, on }`; runs inside the data gate before every
  create and update by anyone; `{ refuse }` stops the save with that message (`refuse: true`, with no words, says
  "“<summary>” refused this save."), `{ set }` fills fields; a failing rule stops the save; rules only read; a save in a transaction runs its rules in it, seeing what
  the transaction wrote, D-200; a rule the Builder saves that copies a field of the record a link points to into its
  own, `records.get` then `set`, is refused for a `lookup`, D-334, `shared/bodges.js`), `function` (settings `{ params }`; pure
  and synchronous; formulas call it by key on the server and in the browser, never in filters),
  `job` (settings `{ every, at, day, days, dayOfMonth, timeZone }`, `timeZone` a zone such as Europe/Rome or `"home"`, the
  home's own as it is when its next slot is worked out (published, run, switched on, brought back: `nextSlotOf`, D-308),
  so a ready-made app's morning job runs at its hour wherever the home is; `every` 15min, hour, day, week or month
  (`scriptSchedule.js`, described in words by `shared/schedules.js` `jobSchedule`; an hourly job runs at `at`'s
  minutes on the local clock, so a zone half an hour off UTC runs its :00 job at its own :00), or `{ watch: { table, on, condition } }`,
  given up to 100 changes a run with how many more, each `{ action, by, byKind, changed, record }`, `byKind` the kind of
  caller that made it (person, bot, script, visitor or system, D-140 amended 2026-12-23); claimed
  once across servers by the watches loop; a job's own writes don't set it off again; the changed records are read as
  the job's person, D-138, so it sees a private table's changes only when they may read it). A removed app's jobs and rules
  don't run (D-149): the timetable and watch claims and the rules a save runs read only `appLive` scripts
  (`platformTables.js`, through the apps' join source), and bringing the app back starts its jobs from then on
  (`jobsRestarter`: each timetable's next slot from now, each watch from the change horizon). On the server that claims
  shared work, the watches loop's other turn is `appsRuntime.runDue`: the scripts' due jobs (`scripts.runDue`, 20 at most
  a turn) and the layers' schedule (layers.md) as two parts, so a script job that keeps failing is logged and never
  stops calendar and address-book syncing; either part stopping at its most says more may be due.
- **The work check (D-338, `scripts.js` `runDue`, `refusedWork`):** each claimed due job, on its timetable or watching,
  is asked of the copy's optional `mercbot.work-check` (`@local/account/work-check` `workGate`, account-menu.md) before
  it runs, as `{ kind: "job", workspaceId, subjectId: <the script's id>, userId: <its person, null once they left> }`.
  A refused job does nothing: its slot or its changes pass as claimed, so it runs again only at its next, and its run
  row says why ("Didn't run: <the check's sentence>", else "Didn't run: this home's jobs can't start right now.", `ok`
  false, `via.refused`), in the Logic tab's Latest runs. Without the capability nothing is asked; Mercbot has none. Date
  fields' reminders (data.md) and the layers' turns (layers.md) ask it too.
- Sandbox: fresh QuickJS runtime per run in pooled worker threads (2 warm, 4 top-level runs per
  server; runs started while another script's call is answered skip the queue); 1 s of the
  script's own running time, 32 MB, 256 KB stack, worker heap 64 MB, wall watchdog 30 s (rules
  10 s) that replaces the worker, and bounds a worker's start too: one not ready within the run's wall time is stopped
  and the run refused ("the sandbox didn't start within …"), so it never holds the run's place; 50 record calls (each `route.order` and `layers.refresh` one of them, 2026-12-11) and
  5 web calls per run; a run still waiting for its turn when the server stops is refused ("scripts are stopping on this
  server") and starts no worker; JSON only in and out;
  `console.log` kept with the run. Formula functions run in the main thread (100 ms, 8 MB).
- A run that fails is refused in a person's words (422 `apps_script_failed`, a rule's 400 `apps_rule_failed`, the
  run's own error kept in `params.reason` and the run): a JavaScript fault (a TypeError and the like) says
  "“<summary>” has a fault and stopped; nothing changed. An owner or admin can switch it off in the Logic tab.";
  anything else gives the script's or the platform's words without "Error: ".
- Record functions: `records.list/get/totals/create/update/markObsolete`, by field name (links as
  ids, money in cents); `where` is a formula over the table with `params` (texts, numbers, yes/nos, or a list of at most
  100 texts). A where may match the records' own ids with `==`, `!=` or `in` (D-166: `"=id in params.ids"`, at most 100
  ids, a value that isn't an id matching none, `sqlPlan.js`), the home's records only, in one statement. `titles: true` on
  `records.list` and `records.get` adds `titles: { <link field>: <its record's title> }` from the labels the read
  already has, and on `records.query` each group's `title` from one read of the linked table (`gate.getMany`);
  without it records keep their shape. A table with a field called `titles` refuses it.
  `records.totals(table, { groupBy, sum | avg, where, params, all: true | page })` (D-164, amended 2026-12-12): with
  `all: true` every group `[{ key, count, total? }]`, the largest first and ties by the group, one grouped statement and
  one of the run's record calls for each 100 groups (past the calls left, refused as any call past them); with `page`
  (1, 2, …) that page's 100 as `{ totals, capped, next }`; a call saved before with neither answers the 100 largest as a
  list (`gate.totals`). `tests/server/appsScriptTotals.integration.test.js`.
- `web.fetch(url, options)` reaches only https origins on the home's list (`app_web_access`, which everyone in the home
  reads with the Scripts tab, `GET /api/w/:slug/apps-scripts`, and only owners and admins change, `PUT
  /api/w/:slug/apps-web-access`, else 403 `apps_web_access_manage_forbidden`), never
  private addresses (checked on the connected address), no redirects, 10 s and 1 MB per call;
  secret headers are sealed by the account's sealed values for their home and address ("app_web_access:headers", the
  row's lasting name, as the list is written whole each time; `webAccessColumn` adds them to the account's re-seal
  upkeep), added by the server and never shown again. A script never sets
  the headers the server sets itself (`Host`, `Connection`, `Content-Length`, `Transfer-Encoding` and the like,
  `webAccess.js` `SERVER_HEADERS`): its own Host would send the address's secret headers to another site behind the same
  server or CDN, so such a call is refused in words naming the header, before anything is sent (2026-12-11). A server without
  a key keeper, or with another key, still lists the address, its headers marked `secretHeadersUnavailable`, and the Scripts
  tab says they can't be read on this server and that whoever runs the copy sets `MERCBOT_VAULT_KEY`; saving the list
  with such an address given no headers keeps them sealed as they were (2026-12-11: the save failed, 503 or 500). A
  secret header the server sets itself is refused when saved, 400 `apps_web_header_server`, naming it (2026-12-11).
  In a test copy (`APP_ENV` development, test or staging, D-69, D-87) any method but GET is logged,
  not sent, and answers status 200 with no body; a copy without `APP_ENV` is refused.
- App Center's Scripts tab (`AppsScripts.vue`, `scriptsList.js`, D-202): every published script of the home from
  `scripts.overview` (`GET /api/w/:slug/apps-scripts`, in its apps' name order, each with its app's slug, name, icon,
  colour and picture and its last run, never a removed app's scripts nor any script's code and tests, which the Logic
  tab reads; found by its home through `ix_app_scripts_home`), as a list grouped by app (an app's id is required, so
  every script has one): each app a closed expansion panel whose button (`aria-expanded`) shows its tile, name and how
  many scripts it has ("1 script", "4 scripts", `scriptCount`), counted from that one answer, and "· N failed" in the error colour when any of its scripts' last runs failed
  (`failedCount`, as its rows say Failed; never a formula function); opened, it lists exactly
  that app's scripts under Open <app>, which opens the app the one way an app opens (2026-12-07); a row says what the script does, its key, its kind as a chip and its last run from now ("OK · 2 h ago",
  "Failed · 5 min ago" in the error colour with its icon, "Not run yet", "Runs in formulas"), the full time in its
  title; then the web addresses above. A list that doesn't load says why in the tab, with Try again.
- Owners and admins switch a script off and on (`PUT /api/w/:slug/apps/:app/scripts/:key/enabled`, else 403
  `apps_script_switch_forbidden`,
  the Logic tab's Turn off, whose refusal the app's snackbar says in its words while the scripts stay on show; scripts
  that couldn't load say so in the tab with Try again): a switched-off rule stops checking saves, a switched-off button or
  data script says so in place, and a job stops running. The Builder removes one with
  `script_remove` when the person agrees, and renames one with `script_rename` (`scripts.rename`, `scriptRename.js`):
  saved under the new key as it is, the draft's references moved to it (a query's or a button's `script`, a
  function's calls in formulas), the old key removed in the draft and gone when published; a key that isn't one is
  400 `apps_script_key_invalid`, one already used 409 `apps_script_key_taken`. `script_list` marks `unused` a button's,
  screen's or function script the draft names nowhere (`scriptReferences.js` `usesScript`, the same walk the rename
  moves references with); rules and jobs run by themselves and are never marked.
- Runs are kept (`app_script_runs`, last 200 per script; the hourly prune reads and deletes the older ones 1,000 a
  statement, at most 50 such batches a sweep, `pruneRuns`) with time, calls, error and log, a row per run; a save records its rules' runs at once, an import (`beforeSaveEach`'s `flush`) records
  all of its rows' rule runs together once the rows are checked, a dry or failed import's too;
  `GET /api/w/:slug/apps/:app/scripts` returns an app's scripts, each with its latest 20 runs, and coding-loop rounds;
  the Logic tab names them Latest runs (`AppLogic.vue`), never a count that reads as every run.

- **Drafts (D-139, `scriptDrafts.js`):** saving or removing a script writes the app's draft row (`app_scripts.draft`,
  `removed`; unique app, key and draft), its `createdBy.savedBy` naming who saved it (`saverOf`, below); the live app
  runs live rows only, a draft's preview the draft's (rules included). `apps.publish` copies each draft onto its live
  row in the publish's transaction, stamping `createdBy.publishedBy` (`publisherOf`, below), and keeps the live scripts
  on the version (`app_versions.scripts`); `apps.restore` makes a version's scripts live again, stamped as its
  restorer's. Switching off or on acts on the live row at once; switching a job on makes it run as whoever switched it
  (`runsAsUserId`, which saving a job sets to its saver and their leaving the home empties, `forgetPerson`).
- **All or nothing (D-140):** a button's, a job's and a screen's data script's run is one transaction (`wholeRun`,
  `WHOLE_RUNS`); the gate's writes and the record store's calls join it (`boundTo`), and so does queued AI work. A
  job's budget (`LIMITS.job`) is 5 s, 60 s and 200 record calls.
- **Who acted (D-140, `scriptPeople.js`):** a rule's `actor` is `{ type, id, name, role, for }`, `for` the person the
  change is made for (`{ id, name, role }`: the person, the one a bot works for, a button's or a job's person; null for a
  visitor's or a job whose person left; `scripts.js` `ruleActorOf`, D-140 amended 2026-12-23), and buttons', screens' and
  jobs' scripts get `people.me()` (null for a visitor), worked out once a run however often it's asked; the role comes from
  the request's membership, else the home's (`roleOf`, a required collaborator).
- **Values (D-140):** scripts read tags as a list, a file or picture as `{ name, size, type }` and a link as its id.
- **Who made it live (D-138, amended 2026-12-23; `scriptDrafts.js` `publisherOf`, `saverOf`, `savedByOf`;
  `tableGuard.js` `authorReaches`):** a screen's, a button's or a rule's script (a bot's `app_call` of one too) runs as
  whoever uses it, but its run carries `ctx.author` (`scripts.js` `authorOf`): who made it live, `publishedBy`, the
  person publishing or restoring, or "home" for a ready-made app not changed since its template (D-141) and for what
  Mercbot publishes; a row made live before that was kept takes its app's live version's publisher (`publishedByOf`).
  The gate (`tableAs`, `can`) lets such a run read or change a private table only when that person may too, however the
  person using it may, links, roll-ups and related records alike: else 403 `apps_table_private`, "<Table> is private,
  and this app's script was made live by someone who may not see its records, so it can't see them for anyone: an owner
  or admin who checks the script can publish the app to let it." ("change" for a write). The home's own reaches what
  the person using it reaches. In a draft's preview a draft script is bounded alike by who last saved it (`savedBy`:
  the person saving, or the person a Builder saves for; "home" for a template's install or update as it has it; one
  saved before names its saver if a person saved it, else no one, who reaches no private table), in words saying "this
  draft's script was last saved by someone who may not see its records, so its preview can't see them for anyone: an
  owner or admin who checks the script can save it again to let it."; a script the draft didn't change is bounded by
  its publisher. An app's saved tests (D-175) run on a copy of their own (`practice.js` `isTestCopy`) and aren't
  bounded. A job has no author: it keeps its own person (D-136).
- **Personal tables (D-145, amended 2026-12-23):** a button's, screen's or rule's run reaches only its person's records
  of a personal table. A job's run works for everyone, reading every person's records and naming `whose` on what it
  adds, only on the tables its code names as plain quoted keys and the table it watches (`jobReach.js` `reachOf`, the
  run's `everyone` set); a personal table it reaches any other way (a key it builds) it reaches as its person
  (`runsAsUserId`). Publishing or restoring a new or changed job that reaches one needs an owner or admin
  (permissions.md, 403 `apps_job_personal`). A button's script may return `celebrate`.
- **What a member's script does after reading a personal table (D-145, amended 2026-12-23; `tableGuard.js`
  `personalHeld`):** the run keeps the first personal table whose records it read (`mineWhere`, `reaches`). When its
  author (above) is neither an owner nor an admin, nor the home, the rest of that run changes no shared table (403
  `apps_personal_shared`, "This app's script read records of <Personal>, which each person keeps to themselves, so it
  can't change <Shared>, which everyone shares, in the same run: an owner or admin who checks the script can publish
  the app to let it."; a screen's run is all or nothing, so nothing of it stays), and sends nothing out
  (`refuseSendingOut`, asked by `scripts.js` `sendingOut` before each host call, 403 `apps_personal_out`, "… so it can't
  use web.fetch in the same run, which could send them on: …"): `web`, `ai`, `mail`, `connected`, `calendars` and
  `addressBooks` (whose layers write to Google and Outlook, `OUTSIDE`), `notify.email`, `chat.tell` and `notify.member`
  to anyone but the person using it, and `computer.run` on a computer with the internet on (below). It may still change
  the personal table itself and tell its own person; `records`, `route`, `people`, `docs`, `layers.refresh` (a nudge of
  the home's own schedule) and `webhooks` (which open addresses for others to call and send nothing) aren't bounded.
  An owner's, an admin's or the home's script, and a job (bounded by `jobReach.js`), are not held.
- **An app's own bot (D-144):** `ai.work` and `ai.picture` with the bot "default" (or none), `computer.run` and
  `chat.tell` go to the app's bot by the one rule its chat follows (D-147, `appBots.js` `appBotOf`): its own
  (`apps.bot_id`, a template's, D-144) while it's in the home and not archived, else the home's main bot; a bot named
  is that bot, found by name in any case, and refuses while it's archived.
- **Documents (D-140, `scriptDocs.js`):** `docs.pdf({ template, record, into, name })` for buttons and jobs, 3 a run:
  the template's `{{field}}` and `{{lines:table:link:fields}}` filled and escaped, made a PDF through the gate
  (`gate.makeDocument`, the files feature's `pdf` plug-in, 503 `apps_documents_unavailable` without the office apps),
  its dates and times printed in the home's time zone.
  `docs.text({ record, field })` (D-143), 3 a run: the record's file read as the run (`gate.recordFileText`), text,
  Markdown and CSV as they are, documents, spreadsheets, presentations and PDFs by the files feature's `text` plug-in;
  `{ name, text, more }`, at most 1,000,000 characters; another kind is 415 `apps_file_not_text`.
- **Host refusals (D-140 amended 2026-12-23, `hostRefusal.js`):** any host call of a real run that doesn't go through
  (`scripts.js` realHost, every group: records, web, connected, computer, mail, calendars, address books, layers, webhooks,
  ai, docs, chat, notify) hands the script its refusal in words, a host's own (`HostRefusal`, `refused`) or the platform's
  with its status; any other failure is "the server couldn't do this just now, so try again later", its error in the
  server's log. A problem a host answers rather than throws (a calendar's, an address book's, a layer's, a mailbox's) is
  kept the same way (`hostWords`). The host's own checks of what a call asks (`scriptChecks.js`: a `where`, a query's
  settings, totals' paging, titles) are refusals in their words (`refused`), so "where: params.ids is a list of at most
  100 texts…" reaches the script as written. A record's
  document that can't be made is 503 `apps_documents_unavailable`, "That document couldn't be made." unless the office
  apps say why (`recordFiles.js`).
- **Programs on the bot's computer (D-146, `scriptComputer.js`):** `computer.run({ command, files, recordFiles, seconds,
  bring, keep })` for buttons (1 to 20 s, 3 a run) and jobs (1 to 300 s, 10 a run), on the computer of the app's bot
  (else the home's main bot), through the files feature's `programs.js` (`useComputer`, shell.md): `/work` holds the
  script's text files, records' files copied in through the gate (`recordFiles`, 3) and the app's own files (its
  definition's `computer.files`, the draft's in a preview) read-only in their place; no internet unless the definition
  says `computer.internet`. Answers `{ exitCode, output, seconds, timedOut, files, kept }`: `bring`'s text files back,
  `keep`'s files on a record's file field (`gate.attachFile`, as the run; only pretended in a preview). On a computer
  with the internet on, a member's script that read a personal table in the run is refused once its records' files are
  read (`gate.refuseSendingOut`, 403 `apps_personal_out`, D-145 amended 2026-12-23); an offline one runs. The pool's wall
  clock stands still while it runs (`scriptPool.js` `untimed`). Refused for a visitor, and 503
  `apps_computer_unavailable` where the server has no sandbox; the save check refuses `computer` on a public app and
  checks its files' names and sizes (`check.js` `checkComputer`). Script tests answer it as `computer: { run }`; the
  browser gets the files' names only (`GET …/apps/:slug`).
- **Watching jobs on personal tables (D-146):** a job's changes are matched as everyone (`matchChanges` `everyone`), so
  each person's change sets it off.
- `notify.member` and `notify.email` for jobs are sending.md's.
- `chat.tell(personId, text)` (D-147, buttons and jobs): the app's bot says `text` (1 to 2,000 characters) in that
  person's own chat with it, made if needed (the bots' `mercbot.app-connected` `tellPerson`), unread for them; at most 20
  a day to one person from one app (`app_send_counts`, `tell:<person>`), someone of the home only, never on a public
  app's visitor's run, only pretended in a draft's preview, and in the app's activity. Unlike `notify.member` it needs no
  switch from the owners.
- **An app's functions as its bot's tools (D-164, `scriptTools.js`):** a source or action script's `settings.tool`
  `{ description (10 to 300 characters), input: { name: "string" | "number" | "boolean" | "list" }, writes? }` (at most
  10 inputs; `writes` an action's only), checked by `scriptChecks.js` `checkTool`. The app's guide lists each under
  Tools (`appGuide.js`). `scripts.runTool(app, key, input, via, options)` finds the app's live script with a tool in the
  call's home (another home's app is a 404), refuses one without (409 `apps_tool_missing`) and input that isn't the
  tool's (400 `apps_tool_input`: every declared input, of its type, and no other), and runs it as `runNamed` runs a
  button's, as the call's person (private tables, D-138; personal, D-145). A tool without `writes` runs read-only
  (`reach.readOnly`): its record writes, connected apps' runs, AI, documents, programs, telling and any web call but
  GET are refused (`readOnlyRefusal`). The bots' `app_call({ app?, tool, input })` (`appTools.js`) is the app's bot's
  in its chat, for that app only, and the Builder's for any app; its answer is app data (`dataOnly`), cut at 20,000
  characters saying so; a call of a `writes` tool counts as a change for the reply's check (`APP_ACTIONS`). A change
  it makes in a connected app is asked by the bot's turn, on a card in its chat (`connected.md`).
- **How often, for scripts (D-164):** `records.query({ from, groupBy, every: { date, amount? }, where, params })`
  answers `{ groups: [{ key, count, last, perDay, usualDays, lastsDays, dueOn }], capped }` through the data gate's
  `every` (data.md), over the tables the app uses only (its screens' tables, as `apps.tablesUsed` counts them, its rules'
  and watches' tables, and the tables they link to); it has no setting that writes. Script tests answer it from their
  records (`rhythm.js` `everyOf`). `route.order(stops)` (`route.js` `orderStops`, every kind but functions) puts
  `{ key, area, areaOrder, distance }` stops in walking order: by `areaOrder`, then the farthest from the exit first,
  a stop without a distance last in its area, and stops without an `areaOrder` last in their order (at most 1,000).
- **The home's day (D-166, amended):** every script but a function has a global `today()`, "YYYY-MM-DD" in the home's
  time zone (`homeZone.js`), whatever started it: a screen, a button, a rule, a job or a bot's `app_call`, which has no
  screen to pass a day. `execute()` works it out once a run (`inHomeZone`, kept a minute per home) and hands it to the
  sandbox (`runScript`'s `today`, through the pool and the worker); a script's test gives its own day as `today`
  ("YYYY-MM-DD", checked), else the day in UTC as it runs. The script guide (`scriptWriter.js`) and the Builder's skill
  say to use it, never `new Date()`. Beside it, `homeDay(value)` is the day a date and time falls on in the home's time
  zone (`execute()` passes the zone, `homeZone.zoneOf`; `sandbox.js` `dayIn` works it out in the worker), a date as it
  is, "" for none, and `today()` with no value: a date and time is kept in UTC, so its first ten characters are UTC's
  day. A script's tests work it out in UTC. The Publishing desk takes a post's day so (`posted_on` when it goes out,
  its ideal time's day in `channel_week` and `due_now`; `tests/server/appsPublishingDesk.test.js`): `channel_week` reads
  a week's times from the home's own Monday midnight, found with `homeDay`, as a store compares a time with a day at
  midnight UTC (`appsContentCalendarData.integration.test.js`, 2026-12-11).

- **Webhooks (D-213, `appWebhooks.js`):** a button's or job's script, live only (never practice), opens an address with
  `webhooks.address(name, { table })` (the open one again, or a new generation when it was closed or names another
  table), `renew(name)` (a new generation: the old address answers no more) and `close(name)`; a script's test answers
  them from its `webhooks`. The table needs a `body`
  field (text or long text) and must be one everyone may change, never private or each person's own: a call comes from no
  one in the home. The address is `<APP_PUBLIC_URL>/api/hooks/<id>.<seal>`, the seal an HMAC of the id and generation
  under the copy's session secret, never stored. `POST /api/hooks/:token` (public, no CSRF token, body up to 257 KB) is
  answered by `receive`: 404 for an unknown, wrongly sealed, renewed or closed address, or one of an app removed (its
  `appLive` filter; brought back, the app's addresses answer again, as it was), 403 `apps_webhook_refused` ("This
  webhook isn't taking calls.", never the check's own words) for a home a copy's publish check refuses
  (`mercbot.publish-check`, D-267, AppsFeature's optional capability, asked with `kind: "webhook"` and the app's id
  before anything of the call is read or kept), 413 past 256 KB, 429 `apps_webhook_busy` ("This webhook takes at most
  60 calls a minute and 2,000 a day: send this call again later.", nothing recorded) at 60 calls in the minute or 2,000 in the day before it (counted on `app_webhook_calls` by the database's clock, as each call is kept at the database's time and pruned past 30 days by it, D-15, never a server's own, which may be off (2026-12-11); two counts a call
  however many came, in the transaction that keeps the call under the address's row lock, so calls at once on any
  server are counted one after another and the limits hold), 200 `{ received, repeat }` for a call already kept (by `x-goog-channel-id` and
  `x-goog-message-number`, else `x-request-id`, `x-github-delivery` or `x-delivery-id`, kept as given up to 190
  characters and a longer one by its SHA-256, `goog-sha256:`/`id-sha256:`, so the key fits its column; else the body's
  SHA-256), else
  202. Before that, a call whose Content-Type is neither JSON nor absent (a form, as some services send by default) is
  answered 415 with words naming its type (`bodyTypeRefusal`, `refuseBodyType`'s hook, before its body is read); a
  call that says JSON with no body, as Google's notices do, is one with none. A taken call is kept and made one record (`body`, the text sent; `headers`, content-type, user-agent and `x-*`
  but any whose name carries a cookie, an auth, a token, a key, a secret, a password, a signature or an hmac
  (`SECRET_HEADER`), as everyone in the home reads the record, when the table has it; `received`, when it has it) in one transaction, through
  the data gate as `{ type: "system", name: "Webhook <name>" }` via `{ kind: "webhook", appId, webhook }`, so the
  table's rules run, and a call they refuse (its 4xx and words) is kept nowhere and its retry is taken. A failure of
  the server's own (anything but a 4xx) is 500 with the route's own code and words (`apps_webhook_failed`, "That webhook
  call didn't go through. Try again."), never its cause's code, which the server logs. Microsoft Graph's check of an
  address (`?validationToken=`, D-246) is answered by `echoCheck` before anything else, and before the body-type hook:
  only an open address named `calendar_outlook` (an Outlook calendar's, `ECHOES_CHECK`) has the code back as it came, as
  plain text; any other address, a wrong seal or a closed one is 404, a home the publish check refuses 403
  `apps_webhook_refused`, an empty code or one past 1,024 characters 400
  `apps_webhook_check`, and a check is never recorded as a call. Nothing starts a bot or the AI: the app's watching job (D-35) takes the records. Calls are
  kept 30 days (`prune`, with old runs). A person's own copy answers only its own computer (D-81), so a service elsewhere
  reaches its webhooks only on a copy that serves many people.

## Proved by

- `tests/server/appsBodgeRefusals.test.js` (a Builder's rule copying a linked record's field is refused for a lookup)
- `tests/server/appsDates.integration.test.js`
- `tests/server/appsPublishingDesk.test.js`
- `tests/server/appsSandbox.test.js`
- `tests/server/scriptTestTotals.test.js`
- `tests/server/appsScriptTotals.integration.test.js` (records.totals past 100 groups: `all: true` and `page`, D-164
  amended 2026-12-12)
- `tests/server/scriptPoolClose.test.js`
- `tests/server/scriptTestsSideBySide.test.js`
- `tests/server/appsScriptSaveSideBySide.integration.test.js`
- `tests/server/appsScripts.integration.test.js`
- `tests/server/appsJobHomeZone.integration.test.js` (a job on the home's time zone, D-308)
- `tests/server/appsScriptDrafts.integration.test.js`
- `tests/server/appsWholeRuns.integration.test.js`
- `tests/server/appsWhoActed.integration.test.js`
- `tests/server/appsScriptValues.integration.test.js`
- `tests/server/appsDocs.test.js`
- `tests/server/appsDocs.integration.test.js`
- `tests/server/appsStudy.integration.test.js`
- `tests/server/appsStudyJobs.integration.test.js`
- `tests/server/toolbox/appsComputer.toolbox.js`
- `tests/server/appsPersonalTables.integration.test.js` (jobs' reach and its publish check; a member's script that read
  a personal table changes no shared table and sends nothing out)
- `tests/server/appsPrivateTables.integration.test.js` (a member's screen script bounded by its publisher, a draft's
  preview by its saver)
- `tests/server/appsWorkCheck.integration.test.js` (a refused home's due job does nothing, its slot passes, its run says
  why, D-338)
- `tests/server/appsHostFailures.integration.test.js`, `tests/server/appsScriptRows.integration.test.js` (host refusals
  in words)
- `tests/server/toolbox/appsLlmCourse.toolbox.js`
- `tests/server/toolbox/appsLearnToProgram.toolbox.js`
- `tests/server/appsTell.integration.test.js`
- `tests/server/appTellChats.integration.test.js`
- `tests/server/appsRemovedApps.integration.test.js`
- `tests/server/appsScriptTools.test.js`
- `tests/server/appsBotFunctions.integration.test.js`
- `tests/server/appsEvery.test.js`
- `tests/server/appsEvery.integration.test.js`
- `tests/client/appsScripts.vitest.js`
- `tests/server/ownerOnlyRoutes.test.js`
- `tests/server/appsWebhooks.integration.test.js` (webhooks, D-213)
- `tests/server/appsWebhookKeys.integration.test.js` (a sender's long id kept by its hash, D-213 amended)
- `tests/server/appsWebhookPlans.integration.test.js` (a call's reads and the 30 days' prune use their indexes beside
  thousands of calls)
- `tests/server/appsMemberRoutes.test.js` and `tests/server/smoke.integration.test.js` (the webhook route)
- `tests/server/appsPublishCheck.integration.test.js` (a home a copy's publish check refuses: no call or notice taken, D-267)
- `tests/server/appsBackgroundWork.integration.test.js` (the background loop's two parts)
