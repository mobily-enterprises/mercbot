# Mercbot

Mercbot is your own copy of personal AI agents ("bots") that do real work for you. It is a Fastify and Vue application
built with JSKIT, on PostgreSQL; each chat has a small desktop computer, run by the bot that leads it, and each bot a Linux command line, both in gVisor.
`genesis/blueprint.md` explains what it does, and `help/` is the help centre people read.

## Run locally

Install Node.js 26 and Git. Create a PostgreSQL database and an application user with permission to migrate its tables.

```sh
npm ci
cp .env.example .env
```

Edit `.env` with your own database connection. Generate a fresh session secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and set `AUTH_LOCAL_SESSION_SECRET`. Keep `.env` private. Then run:

```sh
npm run db:prepare
npm run develop
```

The schema starts from one baseline migration (`migrations/20261113120000_baseline.cjs`); later changes are forward
migrations after it. A database migrated before that baseline can't be migrated any further (Knex finds its earlier
migrations missing): recreate it empty, then run `npm run db:prepare` again. This covers development databases, the
test databases (JSKIT's snapshots, `<TEST_DB_NAME>_snapshot` for the node tests and `<BROWSER_TEST_DB_NAME>_snapshot`
for the browser tests, which a test run rebuilds by itself) and a Preview's or Test Preview's database.

