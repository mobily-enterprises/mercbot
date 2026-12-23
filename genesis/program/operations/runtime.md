# Runtime readiness and database preparation

This boundary supplies the operational entrypoints needed to prepare and run
the application.

## Sources

- `package.json`
- `scripts/prepare-database.js`
- `knexfile.js`
- Main: `server.js`
- `server/lib/runtimeEnv.js`
- `server/lib/health.js`
- `server/lib/precompress.js`
- `bin/server.js`
- `bin/develop.js`
- `server/lib/develop.js`
- `scripts/serve.sh`
- `docs/deployment.md`

## Public contract

Database preparation applies every pending application and installed-package
migration using the configured PostgreSQL connection. The application starts on
port 3001 by default, serves the browser application, and exposes a health
response for readiness checks (`server/lib/health.js`), whose requests the log leaves out unless one fails: a host
asks it every few seconds. The built files under `/assets/` carry their
content's hash in their names and are sent as immutable for a year, so a browser
asks for them once; the page itself is sent fresh on every load. The build writes a Brotli and a gzip copy beside each
built file worth it (text and WebAssembly of a kilobyte or more, each copy only where smaller; `vite.config.mjs` runs
`server/lib/precompress.js` `precompressBuild`), and the server sends the copy a request accepts, else the file as it
is, with the same type and cache headers and `Vary: accept-encoding`. Every 404 answers the same
`{ message: "Not found.", error: "Not Found", statusCode: 404 }`, and an address Fastify's router refuses (one that
isn't valid, a parameter too long) fixed words too (`server.js` `notFound`, `frameworkErrors`): neither echoes the
request's method or path (D-284). The request log names no secret an address's query holds: a sign-in provider's
`code` and `state`, a screen's `ticket`, JSKIT's `jskit_ticket` and `jskit_link`, an email change's or a password
reset's `token`, the copy's `key` are logged by name alone (`server/lib/loggerOptions.js`, D-284). A start that
finds no built page (none yet, or a build emptying `dist` at that moment) serves
the API without pages, and answers a page path with a 404 whose `error` says to run `npm run build`, the one 404 in
other words. Missing or invalid database configuration stops startup
or preparation with an error instead of guessing credentials, and a `PORT` given that isn't a port from 1 to 65535 stops
the start ("PORT must be a port number from 1 to 65535; it is <value>.", `runtimeEnv.js` `toPort`); unset or blank it is 3001. A start that fails says "Mercbot couldn't start: <why>"
once, on its first line, in the refusal's own words (each of Mercbot's says what to set), then where it failed and its
cause (`server.js` `reportStartFailure`), so the service's journal that `mercbot start` points to reads plainly.

