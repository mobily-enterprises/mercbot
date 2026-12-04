# Patches to installed packages

Fixes for bugs in installed packages, applied by `patch-package` from the
`postinstall` script, so they're reapplied after every `npm ci` (workspace
setup and deployment).

- `vite+8.3.5.patch`: development's bundled mode shows a "Bundling in progress" page while it
  rebuilds, which reloads only through Vite's live-update connection; through a proxy that
  connection may never arrive and the page waits forever. The patch makes that page also refresh
  itself every 3 seconds. Development only; production builds don't use it.
- `@jskit-ai+agent-runtime+0.1.65.patch`: a goal that stops at a limit says "…without finishing:
  <objective>. Ask to carry on", adding a full stop after the objective even when it already ends in
  one ("A big job.."). The patch adds it only when the objective doesn't end in `.`, `!` or `?`.
  It also resumes the paused goals of several conversations in one statement: `resume` and the goals repository's
  `resumePaused` take one conversation's id or a list (the goals' `conversationIn` filter), so a person's message to a
  chat of ten bots, or their pick on a card, is one UPDATE for all of them, not one per bot
  (tests/server/goalsResume.integration.test.js).
  And a turn's state note reads its to-do list and its job notes together (`planningNotes`), not one after the other,
  and the to-do and notes tools' inputs are made once as the module loads, not for every turn
  (tests/server/independentWaits.test.js, tests/server/toolSchemasOnce.test.js).
  And the goals' and summaries' loops no longer ask every 5 and 15 seconds on every server (D-222): each wakes on the
  notice its work's writer sends and otherwise sleeps until its first queued round or summary falls due or a lease
  ends, at most a minute (the new `wakeLoop.js`, and `nextDue` in the goals and summaries repositories), so an idle
  server sends them two statements a minute each (tests/server/idleServer.integration.test.js).
  And the reply resumer (`startResumer`) no longer scans for stalled replies every 30 seconds: it reads when the first
  run goes stale (the runs' new `nextStale`: its last heartbeat plus staleSeconds), takes stalled runs over once one
  has, and otherwise sleeps until then, at most a minute (wakeLoop.js), so an idle server sends it one read a minute;
  `everyMs` is no longer taken. Its own test's stand-in runs answer `nextStale` too (test/leavesNoTimer.test.js).
- `@jskit-ai+agent+0.1.8.patch`: `toolSchema` converted a tool's zod schema to the model's form on every model call,
  about 100 tools each time (30 to 40 ms of a turn, holding the server's event loop). It now keeps each schema's form
  per schema object (a WeakMap), so a schema made once (Mercbot's tools make theirs once, `packages/bots/src/server/toolInputs.js`)
  is converted once (tests/server/toolSchemasOnce.test.js).
- `@jskit-ai+jskit-catalog+0.2.153.patch`: `jskit test` given files or globs that match no file left them out, and
  given only such ones ran every default test file in their place, so a mistyped or moved file in
  `npm test -- <file>` ran the whole suite and passed. The patch makes a run fail before anything runs,
  naming each file or glob that matches nothing (`planTestRuns`, so `--list` says the same).

- `@marcbachmann+cel-js+8.0.0.patch`: CEL's `string.matches()` always compiles its pattern with
  JavaScript's RegExp, which backtracks (`\d*\d*\d*\d*x` took 34 s on 800 characters). The patch adds
  `useRegExpEngine(compile)`, so Mercbot's server runs it on RE2's linear-time engine (re2js, `packages/apps/src/server/patterns.js`);
  browsers keep RegExp. It also adds `useOrderGuard(guard)`, asked before `<`, `<=`, `>` and `>=` compare, so
  Mercbot's formulas leave an empty field out of an order comparison, as SQL does (`packages/apps/src/shared/formulas.js`).

- `@jskit-ai+resource-runtime+0.2.68.patch`: a handle's `changeHorizon()` was
  `pg_snapshot_xmin(pg_current_snapshot())`, which waits on every open transaction of every database on the server
  (transaction ids are the server's): another database's long transaction, such as a `DROP DATABASE`, held every
  home's watches back for as long as it ran. The patch leaves out the snapshot's running transactions that belong to
  another database (a backend connected to it, by its transaction-id lock in `pg_locks`, or a transaction prepared
  there), which can't write this one's rows; the argument that every change is still seen exactly once is in the
  patched `changeHorizon.js` (D-210). The tests' `earlierTransactionsEnded` reads the same horizon.

- `@jskit-ai+database-runtime+0.1.301.patch`: `jskit test --databases` gave every test file a database, so a unit file
  (`<name>.test.js`, 195 of Mercbot's 468 node files) held a copy while it ran and left it to be restored after,
  though it never opened it: about 40% of a run's restores, each a 19 MB copy the shared database server's disk writes in 1.2 to
  9 s (Vibe64 ticket PR-Y73Q5NH6). The patch gives a database only to a database
  test (`<name>.integration.test.js`, as `jskit test` names one); any other file's process may open none (its
  `JSKIT_TEST_DATABASE_GUARD` names none), so one that tries fails, naming the name it should have
  (`tests/server/testDatabaseNone.test.js`). 24 unit and 24 database files at 16 at once: 52 restores and 24-25 s of
  files before, 28 restores and 11 s after.
  It also sizes each server's pool of connections from the environment (D-15): `resolveKnexPool` gave Knex only its
  `afterCreate`, so every server kept Knex's default pool (2 idle, up to 10) and about nine servers filled PostgreSQL's
  default `max_connections` of 100. The pool now takes `DB_POOL_MIN` (default 2, or `DB_POOL_MAX` when less: two kept
  open while idle, so a request's reads started together after a quiet spell go together, D-15) and `DB_POOL_MAX`
  (default 10), for the server's database and its migrations alike; a value that isn't a whole number, or a minimum past the maximum, stops the
  start, naming it (`tests/server/databasePool.test.js`).
  And the migration history proof (`jskit migration-history`) compares a partitioned table whole, never its partitions by
  name: Mercbot's usage tables are partitioned by day and month, and the baseline makes their partitions around the day
  it runs, so a replay on another day than the snapshot's found "only in the snapshot" and "only in the replay"
  partitions of the same tables, failing every day after a snapshot was built. The partitioned table's definition and
  rows hold every partition's (`tests/server/migrationHistoryPartitions.integration.test.js`).

- `@jskit-ai+auth-web+0.2.83.patch`, `@jskit-ai+users-web+0.2.114.patch` and `@jskit-ai+workspaces-web+0.2.114.patch`:
  the avatar picture in the shell's account button, Settings' account line and the homes list had no `alt`, so a
  screen reader read an unnamed image beside a name it already read. Each is decorative there and now has `alt=""`
  (`tests/client/jskitAvatarAlts.vitest.js`, which reads the installed components).

- `@jskit-ai+kernel+0.2.43.patch`: every start finds the installed JSKIT packages by walking the dependency graph from
  the app's package.json (`walkInstalledPackages`), and read each package's place and manifest only when its turn came:
  Mercbot's 578 manifests, one after another, took 530-580 ms of every start. The patch starts reading a package as soon
  as it is queued (its place depends only on its id and the package that queued it), so every queued manifest is read
  at once, and still takes them in the queue's order: the same packages from the same places, in 340-360 ms
  (`tests/server/installedPackagesWalk.test.js`).

`patch-package` builds new patches with git, which this workspace's managed git
doesn't allow, so write the diff by hand against the published package
(`npm pack <pkg>@<version>`), then check it with `npx patch-package --reverse`
and `npx patch-package`.
