# Test speed plan

How Mercbot's suites run is README's "Check changes"; the rules they follow are JSKIT's:
[Test files run in parallel](https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#test-files-run-in-parallel),
[Test databases are prepared once](https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#test-databases-are-prepared-once),
the [test pass](https://mobily-enterprises.github.io/jskit-ai/guide/framework/test-pass) and the
[speed pass](https://mobily-enterprises.github.io/jskit-ai/guide/framework/speed-pass). This page keeps what those leave
to Mercbot: how its whole run is made, how a speed change is measured, and how its suites moved onto JSKIT's harness.

## The whole run

`npm run verify` is JSKIT's `jskit verify`, running the parts `jskitVerify.parts` in `package.json` lists, in that
order, each through its own command: `jskit:check`, `lint`, `test` (every node file, unit and database), `test:toolbox`,
`test:migrations`, `test:client` and `test:e2e`, after JSKIT's own check. Every part runs though an earlier one failed,
and the run ends naming each part that failed.

- **How many at once.** No machine's number is fixed here. `jskit test` sizes it from the machine's test budget and
  says at its start how many files it runs at a time and where that came from (the host's `V64_TEST_CONCURRENCY`, else
  half the CPUs); the browser suite runs `browserTestWorkers()` workers, half that budget and at least one, each with its
  own Test Preview, port and database (`playwright.config.mjs`).
- **The toolbox part.** The tests that run the bots' sandboxes for real are `tests/server/toolbox/<name>.toolbox.js`,
  which `npm test` leaves out: `npm run test:toolbox` runs them as a part of their own (`tests/support/toolboxRun.mjs`),
  since their sandboxes' processes share the machine's limit with `npm test`'s files. The run says before and after its
  files whether this machine has the toolbox and what it lacks (`toolboxSentence()`), and each test that needs a part
  the machine lacks skips, naming it (`toolboxSkip()`, `tests/support/toolbox.mjs`).
- **Time bounds.** JSKIT's own, which stop a hang, never slowness: 10 s a test or hook (a test with its subtests), 10
  minutes a file, 45 a run, 10 s after a file's last test and after hooks; a file still running at twice its bound, or
  at ten times its recorded time (at least two minutes), is stopped and fails by name. The test pass guide keeps them
  ("The bounds stay"): a bound in `test-time-bounds.json` is raised only with a measurement of the work's need, and
  Mercbot has none for its node suites; a node test or hook that truly needs more than 10 s has its own `{ timeout }`,
  with its measured time and reason in a `// Time limit:` comment beside it. The browser suite's are
  `browserTestConfig()`'s, as `playwright.config.mjs` says: 30 s a test, and a test whose measured work needs longer
  has its exception, with its measurement and reason, under `browser.tests` in `test-time-bounds.json`. The client
  tests have Vitest's 5 s a test and 10 minutes a run (`vite.config.mjs`).

## Measuring a speed change

A speed change is measured before and after against one whole run of the part it changes, on the host's test machine,
never one file's run and never a time taken while other work loads the machine (the test pass guide's
[Map and measure the suite](https://mobily-enterprises.github.io/jskit-ai/guide/framework/test-pass#map-and-measure-the-suite)).
`jskit test` lists each run's ten slowest files and tests and keeps each file's time in
`node_modules/.cache/jskit-test/file-times.json`; the browser suite lists its ten slowest files and JSKIT's ten slowest
tests. The numbers go with the change that they measure. The tables this page held (27 Nov and 2 Dec) measured harnesses
that have since been replaced, so they are gone.

A wait the product owns passes at its real length on a clock the test moves, never through an option that only
shortens it for a test (AGENTS.md, "Tests"). Three changes of 27 Nov did that and stay: `filesBucket.test.js`'s servers
share a clock the test moves (`createFilesVolume({ now })`); `notices` and `viewsRealUse` move notices' own timers
(`tests/support/moduleClock.mjs`), so notices take no timing options; and a test's own servers and features start from
`testServerEnv()` (`tests/support/testEnv.mjs`), never the test process's whole environment.

## Onto JSKIT's own test harness (done, 2 Dec)

Mercbot's node suites and browser suite ran on harnesses of their own (`tests/support/testRun.mjs`, `testFile.mjs`,
`testDatabase.mjs`'s templates, `tests/e2e/globalSetup.mjs`), written before JSKIT had them. JSKIT now ships each:

1. Database tests: `jskit test --databases` gives each file its own copy of `TEST_DB_NAME`, restored from a snapshot
   rebuilt when the migrations' digest changes, in place of the template and copies Mercbot made itself. The snapshot
   holds the three test users too (`knexfile.js`'s `testDatabaseSchema`, `tests/support/testUsers.mjs`), and a test
   needing a second database claims one (`connectToAnotherDatabase`, JSKIT's `claimTestDatabaseCopy`).
2. One command: `npm test` is `jskit test --databases` given no files, so it runs every node file, unit and database,
   and `npm test -- <file>` runs one, as JSKIT's run rules expect; `test:database` and `test:files` went. The run's
   setup is `tests/support/nodeRun.mjs`. The toolbox tests went to their own part (above).
3. Time bounds: JSKIT's (above) in place of `testFile.mjs`'s and `testRun.mjs`'s own, which went.
4. Browser tests: `browserTestConfig()` gives each worker its own Test Preview (`tests/support/start-test-app.mjs`),
   port and database, in place of `globalSetup.mjs` starting them; the Stack's `test-app` target is
   `jskit browser-test-server {host} {port} {workers}`, so Vibe64's managed run uses a server a worker too. The prepare
   module (`tests/support/browserTestServers.mjs`) gives each its copy of `BROWSER_TEST_DB_NAME` from JSKIT's snapshot,
   with the fixtures made once and copied (JSKIT's restore), its data folder with the Test Preview's key, its stand-ins
   and its emptied credentials; the signIn module opens it with its key. `npm run check:templates` takes its own
   database from JSKIT too (`<TEST_DB_NAME>_tc`), and the agent evaluations theirs (`<TEST_DB_NAME>_eval`,
   `scripts/agentEvalDatabase.mjs`).
5. The build: JSKIT's, reused while its sources are unchanged, where every browser run built again.