The server starts only when `APP_ENV` says where it runs (D-87): `resolveRuntimeEnv` asks JSKIT's
`assertAppEnvironment` first, so a start without it, with `SIDE_EFFECTS` set, or in staging or production without
`NODE_ENV=production` stops, naming the fix. In staging and production the server refuses an `APP_PUBLIC_URL` that
isn't https (D-65), unless it's an http one on
`localhost`, `127.0.0.1` or `[::1]` while it listens at `HOST` `127.0.0.1` or `::1`; without one it starts, and links
point at `http://localhost`. No key stops the start: each turns its feature on, and the server logs one line at start
for each one missing (`packages/account/src/server/keys.js`), as `.env.example` says. In staging and production `AUTH_LOCAL_EMAIL_CONFIRMATION` is
`false` unless set (`resolveRuntimeEnv`): nobody registers, and JSKIT's confirmation links, which Mercbot has no sender for,
would otherwise stop the start. Bots' files are in the files bucket only with all of its settings and
`MERCBOT_FILES_PASSPHRASE` (D-91); with any missing they stay in the files folder, and the start names each one. Once
the server listens it sends what changed in its working copy every 5 seconds, and it sends the rest as it stops.
The server believes `X-Forwarded-For` only from the proxies `TRUSTED_PROXIES` names (`trustedProxies`, JSKIT's
`resolveTrustedProxies`; a proxy on this computer without it), so behind a load balancer each visitor keeps their own
address for the sign-in limits, and a value that would believe anyone stops the start. With `MERCBOT_LISTEN_SOCKET`
(D-268, `runtimeEnv.js` `listenSocketOf`, `server.js` `startServer`) it listens on that Unix socket and binds no TCP
port: an absolute path in a folder that exists, else the start stops naming the setting. A socket is local, as
loopback is, for the http `APP_PUBLIC_URL` rule and a person's own copy (`checkSingleUserHost`), whose gate then
checks a request's Host against `PORT`, the port in front (`singleUserServer`). Unset, nothing changes. `npm run develop` (`bin/develop.js`, `server/lib/develop.js`), the Preview, runs with
`APP_ENV=development` whatever `.env` says (a `PORT`, the shell's or else `.env`'s, that isn't a port stops it: "PORT must be a port number from 1 to
65535; it is <value>.", exit 1), empties every credential-shaped setting, and every live provider key whatever its name, but a provider's test-mode key
that can't move money (`sk_test_…`, `rk_test_…`, D-116) and the AI keys (`aiKeysOf`, D-118), so its bots use
their providers; a kind of AI without a key runs on the stand-in model (`tools/previewAi.mjs`, D-83). No other
outside service gets a key from a Preview. It starts only on loopback and its HTTP server is the single-user gate
(`genesis/program/single-user/single-user.md`), unless a copy built on Mercbot that serves many people passes
`gate: false` to `serve`, `startServer` or `develop`. `serve` and `startServer` also take the server's `role` (D-131), and a
start without one, or with one there isn't, stops, naming them: `"web"` serves the pages and the API and runs every
loop that claims the servers' shared work, and `"computers"`, for a copy that runs bots' computers on servers of
their own (D-85), answers only its health, the work other servers pass to its computers and its own rclone's Drive
keys, a 404 for everything else, and runs none of those loops. `bin/server.js` and `develop` start web servers. `npm start` and the Procfile go through
`scripts/serve.sh`, so no start skips the hosting script's checks; `HOSTING_SCRIPT=scripts/hosting/local.sh` is a
person's own computer's, whose refusals name the command that fixes each, and `scripts/hosting/store.sh` a host's whose
programs come from a read-only Nix store, where `serve.sh` first makes the bots' toolbox from the store
(`MERCBOT_TOOLBOX_STORE`, `MERCBOT_TOOLBOX_DIR`, D-86; with `MERCBOT_TOOLBOX_LIBRARIES` and `MERCBOT_TOOLBOX_MESA`
for the downloaded programs, D-89; `files/shell.md`).

`bin/server.js` runs `server.js`'s `serve`, and `bin/develop.js` runs `develop`;
a copy built on Mercbot puts its own two in their place to give its options.
`serve` drains on SIGTERM or SIGINT (D-19). It closes the app: live screens close
so pages reconnect elsewhere, and while requests in progress finish the bots hand over
at once every routine and watch run, app task, connect follow-up, person's reply, bot
request step and discussion round still running (each stops at its next step, a model
call there and then, keeps its steps and ends its lease or marks its run stale,
`runLease.js` `handOverRuns`), and tell every server through a notice (`routines`,
`apps-jobs`, `connect-follow-ups`, `replies`, `bots-requests`, `discussions`), whose
runners claim them straight away; one that doesn't stop within 5 seconds keeps its
lease, which lapses by itself. The rest of the background work gets up to 20 seconds.
Only then, or 15 seconds in at most, so they keep 10 seconds to save, do the computers
save their browsers (`serveComputers`, whose `beforePutAway` the bots' drain is,
2026-12-18: put away first, they went from under turns still running), before Fastify
waits for the server's connections, since the browsers' own come in through it (D-68).
A person's reply whose model call fails once its server is stopping is handed over too
(`replyHandover.js` `handOverFailed`), never apologised for. It exits after at most 25
seconds. `docs/deployment.md` lists what a deployment of disposable servers needs.


## Proved by

- `tests/server/healthLog.test.js`
- `tests/server/publicUrl.test.js` (a `PORT` that isn't a port, `runtimeEnv.js` `toPort`)
- `tests/server/serverStart.test.js` (a failed start's first line, `reportStartFailure`)
- `tests/server/pageFallback.test.js` (the one 404 body, the build's precompressed copies with `Vary: accept-encoding`)
- `tests/server/develop.test.js`
- `tests/server/developViteStops.integration.test.js`
- `tests/server/serverDrain.test.js`
- `tests/server/backgroundWorkDrain.test.js`
