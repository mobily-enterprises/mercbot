<!-- jskit:begin app guidance (written by npx jskit agents; edit outside this block) -->
## JSKIT

This app is built on JSKIT. Its guide,
`https://mobily-enterprises.github.io/jskit-ai/guide/`, and its pattern
library, `https://mobily-enterprises.github.io/jskit-ai/patterns/`, describe
the current JSKIT release. `@jskit-ai/agent-docs` is not an app dependency, so
the guide has no copy under `node_modules`. `npm run jskit:update` moves the app
to the current release, so the two agree, unless this project's own rules say
who moves its JSKIT versions: then follow them. Told to update, upgrade or bump
JSKIT, or anything like it, run `npm run jskit:update`, or follow those rules,
and move no JSKIT version by hand: never edit an `@jskit-ai/*` version in a
`package.json` or run `npm install @jskit-ai/<package>@<version>`; add one with
`npx jskit add <package>`. A pattern whose owner runtime package is installed is
also in that package's `patterns/` folder, at the app's version. Never install a
runtime package only to read its documentation.

Read the guide's page before the work it covers:

- code that reads or writes a database table:
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/data-access`
- server code (a feature, provider, action, service, repository, route, error
  or test):
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features`
- client code (a composable, component, client factory or client provider):
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/client-features`
- code that sends email, SMS, push notifications or payments, calls another
  system, or depends on where the app runs (`APP_ENV`):
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/environments`
- a screen:
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`
- tests:
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#test-files-run-in-parallel`,
  browser tests:
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/ui-operations#browser-verification`,
  and a slow or failing suite, run whole first:
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/test-pass`
- a new capability: the pattern library; read the narrow pattern completely
  before implementing.

`npm run verify` runs the checks listed in
`https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#running-the-checks`.
`npm test -- <file>` runs exactly that file, and `npm test` every Node test
file, unless this project's own rules say how its tests run and when the whole
suite does: then follow them. Each finding links the guide section that
explains it: fix it in the code, and excuse one only with the guide's
`readable-check: allow` comment and reason prefix.

To fix a slow or failing suite, first run it whole, keeping each file's and
test's time, and read that run, as the test pass guide above says, unless this
project's own rules say when the whole suite runs: then follow them. A check
that passed on the exact tree is never run again.

Watch a long run's log (a test run, build, migration or CI job) as it runs. A
process quiet far longer than its work needs has stalled: stop it by the
process id you started, never by name, find out why and report what its log
showed; never wait on it.

Where the host provides a managed browser runner, such as Vibe64's, every
Playwright suite runs through it from the first run, on a declared test target:
give the runner the package script (on Vibe64,
`vibe64-helper playwright --target test-app npm-run test:e2e`), and never start
`npx playwright test`, `playwright test` or `npm run test:e2e` yourself. Specs
that write run only on a test target with its own database, never on the
person's development target or database. The browser tests guide above shows
the test target's declaration.
<!-- jskit:end app guidance -->

# Mercbot Agent Instructions

JSKIT's guide (`https://mobily-enterprises.github.io/jskit-ai/guide/`) and its public APIs are the framework's source
of truth; what follows is Mercbot's own. Pages start with useful content and actions, never a page header, welcome
heading or standalone title unless the person asks for one.

## What Mercbot is

Mercbot is a person's own copy of a set of AI helpers ("bots") that do real work for them. A home's bots are its
members, as its people are, and people talk to them in chats, Public or Private, where each chat has one computer, run
by the bot that leads it (D-197), and each bot its own command line (D-112); the person reaches the copy with its key (D-81). `genesis/blueprint.md` and
the Program describe what it does; `help/` is what people read.

## Decisions

Design decisions are numbered and dated in [docs/decisions.md](docs/decisions.md), and code cites them as `D-N`.
Record a new decision there, with its date and reasons, when a change settles a question the code alone doesn't
answer. Numbers never change; a later decision that changes an earlier one says so in both.

## Practical rules

- **Database:** PostgreSQL through JSKIT.
- **JSKIT bugs:** report each one to the jskit-ai project's session at once
  (`vibe64-helper session message-project jskit-ai`), with what breaks, why
  and the fix, and tell the person in plain words. Never patch an installed
  package in `node_modules`: a dependency's bug is fixed in its own release, or
  in a published fork while the fix waits upstream (D-329,
  `tests/server/noPatchedPackages.test.js`). Don't connect the jskit-ai
  repository.