Open Mercbot with its key, as a person's own copy opens (D-81): http://localhost:3001/open?key= followed by the key in `.data/mercbot.key`, which the first start makes. Without it, Mercbot's server answers only that Mercbot opens with `mercbot open`. `npm run build` followed by `npm start` serves a production build. `npm start` (like the `Procfile`'s web process and `npm run server`) goes through `scripts/serve.sh`, so it starts only on a host that passes the checks below. `PORT` chooses the port.

`APP_ENV` says where a copy runs (D-87), and Mercbot doesn't start without it: `development` (as `.env.example` sets it, and as `npm run develop` and `npm run dev` set it themselves), `test` (which the test suites and the Test Preview set), `staging` or `production`. Staging and production also need `NODE_ENV=production`, which only picks optimised builds. Only `production` sends for real what bots send from connected accounts and what scripts send to outside web services; anywhere else each is logged instead (D-69), and every page shows a small tab naming the environment. `SIDE_EFFECTS` is gone: JSKIT refuses to start while it is set.

## Hosting requirements

Bots' computers and commands run in gVisor (`runsc --rootless`), and Mercbot itself runs in a user
and mount namespace of its own (`scripts/namespace.sh`, D-68). Nothing mounts and no host is asked for FUSE: bots'
files are in an S3 bucket Mercbot reaches itself, or a folder, and people's storage goes through rclone's remote
control (D-91). What depends on the host lives in one hosting script, named by
`HOSTING_SCRIPT` relative to Mercbot's folder (default `scripts/hosting/vibe64.sh`): it
checks that the host lets Mercbot make its own namespaces, finds `Xvfb`,
`x11vnc` and `openbox`, and obtains the Ubuntu packages Mercbot needs: the toolbox's, and the desktops' own
programs (`tint2`, `hsetroot`, `xterm`) where the system lacks them. Everything the same on every
host (gVisor, the toolbox's base image and its install inside gVisor, the apps, Chrome,
rclone, Piper) stays in the shared install. A host that lacks any of these stops
`npm run tools:install`, `npm run develop` and `scripts/serve.sh` with one sentence saying so and
the error underneath; Mercbot never switches its computers off quietly. Check a host with
`bash scripts/namespace.sh --check`.

- **Vibe64** (`scripts/hosting/vibe64.sh`), for developing Mercbot in a Vibe64 session: Vibe64's machines have
  `Xvfb`, `x11vnc`, `openbox` and `apt-get`; the script uses only that and never works around Vibe64's rules. The
  first install on a host installs the tools and builds the toolbox (15–25 minutes); they are kept in the app's own
  home (`$HOME/.cache/mercbot-tools`), or a Workspace setup step's cache (`$VIBE64_SETUP_CACHE_DIR/tools/mercbot-tools`),
  so a later install reinstalls only a tool whose version changed (D-70).
- **A person's own computer** (`scripts/hosting/local.sh`, Ubuntu 24.04 or Debian 12 on x86_64; not yet
  proven on a fresh computer, docs/standalone-plan.md): the same checks, and each refusal names the
  command that fixes it (`sudo apt-get install xvfb x11vnc openbox`, or the
  installer's root step). Ubuntu lets only programs AppArmor trusts make namespaces, so there Mercbot uses
  the root step's own copies of `unshare` and `runsc` in `/usr/local/lib/mercbot` (`MERCBOT_TRUSTED_DIR`),
  only if root owns them, and refuses to start once the tools' gVisor is newer than that copy. Such a copy
  listens on this computer only (D-81, `HOST=127.0.0.1`) and, like every copy, has one person and no sign-in: it
  opens with its key by `mercbot open`. `scripts/mercbot` runs it (`start`, `stop`, `status`, `open`, `new-key`, `backup`,
  `restore`, `upgrade`) from `~/.local/share/mercbot`. `install.sh` installs a numbered release there in one command
  (D-289; `help/own-copy.md` "Installing"), its root step included.
- **A host whose programs come from a read-only Nix store** (`scripts/hosting/store.sh`): nothing is installed
  there; Mercbot's release brings its downloads, which `npm run tools:install` with this hosting script installs where
  the release is built, without the toolbox or the desktops' programs (D-92). `MERCBOT_TOOLBOX_STORE` names the store (such as `/nix`) and `MERCBOT_TOOLBOX_DIR` a writable folder where
  programs may run, and each
  start makes the bots' toolbox there from the store's programs on `PATH` (gVisor's `runsc`, Chromium, Python, bash,
  fonts) as links, which every gVisor sandbox can follow because it sees the store read-only at the same path. The
  host must also give Mercbot its own namespaces, have `Xvfb`, `x11vnc` and `openbox` on `PATH`, and
  let programs run in its temporary folder, its data folder (the computers' launchers) and the toolbox's folder (gVisor
  mounts it again). The office apps, voice memos and coding tools are still `npm run tools:install`'s downloads, made
  for an ordinary Linux system: with `nix-ld` and glibc on `PATH`, and their libraries' folders in
  `MERCBOT_TOOLBOX_LIBRARIES` (and Mesa's in `MERCBOT_TOOLBOX_MESA` for the office apps' windows), they start there
  too. Bots' commands check https sites against the root certificates `MERCBOT_TOOLBOX_CERTIFICATES` names in the
  store (nixpkgs' `cacert`). docs/deployment.md lists the packages.
- **Other hosts** are not supported yet. Another host needs its own `scripts/hosting/<name>.sh` with
  the same functions (`host_check`, `host_display_programs`, `host_toolbox_packages`,
  `host_desktop_tools`, `host_unpack_deb`, `host_store_toolbox`; those for Ubuntu are shared in
  `scripts/hosting/lib/ubuntu.sh`), named by `HOSTING_SCRIPT`, and must provide: Linux that lets the
  app create its own user, mount, PID, IPC, UTS and network namespaces; `x11vnc`, `openbox` and
  `Xvfb`; and a way to obtain and unpack Ubuntu packages (on a host without Debian's apt, for
  example by downloading them inside the sandbox).

## Use through Genesis or Vibe64

See [starting Mercbot](docs/colleague-usage/starting-app.md): what it needs, opening it, publishing and what to do
when a start stops.

The Preview opens Mercbot as a person's own copy does, with its key (`tools/preview-identity` and the Stack's
`#### Preview identity` block): signing in as `you@mercbot.localhost` opens `/open` with the key from the copy's data
folder, so it needs no development sign-in settings and reaches nothing a browser without the key could.

The Stack's memory estimates are initial development planning hints for the
Node application and workspace setup, not measured requirements or memory limits.
They exclude the separately provided database server.

## Check changes

```sh
npm exec --no -- playwright install chromium   # once
npm run verify
```

`npm run verify` is the whole suite, each section once: `jskit check`, lint (the browser specs too, read as the
JavaScript Node runs them: `eslint.config.mjs`), the node tests (`npm test`: JSKIT's `jskit test --databases`, which
takes every file named as a test, `<name>.test.js`, a database test `<name>.integration.test.js` as JSKIT names one, in
`tests/server` and `tests/server/characterization`), the toolbox tests (`npm run test:toolbox`: those in
`tests/server/toolbox`, below), the migration history (`npm run
test:migrations`, JSKIT's `jskit migration-history`: the whole history replayed from empty builds the schema the tests
run on, which they never replay themselves), the client tests (`npm run test:client`) and
the browser tests (`npm run test:e2e`), which build the production app they serve. The Stack's Verification lists the same sections. It is JSKIT's `jskit verify` (its guide's [Running the checks](https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#running-the-checks)),
which runs JSKIT's own check first, then them in that order (`jskitVerify.parts` in `package.json`), every one though
an earlier one failed, and at its end names each that failed, with its exit status; a whole run that passes records a
pass for the exact tree, so a whole run on an unchanged tree runs nothing again
([A check runs once per tree](https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#a-check-runs-once-per-tree);
the daily CI run, `.github/workflows/verify.yml`, keeps its pass the same way). While working, run only the files a
change touches, each through its own section's command, and the whole suite once at the end, with the person's OK:

```sh
npm test -- tests/server/keys.test.js tests/server/characterization/search.integration.test.js   # exactly these node files
npm exec --no -- jskit test --databases --test-global-setup=./tests/support/toolboxRun.mjs tests/server/toolbox/<name>.toolbox.js
npm run test:client -- tests/client/<file>.vitest.js
npm run test:e2e -- tests/e2e/<file>.spec.ts
```

The toolbox files' own command is the one `npm run test:toolbox` runs without the folder it names (the Stack's
`## Test files`). On Vibe64 every one of these goes through the host's check runner instead, `vibe64-helper check --`
followed by the section's command as the Stack's Verification declares it, `--` and the files (`vibe64-helper check --
npm run test:client -- tests/client/<file>.vitest.js`); the browser specs run on the Stack's `test-app` target, through
the managed browser runner given the package script (`vibe64-helper playwright --target test-app npm-run test:e2e --
tests/e2e/<file>.spec.ts`), never `npx playwright test` or `npm run test:e2e` started in the session (JSKIT's
[Browser verification](https://mobily-enterprises.github.io/jskit-ai/guide/framework/ui-operations#browser-verification)).

A file or glob given to `npm test` (or any `jskit test` script) that matches no file fails the run, naming it, before
anything runs, rather than running the whole suite in its place (JSKIT's `jskit test`).

The suites follow JSKIT's test rules: [Test files run in parallel](https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#test-files-run-in-parallel),
[Test databases are prepared once](https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#test-databases-are-prepared-once) and the
[speed pass](https://mobily-enterprises.github.io/jskit-ai/guide/framework/speed-pass). What Mercbot adds is below.

Every database test file (`<name>.integration.test.js`) gets a database of its own (JSKIT's database layer guide, [Integration test
databases](https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/database-layer#integration-test-databases)); any other
node test file gets none and may open none, so it leaves no copy to restore (JSKIT's `jskit test`):
`TEST_DB_NAME` or one of its numbered copies (`<TEST_DB_NAME>_1`, `_2`, …), one for each file running at once, as
`DB_NAME` and `TEST_DB_NAME`, restored from JSKIT's stored snapshot (`<TEST_DB_NAME>_snapshot`) before a file takes it,
so files never see each other's rows. The snapshot holds the migrations' schema and the three test users every database
test expects (`knexfile.js`'s `testDatabaseSchema`, `tests/support/testUsers.mjs`), and is rebuilt only when a
migration, the seed or `package-lock.json` changes. A test needing a second database claims one
(`connectToAnotherDatabase`, JSKIT's `claimTestDatabaseCopy`), dropped when the test ends. The run's setup
(`tests/support/nodeRun.mjs`, `--test-global-setup`) does once what every file only reads: it takes from `.env` only
the test database's connection and the copy's basics (`withoutOutsideSettings`, below), and finds the packages'
migration directories for `connectTestDatabase`. The database user needs `CREATEDB`, which Vibe64's development
databases have. Set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `TEST_DB_NAME` and `BROWSER_TEST_DB_NAME` (each
apart from `DB_NAME` and from each other), in the environment or `.env` (`.env.example` shows them). A
file opens only its own copies: JSKIT's test database guard refuses any other name before anything connects, and a
test that connects refuses unless `DB_NAME` is `TEST_DB_NAME` (`tests/support/testDatabase.mjs`), so a file never
migrates or writes the development database.

The browser tests run on JSKIT's browser test harness (`browserTestConfig()` in `playwright.config.mjs`, its guide's
[Browser verification](https://mobily-enterprises.github.io/jskit-ai/guide/framework/ui-operations#browser-verification)):
it builds the production frontend, reused while its sources are unchanged, and starts a Test Preview per worker
(`tests/support/start-test-app.mjs`), on its own port, logging to `test-results/browser-test-servers/worker-<n>.log`;
one that stops during the run ends it, naming its log. `npm run test:e2e` starts them itself, as many as half the
machine's test budget and its memory allow; Vibe64's managed run (`vibe64-helper playwright --target test-app`) has the
Stack's `test-app` target start them (`jskit browser-test-server {host} {port} {workers}`) and runs a worker on each,
signed in with its Preview identity. Before they start, the suite's prepare module (`tests/support/browserTestServers.mjs`)
gives each its own copy of the browser test database (`BROWSER_TEST_DB_NAME`, which the Stack's database resource binds,
apart from the node tests' `TEST_DB_NAME`, and its numbered copies, restored from JSKIT's snapshot), with the fixtures
made once a run (`tests/support/fixtures.mjs`, `test-results/browser-test-servers/fixtures.log`) and copied to the
others; its own data folder in a temporary folder outside the source tree, holding the Test Preview's key
(`.data-test/mercbot.key`), so each opens as its one person with it, as `mercbot open` opens a copy (the `signIn`
module, `tests/support/browserTestSignIn.mjs`, and `tools/preview-identity .data-test` on a managed run); and its own
stand-ins. A worker's specs get its Test Preview's environment, so the specs that seed or check their own rows open its
database (`connectTestDb`, `tests/e2e/harness.ts`). A copy built on Mercbot adds its own settings and stand-ins in
`tests/support/testPreviewExtensions.mjs`. A spec owns what it makes there: what it adds to the fixtures' home (an
installed app, a room, a bot) it takes away when it ends (`tests/support/homeAdditions.mjs`), and one that would change
the fixtures' own data makes its own beside them (`tests/support/ownViews.mjs`), so the next spec on the same Test
Preview finds the home as the fixtures made it. A Test Preview clears every
credential-shaped variable the run or .env holds (`*_API_KEY`, `*_CLIENT_ID`, `*_CLIENT_SECRET`, `*_TOKEN` and the
like; `testPreviewEnv`, `tests/support/testEnv.mjs`) and the hub address, so no real model, mail or sign-in key reaches
it; only a payment provider's test-mode key (`sk_test_…`, `rk_test_…`) stays, since it can't move money (D-116). Every
kind of AI is Mercbot's stand-in model (`tools/standInModel.mjs`, D-83), served on a local port, so nothing a Test
Preview asks of its AI reaches a provider: each kind names its provider, with no key. A Preview (`npm run develop`)
does the same but keeps its AI keys (D-118): a kind of AI with its key in .env uses its provider, so its bots work for
real; a kind without one is the stand-in. A test-mode payment key lets payments be tried there. A Test Preview, as
every process it starts, the fixtures and the client tests, reaches only this machine and the test database: JSKIT's
test network guard, which `jskit test` and its browser test servers give their processes, refuses any other host,
naming it (`tests/client/networkGuard.js` for the client tests).

Every suite has coarse time bounds, so only something clearly broken trips them: a hang, a process that stays alive
after its tests, minutes where seconds are normal. The node suites have JSKIT's (`jskit test`, its defaults, which
`test-time-bounds.json` would raise): a file past 10 minutes, or still running at ten times its last recorded time (at
least two minutes), is stopped and named; one still alive 10 s after its last test is stopped, naming what it holds
open; and a run past 45 minutes fails. Each test, and each `before` or `after` hook, has 10 s (`testMs`, node's
`--test-timeout`), and a test is timed with its subtests: a walk-through of steps is a `describe` whose hooks make what
it needs and whose steps are tests of their own. A test or hook whose work truly needs more carries its own
`{ timeout }`, about twice its longest measured time, with a `// Time limit:` comment beside it giving that measurement
and why (`grep -rn "// Time limit:" tests` lists them all). The root's own `before` hooks start together, not one after
another: hooks that build on each other go in one `describe`. Each run records its files' times in
`node_modules/.cache/jskit-test/file-times.json`, starts the longest first, and prints its ten slowest files and tests
against the bounds. The browser tests have JSKIT's (`browserTestConfig()`, `playwright.config.mjs`): 30 s a test
(`browser.testMs`), a test past its budget failing by name once the run ends, and a test whose measured work needs
longer its own exception, with its measurement and reason, under `browser.tests` in `test-time-bounds.json` (recorded
with `jskit test-bounds record --browser`); Playwright's own `timeout`, the largest of those budgets, stops a test that
hangs; and the whole run has 80 worker-minutes (`globalTimeout`, shared by the workers the run gets, never under 20
minutes). The client tests have Vitest's 5 s a test, and
10 minutes for the whole run, past which it stops, naming the files still running; it ends with its ten slowest files
and tests (`vite.config.mjs`, `tools/clientRunReport.mjs`). A browser test skips the page's own timed
pauses on the page's clock (`skipPause` in `tests/e2e/harness.ts`) instead of waiting them out, and the Test Preview's
own (a files move's wait for saves on their way, `fileMoves.js`) on a clock the spec moves through the test database
(`tests/support/testPreviewClock.mjs`), which also holds the time a few of the server's files read (a computer's start,
a home's apps' today) at a moment a spec sets while it runs, and lets it go when it ends. Fix what got slow rather than
raise a bound.

A server or feature a test starts gets `testServerEnv()` (or, made in the test's own process, `testFeatureEnv`, with
what the test sets through `setTestSettings`), both in `tests/support/testEnv.mjs`, and logs warnings and errors only,
so a passing run's output is what a person reads; `LOG_LEVEL=debug` in the shell gets more.

JSKIT's local auth confirms the email of every account registered by password. Database tests that register accounts
on a server without the single-user gate expect them signed in at once, so they set
`AUTH_LOCAL_EMAIL_CONFIRMATION=false` themselves. In staging and production (`APP_ENV`, D-87) Mercbot leaves
confirmation off unless that setting says otherwise (`resolveRuntimeEnv`): nobody registers on a person's own copy, and JSKIT would
otherwise want a confirmation sender (`auth.local.confirmation-sender`), which Mercbot doesn't have.

### Toolbox tests

`npm run test:toolbox` runs the tests in `tests/server/toolbox`, named `<name>.toolbox.js` so that `npm test`, given no
files, leaves them out. They run the bots' sandboxes for real: commands in
gVisor and their gateway (refusing private, loopback, cloud metadata and mail-port addresses), apps' programs and
courses on the computer, coding sandboxes, the office apps in gVisor, and Drive mounts and moves through rclone. They
need this machine's toolbox (`npm run tools:install`, in `.tools`, or the folder `MERCBOT_TOOLS_DIR` names), with a test
database as `npm test`'s files have (each file gets its own copy). Each sandbox, desktop and office app is many processes
of the machine's own, so they run as a suite of their own, after `npm test`, rather than beside its files, whose processes
share the same limit. One of them runs through the toolbox section's own command (above, "Check changes"). Where the
toolbox, or a part of it, isn't there, the tests that need it skip, and the run says so plainly before and after its
files, naming what this machine lacks and where it looked (`tests/support/toolbox.mjs`); where it is, every one of them
runs. A test machine installs the toolbox once, outside the copy of the tree it tests, and gives the run
`MERCBOT_TOOLS_DIR`. Vibe64's test machines have it, so `npm run verify` there (and a check of these files through
`vibe64-helper check`) runs them all; the daily CI run (`.github/workflows/verify.yml`) has no toolbox, and they skip
there.

The node files named `*Chrome.test.js` drive a bot's real Chrome on a display of its own (`tests/support/chromeComputers.mjs`):
they need `Xvfb`, `x11vnc` and Playwright's Chromium, which a machine set up as above has. On a machine with the
toolbox's gVisor, which is set up to run bots' computers, one of them missing fails each of those files, naming it.
Elsewhere, each of their tests skips, its skip naming what is missing (`missing` there), so a run without them says so
rather than passing them. Vibe64's test machines have them and run them, and so does the daily CI run, which installs
them though it has no toolbox.

The browser specs that need `Xvfb`, `x11vnc` or `rclone` (`computer-paste`, `live-screen`, `drive-storage`) follow the
same rule (`tests/support/hostingSkip.mjs`): with the toolbox and one missing, they fail naming it; with neither, they
skip, saying so loudly. The CI run installs `Xvfb`, `x11vnc`, `openbox` and `rclone` (at the version the tools pin), so
they run there.

### Database integration check

`npm test` runs the database tests, each file on its own copy of `TEST_DB_NAME`
(above). Its account check verifies the selected database,
prepares it twice, and tests registration, profile updates, login after a
server restart, rejected anonymous reads, and separate account profiles through
the real server. An empty `DB_PASSWORD` is allowed. The server smoke test (health, the
anonymous session, app logos, signed-out bot routes) runs there too: a server
reads its database as it starts, since JSKIT's local auth checks whether the
app has an account yet.

Mercbot follows the published JSKIT shell foundation and package-owned source patterns. Add capabilities through
JSKIT public APIs.

## Keep dependencies current

`npm ci` installs the reviewed versions in `package-lock.json`. To move all
root and workspace JSKIT dependencies to the latest coordinated release, run
`npm run jskit:update`, then `npm run jskit:check`. Review `npm outdated` for
other dependencies, update their declarations deliberately, and commit both
the manifests and lockfile after checking the application.

Pinia 4 and its required `@vue/devtools-api` peer are declared together.
Keep them compatible with the coordinated JSKIT shell and authentication
packages; do not bypass peer conflicts with npm overrides or force flags.

Dependency updates do not refresh copied application source. Compare changed
framework patterns with the application's bootstrap, routes, and tests when
upgrading. Check server and client behavior, production builds, and browser
navigation before publishing.

## Licence

Mercbot is free software: you can redistribute it and/or modify it under the terms of the GNU Affero
General Public License, version 3 only (`AGPL-3.0-only`), as published by the Free Software
Foundation. It comes with no warranty. The full text is in [LICENSE](LICENSE).

The AGPL also covers people who use Mercbot over a network: if you run a changed copy as a service,
you must offer its users the source of your version. The licence grants no rights to the Mercbot name
or logo as trademarks; a fork needs a name of its own.
