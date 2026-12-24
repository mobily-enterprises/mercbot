# A person's own copy, opened with its key

Mercbot is a person's own copy, on their own computer (D-81): one person, no sign-in, registration, invitations or
members' changes, opened with a secret key as Jupyter does, and reached only from that computer. There is no setting
for it: every start is behind the single-user gate, unless a copy built on Mercbot that serves many people starts its
server with `gate: false` (`server.js`) and leaves this package out.

## Sources

- Main: `packages/single-user/src/server/SingleUserFeature.js`
- `packages/single-user/src/server/gate.js`
- `packages/single-user/src/server/key.js`
- `packages/single-user/src/server/previewIdentity.js`
- `packages/single-user/package.json`
- `packages/account/src/server/thisCopy.js`
- `server/lib/loggerOptions.js`
- `tools/preview-identity`
- `vite.config.mjs`
- `scripts/mercbot`
- `packages/account/src/server/dataFolder.js`

## Public contract

Mercbot refuses to start unless `HOST` is `127.0.0.1` or `::1`, or it listens on a Unix socket
(`MERCBOT_LISTEN_SOCKET`, D-268, which only this computer reaches; a request's Host is then checked against `PORT`, the
port of what forwards to it). Its first start makes the key
(`<MERCBOT_DATA_DIR>/mercbot.key`, 64 hex characters, mode 600; the data folder is `.data` in the release without
`MERCBOT_DATA_DIR`, `dataFolder.js`, and holds everything the copy keeps on its own disk, so an upgrade to a new release
folder keeps it) and the one person, `you@mercbot.localhost`, who
runs the copy (`mercbot.copy-runners`, which this package provides); a key file others may read, or one holding no key,
stops the start. Its HTTP server checks every
request and websocket upgrade before Fastify or any other listener sees it: a Host other than `localhost`,
`127.0.0.1` or `[::1]` on the server's port gets 421; the health check, other servers' and the bots' own keyed routes,
pages' sealed frames (`/api/pages/<signed token>/…`, credentialless), Connect accounts' OAuth callback and the page GitHub
shows after installing the copy's GitHub App (`/api/connections/github/installed`, which says only that) pass, each
only when its address still names it after its dots resolve (`/api/pages/x/../../session` doesn't pass); `/open?key=<key>`
signs the person in, sets the HttpOnly, SameSite=Strict `mercbot_key` cookie and moves to `/` from its own page, and the
request log writes its address without the key; a change or websocket whose Origin isn't
`http://<Host>` gets 403; anything else without the key's cookie gets 401 and a page saying "To open Mercbot, run
`mercbot open` in a terminal on this computer."; sign-in, registration, sign-out, passwords, security settings, invitations and members' changes get
404, however their address is escaped (`/api/%6Cogin` is `/api/login`). A refused websocket its page then resets ends that socket alone, never the server. The person is signed in with JSKIT's own sessions, again whenever the key's cookie comes without one, or with one that no longer holds a session (it ran out, or the
server ended it while the browser kept its cookie). Their
password is derived from the key, so a restart with a new key changes it and ends every session of the old one. The
browser has no Sign out, Add another account or Settings → Home; a copy built on Mercbot adds them (`extensions.js`).

`scripts/mercbot` is the person's command: `start` and `stop` (a systemd user service running `scripts/serve.sh`),
`status`, `open` (a mode-600 page that takes the browser to `/open` with the key, so it's on no command line),
`new-key` (a new key, and a restart if running), `backup` (the database, the data folder and the settings in one
mode-600 archive), `restore` (with the backup's release when it's still kept, keeping this computer's database
settings and what was there beside; the database is dropped and restored in one transaction, so a backup that can't be read whole leaves it as it was) and `upgrade` (a release archive prepared beside the running one, a backup, the
migration, the switch; a failed migration puts the database back and the release before runs on). Its settings are
`NAME=value` lines that are read, never run. The service gives JSKIT's runtime.storage, which production refuses to
start without (D-15, amended 2026-12-07), as one instance's folder in the data folder: `JSKIT_STORAGE_DRIVER=fs`,
`JSKIT_STORAGE_FS_STAGING_OR_PRODUCTION_ACK=true` and `JSKIT_STORAGE_FS_BASE_PATH=<data>/storage`, which upgrades keep
and backups hold; `mercbot.env` may override them. `mercbot --help` says what each command does, how to begin and where backups
go; an unknown command is named, with the closest one when it's a near miss (`strat`), and the usage follows (exit 2);
`restore` and `upgrade` name a file that isn't there. `open` while the service runs but doesn't answer says it's starting;
a backup from a newer release names the upgrade to run first, and an upgrade to an older release names the backup that
goes back to it. Each long step (waiting for the
server to answer, a backup, preparing a release, stopping, bringing the database up to date) is said as it starts on
standard error, which every refusal goes to too (exit 1), so standard output keeps each command's answer (`backup`'s
archive). A backup that fails during an upgrade stops it before anything changed, the release before running on; a
restore whose database can't be brought up to date leaves Mercbot stopped, saying to run the same `mercbot restore`
once the reason is fixed and where what was there before is kept. A backup to restore is refused as "isn't a backup of Mercbot." before anything
changes when a member is named from / or through `..`, or its data, settings, version or database is a link rather
than a folder or file; GNU tar never writes a member through a link it unpacked that may lead out.

Vibe64's Preview opens the copy the same way (`tools/preview-identity`, the Stack's Preview identity): signing in as
`you@mercbot.localhost` opens `/open` with the key from the copy's data folder (the one the command is given, the
Test Preview's `.data-test`, else `MERCBOT_DATA_DIR`, else `.data`) and hands the browser the cookies it set; anyone
else is refused (`mercbot_one_person`); signing out expires the key's cookie. In development (`bin/develop.js`) Vite
serves the pages and hands `/open`, the API and Socket.IO to the server behind it, passing a request from its own page
on as from the server's own address, so the gate checks it as it does outside development.

## Proved by

- `tests/server/singleUserGate.test.js` (the Host's 421, the Origin's 403, the key's cookie's 401, sign-in routes 404
  however escaped, `/open`, and the pass-through paths after their dots resolve)
- `tests/server/singleUser.integration.test.js`
- `tests/server/mercbotCommand.test.js` (the `mercbot` command)
- `tests/server/previewIdentity.test.js` (the Preview's way in)