- **Env:** the development database and the six AI settings (`AI_PREMIUM_PROVIDER`
  and `AI_PREMIUM_API_KEY`, and the same for `ECONOMY` and `IMAGES`, D-72) come
  from Development Env. A missing key never stops Mercbot starting: its feature
  is off and says so (`packages/account/src/server/keys.js`). Never print or
  commit their values.
- **Several servers (D-15):** Mercbot is a standard Node application with a
  PostgreSQL database, and it must run as several servers behind a proxy. The
  servers may have extra system software (Xvfb, openbox, x11vnc, Chrome), but
  the server process itself must never assume it is the only one. Shared state
  lives in PostgreSQL, not in process memory or on local disk. Work that must
  happen once, such as a routine run, is claimed through the database. News
  for open pages travels between servers through PostgreSQL notifications.
  Machines are disposable (D-19): nothing a person needs may live only on one
  machine's disk or in its memory, and a server must drain on SIGTERM. Anything
  still single-server must be listed in D-15 or D-19 and fixed.
- **Tests:** JSKIT's test rules apply ([Test files run in parallel](https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#test-files-run-in-parallel),
  [Test databases are prepared once](https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#test-databases-are-prepared-once), the
  [test pass](https://mobily-enterprises.github.io/jskit-ai/guide/framework/test-pass)); README's "Check changes" says how Mercbot's suites apply them. While
  working, run only the files a change touches, each through its own section's command as README's "Check changes"
  lists them (`npm test -- <files>`, `npm run test:client -- <files>`, `npm run test:e2e -- <specs>`); on Vibe64
  through `vibe64-helper check -- <that command>`, and a browser spec through the managed browser runner,
  `vibe64-helper playwright --target test-app npm-run test:e2e -- <specs>`. The whole suite (`npm run verify`, the
  Stack's Verification) runs once, at the end, with the person's OK.
  Each node test file gets its own copy of `TEST_DB_NAME`, restored from JSKIT's snapshot of the migrations and the
  test users (`jskit test --databases`, `knexfile.js`), and each browser worker its own copy of `BROWSER_TEST_DB_NAME`,
  the first restored from its own snapshot of the same migrations and users and given the fixtures, then copied to the others
  (`tests/support/browserTestServers.mjs`),
  so no test migrates. Tests never reach a real outside service: AI, mail, sign-in
  providers, Google Drive and Sedna are the stand-ins in `tests/support/` and `tools/standInModel.mjs`, and a server
  or feature a test starts gets `testServerEnv()` (`tests/support/testEnv.mjs`) with the settings the test sets, never
  the test process's whole environment, where `.env` or a session's Development Env may hold real keys. The node
  suites' processes hold none either: their setup takes from `.env` only the test database's connection, `APP_ENV`,
  `NODE_ENV` and the session secret, and empties
  every outside service's setting and credential (`withoutOutsideSettings`), so a test needing one sets a stand-in. A stand-in
  only answers; the rule under test is Mercbot's, so assert what Mercbot did. The stand-ins and the seeded data are
  deterministic: check the exact value, text or count, never a bound or one word of it. A test's title is the one
  behaviour it proves; a decision with several rules gets a test for each. A wait the product owns (a poll, a
  heartbeat, a reconnect pause, a lease, today's date) passes at its real length on a clock the test moves: a `now` the
  code takes (`createFilesVolume({ now })`), `context.mock.timers`, or `tests/support/moduleClock.mjs` for the timers
  one module sets itself (as notices' tests do). It is never waited out in real time, and never an option the product
  takes only so a test can shorten it, with one exception: a wait kept by an outside program's own clock, which no test
  can move, may be shortened by an option. The only such option is `keySeconds` of `createRemoteMounts`
  (`packages/files/src/server/remoteMounts.js`: how long a key handed to rclone lasts), used by
  `tests/server/toolbox/driveMount.toolbox.js`.
- **Architecture:** the design is in [docs/architecture.md](docs/architecture.md)
  (D-6). Don't assume a design beyond it; ask when a change needs one.
- **Migrations:** `migrations/` starts from one baseline that creates the whole
  schema. Add each later change as a new forward migration; never edit one that
  has run. A migration after the baseline only adds, unless it says why it may
  take away (`exports.contracts`), as version 0's `20261122120000_chats_core.cjs`
  does (D-112: nothing in any database was kept). A database made before the baseline can't be migrated: recreate it
  (`npm run db:prepare` on an empty database).
