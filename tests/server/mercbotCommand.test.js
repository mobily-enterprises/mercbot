import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The `mercbot` command on a person's own computer (D-81; docs/standalone-plan.md, change 7), run as the person would,
// with stand-ins for systemd, PostgreSQL's tools, npm and the browser that write down how they were called.
const MERCBOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/mercbot");
const KEY = "ab".repeat(32);
const DB_PASSWORD = "stand-in-database-password";

const STAND_INS = {
  systemctl: `echo "systemctl $*" >>"$CALLS"
case "$*" in
  *is-active*) [ -z "\${NEVER_ACTIVE:-}" ] && [ -e "$STATE/active" ] ;;
  *enable*|*restart*) touch "$STATE/active" ;;
  *disable*|*stop*) rm -f "$STATE/active" ;;
esac`,
  pg_dump: `echo "pg_dump $* password:\${PGPASSWORD:+set}" >>"$CALLS"
[ -z "\${DUMP_STATUS:-}" ] || exit "$DUMP_STATUS"
for arg; do case "$arg" in --file=*) echo "the database at $(cat "$STATE/database")" >"\${arg#--file=}" ;; esac; done`,
  // The restore's SQL comes on its input (mercbot_restore_database): written down once it has all come, after
  // pg_restore's call, and kept as the database unless it ends with the statement that fails.
  psql: `input="$(cat)"
echo "psql $*" >>"$CALLS"
[ -z "\${PSQL_STATUS:-}" ] || exit "$PSQL_STATUS"
case "$input" in *"RAISE EXCEPTION"*) exit 3 ;; esac
printf '%s\n' "$input" | grep -v -e '^SET client_min_messages' -e '^DROP SCHEMA public' -e '^CREATE SCHEMA public' >"$STATE/database"`,
  pg_restore: `echo "pg_restore $* password:\${PGPASSWORD:+set}" >>"$CALLS"
for arg; do last="$arg"; done
cat "$last"`,
  npm: `echo "npm $* in $PWD" >>"$CALLS"
[ "$*" != "run --silent deploy:prepare" ] || exit "\${PREPARE_STATUS:-0}"
[ "$*" != "run --silent build" ] || exit "\${BUILD_STATUS:-0}"
[ "$*" != "run --silent db:migrate" ] || exit "\${MIGRATE_STATUS:-0}"`,
  "xdg-open": 'echo "xdg-open $*" >>"$CALLS"',
  // The computer's clock, in seconds, once a test sets it ($STATE/clock); every other date is the real one's.
  date: `if [ "$*" = "+%s" ] && [ -e "$STATE/clock" ]; then cat "$STATE/clock"; else PATH="\${PATH#*:}" exec date "$@"; fi`,
  // start's wait asks again every second: here the next ask comes at once, and the clock a test set moves on by the
  // second it slept.
  sleep: `[ ! -e "$STATE/clock" ] || echo "$(($(cat "$STATE/clock") + $1))" >"$STATE/clock"`
};

const ENABLE = "systemctl --user --quiet enable --now mercbot.service";
const IS_ACTIVE = "systemctl --user is-active --quiet mercbot.service";
const USAGE = "Usage: mercbot start | stop | status | open | new-key | backup [FILE] | restore FILE | upgrade RELEASE.tar.gz";

/**
 * The calls without those of start's wait: until Mercbot answers its health check, start asks systemd every second
 * whether it still runs, so a busy computer, where Mercbot answers later, makes more of them.
 */
const withoutWaiting = (calls) => calls.filter((call, index) => call !== IS_ACTIVE || !calls.slice(0, index).includes(ENABLE));

// setfacl (the acl package), to make a folder whose ACL lets its group into everything made in it, as a Vibe64
// session's folders do. Such a folder ignores the umask: only the mode a file is made with keeps the group out.
const HAS_SETFACL = spawnSync("setfacl", ["--version"]).status === 0;

/**
 * A person's computer with Mercbot 0.1.0 installed, and its health check answering while `healthy` is true; with
 * `groupAcl`, its folders' default ACL gives this process's group everything made in them.
 */
async function computer(context, { groupAcl = false } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "mercbot-command-"));
  if (groupAcl) execFileSync("setfacl", ["-m", `g:${process.getgid()}:rwx`, "-m", `d:g:${process.getgid()}:rwx`, root]);
  const home = path.join(root, "mercbot");
  const state = path.join(root, "state");
  const shims = path.join(root, "bin");
  for (const dir of [state, shims, path.join(home, "releases", "0.1.0"), path.join(home, "data", "files")]) mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(STAND_INS)) writeFileSync(path.join(shims, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  symlinkSync("releases/0.1.0", path.join(home, "current"));
  writeFileSync(path.join(home, "data", "mercbot.key"), `${KEY}\n`, { mode: 0o600 });
  writeFileSync(path.join(home, "data", "files", "notes.txt"), "a person's file");
  writeFileSync(path.join(state, "database"), "0.1.0's data");

  // `asked`, when a test sets it, hears each health check before it's answered.
  const server = { healthy: true, asked: null };
  const health = http.createServer((request, response) => {
    server.asked?.();
    response.writeHead(request.url === "/api/health" && server.healthy ? 200 : 503).end();
  });
  await new Promise((resolve) => health.listen(0, "127.0.0.1", resolve));
  context.after(() => {
    health.close();
    rmSync(root, { recursive: true, force: true });
  });
  const address = `http://127.0.0.1:${health.address().port}`;
  writeFileSync(path.join(home, "mercbot.env"), [
    "# Mercbot's settings",
    `APP_PUBLIC_URL=${address}`,
    "DB_HOST=127.0.0.1",
    "DB_NAME=mercbot",
    "DB_USER=mercbot",
    `DB_PASSWORD="${DB_PASSWORD}"`,
    `MERCBOT_VAULT_KEY=${"cd".repeat(32)}`,
    "SHOWN=$(touch ran) `touch ran`",
    ""
  ].join("\n"), { mode: 0o600 });

  /** Runs `mercbot ...args` as the person, answering its status, output and the stand-ins' calls. */
  const mercbot = (args, env = {}) => new Promise((resolve) => {
    writeFileSync(path.join(state, "calls"), "");
    execFile("bash", [MERCBOT, ...args], {
      cwd: root,
      env: { PATH: `${shims}:${process.env.PATH}`, HOME: root, XDG_CONFIG_HOME: path.join(root, "config"), MERCBOT_HOME: home, CALLS: path.join(state, "calls"), STATE: state, ...env }
    }, (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr, calls: readFileSync(path.join(state, "calls"), "utf8").trim().split("\n").filter(Boolean) }));
  });
  const running = (yes) => (yes ? writeFileSync(path.join(state, "active"), "") : rmSync(path.join(state, "active"), { force: true }));
  return { root, home, state, address, server, mercbot, running };
}

test("start installs the service on this release and waits for Mercbot; status and stop say where it is", async (context) => {
  const { root, home, address, server, mercbot } = await computer(context);
  const started = await mercbot(["start"]);
  assert.equal(started.status, 0, started.stderr);
  assert.equal(started.stdout, `Mercbot is running at ${address}. Open it with: mercbot open\n`);
  assert.deepEqual(withoutWaiting(started.calls), ["systemctl --user daemon-reload", ENABLE]);
  const unit = readFileSync(path.join(root, "config", "systemd", "user", "mercbot.service"), "utf8");
  for (const line of [`WorkingDirectory=${home}/current`, `EnvironmentFile=${home}/mercbot.env`, "ExecStart=/bin/bash scripts/serve.sh", "KillMode=mixed"]) {
    assert.ok(unit.split("\n").includes(line), line);
  }
  // The settings are read, never run.
  assert.equal(existsSync(path.join(root, "ran")), false);

  assert.deepEqual([(await mercbot(["status"])).stdout, (await mercbot(["status"])).status], [`Mercbot 0.1.0 is running at ${address}.\n`, 0]);
  server.healthy = false;
  const starting = await mercbot(["status"]);
  assert.equal(starting.status, 1);
  assert.equal(starting.stdout, `Mercbot is starting, or isn't answering at ${address}. See why with: journalctl --user -u mercbot.service -n 50\n`);
  const stopped = await mercbot(["stop"]);
  assert.deepEqual([stopped.stdout, stopped.calls], ["Mercbot has stopped. Start it again with: mercbot start\n", ["systemctl --user --quiet disable --now mercbot.service"]]);
  assert.deepEqual([(await mercbot(["status"])).status, (await mercbot(["status"])).stdout], [3, "Mercbot isn't running. Start it with: mercbot start\n"]);

  // A start that dies says where to look.
  const died = await mercbot(["start"], { NEVER_ACTIVE: "1" });
  assert.equal(died.status, 1);
  assert.equal(died.stderr, "Mercbot stopped while starting. See why with: journalctl --user -u mercbot.service -n 50\n");
});

test("the mercbot command installed in another folder (the installer's --home) finds its home by where it is, with no MERCBOT_HOME", async (context) => {
  const { root, home, state } = await computer(context);
  // As the installer leaves it: the command in the release, linked from ~/.local/bin through current.
  mkdirSync(path.join(home, "releases", "0.1.0", "scripts"), { recursive: true });
  writeFileSync(path.join(home, "releases", "0.1.0", "scripts", "mercbot"), readFileSync(MERCBOT), { mode: 0o755 });
  mkdirSync(path.join(root, ".local", "bin"), { recursive: true });
  symlinkSync(path.join(home, "current", "scripts", "mercbot"), path.join(root, ".local", "bin", "mercbot"));
  writeFileSync(path.join(state, "calls"), "");
  const run = spawnSync("bash", [path.join(root, ".local", "bin", "mercbot"), "stop"], {
    cwd: root, encoding: "utf8",
    env: { PATH: `${path.join(root, "bin")}:${process.env.PATH}`, HOME: root, XDG_CONFIG_HOME: path.join(root, "config"), CALLS: path.join(state, "calls"), STATE: state }
  });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /isn't installed/u);
});

test("the service keeps JSKIT's storage in the copy's data folder, said to be one instance's, as production requires", async (context) => {
  const { root, home, mercbot } = await computer(context);
  assert.equal((await mercbot(["start"])).status, 0);
  const unit = readFileSync(path.join(root, "config", "systemd", "user", "mercbot.service"), "utf8").split("\n");
  const storage = unit.filter((line) => line.startsWith("Environment=\"JSKIT_STORAGE_"));
  assert.deepEqual(storage, [
    "Environment=\"JSKIT_STORAGE_DRIVER=fs\"",
    "Environment=\"JSKIT_STORAGE_FS_STAGING_OR_PRODUCTION_ACK=true\"",
    `Environment="JSKIT_STORAGE_FS_BASE_PATH=${home}/data/storage"`
  ]);
});

test("open takes the browser in with the key, through a page only the person can read; new-key signs everyone out", async (context) => {
  const { home, address, server, mercbot, running } = await computer(context);
  const page = path.join(home, "data", "open.html");
  const opened = await mercbot(["open"]);
  assert.equal(opened.status, 0, opened.stderr);
  assert.equal(opened.stdout, "Mercbot is opening in your browser.\n");
  assert.deepEqual(opened.calls, [`xdg-open ${page}`], "the key is on no command line");
  assert.equal(statSync(page).mode & 0o777, 0o600);
  assert.match(readFileSync(page, "utf8"), new RegExp(`<meta http-equiv="refresh" content="0;url=${address}/open\\?key=${KEY}">`, "u"));

  server.healthy = false;
  assert.match((await mercbot(["open"])).stderr, /^Mercbot isn't running\. Start it with: mercbot start\n$/u);

  running(true);
  server.healthy = true;
  const renewed = await mercbot(["new-key"]);
  assert.equal(renewed.status, 0, renewed.stderr);
  assert.equal(renewed.stdout, "Mercbot has a new key, and every browser is signed out. Open it again with: mercbot open\n");
  assert.deepEqual(renewed.calls, [IS_ACTIVE, "systemctl --user restart mercbot.service"], "it runs, so Mercbot restarts to read it");
  const key = readFileSync(path.join(home, "data", "mercbot.key"), "utf8");
  assert.match(key, /^[0-9a-f]{64}\n$/u);
  assert.notEqual(key.trim(), KEY);
  assert.equal(statSync(path.join(home, "data", "mercbot.key")).mode & 0o777, 0o600);
  assert.equal(existsSync(page), false, "the old key's page goes");

  writeFileSync(path.join(home, "data", "mercbot.key"), "not a key\n");
  assert.equal((await mercbot(["open"])).stderr, "Mercbot has no key yet: start it once with: mercbot start\n");
});

test("a backup holds the database, the data and the settings, for the person alone; restore brings them back", async (context) => {
  const { home, state, mercbot, running } = await computer(context);
  const archive = path.join(home, "kept.tar.gz");
  writeFileSync(path.join(home, "data", "open.html"), "the key's page");
  const saved = await mercbot(["backup", archive]);
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(saved.stdout, `Mercbot's backup is ${archive}. It holds the vault key and Mercbot's key: keep it where only you can read it.\n`);
  assert.equal(statSync(archive).mode & 0o777, 0o600);
  assert.equal(saved.calls.length, 1);
  assert.match(saved.calls[0], /^pg_dump --format=custom --no-owner --file=\S+ password:set$/u);
  assert.ok(!saved.calls[0].includes(DB_PASSWORD), "the password goes by the environment");
  const listed = await new Promise((resolve) => execFile("tar", ["-tzf", archive], (_error, stdout) => resolve(stdout.split("\n").filter(Boolean).sort())));
  assert.deepEqual(listed, [
    "KEEP-THIS-SAFE.txt", "data/", "data/files/", "data/files/notes.txt", "data/mercbot.key", "database.dump", "mercbot.env", "version"
  ], "the key's page (data/open.html) stays out");

  // Later: other data, other settings, this computer's database password changed.
  writeFileSync(path.join(state, "database"), "later data");
  writeFileSync(path.join(home, "data", "files", "notes.txt"), "changed later");
  writeFileSync(path.join(home, "mercbot.env"), readFileSync(path.join(home, "mercbot.env"), "utf8")
    .replace(`DB_PASSWORD="${DB_PASSWORD}"`, "DB_PASSWORD=this-computer").replace("MERCBOT_VAULT_KEY=", "MERCBOT_VAULT_KEY=changed"));
  running(true);
  const restored = await mercbot(["restore", archive]);
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(readFileSync(path.join(state, "database"), "utf8"), "the database at 0.1.0's data\n");
  assert.equal(readFileSync(path.join(home, "data", "files", "notes.txt"), "utf8"), "a person's file");
  const settings = readFileSync(path.join(home, "mercbot.env"), "utf8");
  assert.match(settings, new RegExp(`^MERCBOT_VAULT_KEY=${"cd".repeat(32)}$`, "mu"), "the backup's vault key");
  assert.match(settings, /^DB_PASSWORD=this-computer$/mu, "this computer's database settings");
  assert.doesNotMatch(settings, new RegExp(DB_PASSWORD, "u"));
  assert.equal(statSync(path.join(home, "mercbot.env")).mode & 0o777, 0o600);
  const before = restored.stdout.match(/kept as (\S+) and (\S+)\.\n/u);
  assert.equal(readFileSync(path.join(before[1], "files", "notes.txt"), "utf8"), "changed later", "what was there is kept");
  assert.match(readFileSync(before[2], "utf8"), /MERCBOT_VAULT_KEY=changed/u);
  assert.deepEqual(restored.calls.filter((call) => !call.startsWith("systemctl")).map((call) => call.replace(/ \/\S+\/database\.dump /u, " … ")), [
    "pg_restore --no-owner --no-privileges --exit-on-error --file=- … password:set",
    "psql --quiet --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction --file=-",
    `npm run --silent db:migrate in ${path.join(home, "current")}`
  ]);
  assert.ok(restored.calls.includes("systemctl --user --quiet enable --now mercbot.service"), "it was running, so it runs again");

  // tar says why first, in its own words; Mercbot's line is the last.
  const unread = await mercbot(["restore", path.join(home, "mercbot.env")]);
  assert.equal(unread.status, 1);
  assert.equal(unread.stderr.split("\n").at(-2), `${path.join(home, "mercbot.env")} can't be read as a backup.`);
});

test("restore on a computer whose settings name no database (its defaults) brings the backup's settings back, none of its DB_", async (context) => {
  const { home, state, mercbot } = await computer(context);
  const archive = path.join(home, "kept.tar.gz");
  assert.equal((await mercbot(["backup", archive])).status, 0);
  writeFileSync(path.join(home, "mercbot.env"), readFileSync(path.join(home, "mercbot.env"), "utf8").replace(/^DB_.*\n/gmu, ""), { mode: 0o600 });
  writeFileSync(path.join(state, "database"), "later data");
  const restored = await mercbot(["restore", archive]);
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(readFileSync(path.join(state, "database"), "utf8"), "the database at 0.1.0's data\n");
  const settings = readFileSync(path.join(home, "mercbot.env"), "utf8");
  assert.match(settings, new RegExp(`^MERCBOT_VAULT_KEY=${"cd".repeat(32)}$`, "mu"), "the backup's vault key");
  assert.doesNotMatch(settings, /^DB_/mu, "this computer's settings named no database, and still name none");
  assert.equal(statSync(path.join(home, "mercbot.env")).mode & 0o777, 0o600);
});

test("a backup and the settings restore brings back stay the person's alone in a folder whose ACL lets its group in", {
  skip: !HAS_SETFACL && "this machine has no setfacl (the acl package), so it can't make such a folder: covered by `npm test` on a machine with setfacl"
}, async (context) => {
  const { home, mercbot } = await computer(context, { groupAcl: true });
  writeFileSync(path.join(home, "made-plainly"), "");
  assert.equal(statSync(path.join(home, "made-plainly")).mode & 0o060, 0o060, "the folder lets its group into what is made in it");
  const archive = path.join(home, "kept.tar.gz");
  const saved = await mercbot(["backup", archive]);
  assert.equal(saved.status, 0, saved.stderr);
  assert.equal(statSync(archive).mode & 0o777, 0o600, "the backup");
  const restored = await mercbot(["restore", archive]);
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(statSync(path.join(home, "mercbot.env")).mode & 0o777, 0o600, "the settings restore brings back");
});

/** A release archive of Mercbot `version`, in one folder as releases come, named `name` (its version unless given). */
function release(root, version, name = version) {
  const folder = path.join(root, `build-${name}`, `mercbot-${name}`);
  mkdirSync(path.join(folder, "scripts"), { recursive: true });
  writeFileSync(path.join(folder, "package.json"), JSON.stringify({ name: "account-app", version }));
  writeFileSync(path.join(folder, "scripts", "mercbot"), "");
  const archive = path.join(root, `mercbot-${name}.tar.gz`);
  return new Promise((resolve, reject) => execFile("tar", ["-czf", archive, "-C", path.dirname(folder), path.basename(folder)], (error) => (error ? reject(error) : resolve(archive))));
}

/**
 * A backup archive made by hand in `root`, named `name`, as a Mercbot whose version file says `version` would make one,
 * its database `dump`.
 */
function backupOf(root, name, version, dump) {
  const made = path.join(root, "made");
  mkdirSync(path.join(made, "data"), { recursive: true });
  for (const [file, text] of [["version", `${version}\n`], ["mercbot.env", "MERCBOT_VAULT_KEY=x\n"], ["database.dump", dump]]) {
    writeFileSync(path.join(made, file), text);
  }
  const archive = path.join(root, name);
  execFileSync("tar", ["-czf", archive, "-C", made, "version", "mercbot.env", "database.dump", "data"]);
  return archive;
}

test("upgrade prepares the new release beside the old, backs up, migrates and switches; a failed migration changes nothing", async (context) => {
  const { root, home, state, mercbot, running } = await computer(context);
  mkdirSync(path.join(home, "releases", "0.0.9"));
  running(true);
  const failed = await mercbot(["upgrade", await release(root, "0.2.0")], { MIGRATE_STATUS: "1" });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Mercbot 0\.2\.0 couldn't migrate the database, so the database is as it was and Mercbot 0\.1\.0 runs on\.\n$/u);
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
  const next = path.join(home, "releases", "0.2.0");
  assert.deepEqual(withoutWaiting(failed.calls).map((call) => call.replace(/--file=\/\S+/u, "--file=…").replace(/ \/\S+\/restore\.\w+ /u, " … ")), [
    `npm run --silent deploy:prepare in ${next}`,
    `npm run --silent build in ${next}`,
    IS_ACTIVE,
    "systemctl --user stop mercbot.service",
    "pg_dump --format=custom --no-owner --file=… password:set",
    `npm run --silent db:migrate in ${next}`,
    "pg_restore --no-owner --no-privileges --exit-on-error --file=- … password:set",
    "psql --quiet --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction --file=-",
    "systemctl --user daemon-reload",
    ENABLE
  ], "the database is put back from the backup just made, and Mercbot started again");

  writeFileSync(path.join(state, "database"), "0.1.0's data");
  const upgraded = await mercbot(["upgrade", await release(root, "0.2.0")]);
  assert.equal(upgraded.status, 0, upgraded.stderr);
  assert.deepEqual(withoutWaiting(upgraded.calls).filter((call) => !call.startsWith("systemctl --user daemon-reload")).map((call) => call.replace(/--file=\S+/u, "--file=…")), [
    `npm run --silent deploy:prepare in ${next}`,
    `npm run --silent build in ${next}`,
    IS_ACTIVE,
    "systemctl --user stop mercbot.service",
    "pg_dump --format=custom --no-owner --file=… password:set",
    `npm run --silent db:migrate in ${next}`,
    ENABLE
  ]);
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.2.0");
  assert.ok(existsSync(path.join(home, "releases", "0.1.0")), "the release before is kept");
  assert.equal(existsSync(path.join(home, "releases", "0.0.9")), false, "older ones go");
  const backup = upgraded.stdout.match(/to go back to it, mercbot restore (\S+)\n/u)[1];
  assert.match(path.basename(backup), /^mercbot-0\.1\.0-\d{8}-\d{6}\.tar\.gz$/u);

  // Going back by upgrading to the older release is refused, naming the backup that goes back to it.
  const backwards = await mercbot(["upgrade", await release(root, "0.1.0")]);
  assert.equal(backwards.status, 1);
  assert.equal(backwards.stderr, `${path.join(root, "mercbot-0.1.0.tar.gz")} is Mercbot 0.1.0, older than this copy's 0.2.0. ` +
    `To go back to 0.1.0, restore the backup made before the upgrade: mercbot restore ${backup}\n`);
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.2.0");

  // Going back: the backup from before the upgrade brings back its release too.
  const back = await mercbot(["restore", backup]);
  assert.equal(back.status, 0, back.stderr);
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
  assert.ok(back.calls.includes(`npm run --silent db:migrate in ${path.join(home, "current")}`));

  assert.match((await mercbot(["upgrade", await release(root, "0.1.0")])).stdout, /^Mercbot is already at 0\.1\.0\.\n$/u);
  const older = await mercbot(["upgrade", await release(root, "0.0.8")]);
  assert.equal(older.status, 1);
  assert.match(older.stderr, /is Mercbot 0\.0\.8, older than this copy's 0\.1\.0\. To go back, restore a backup made with Mercbot 0\.0\.8: mercbot restore FILE\n$/u);
});

test("upgrade to a pre-release of the installed version is refused as older, before anything changes", async (context) => {
  const { root, home, mercbot } = await computer(context);
  const refused = await mercbot(["upgrade", await release(root, "0.1.0-rc.1")]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr, `${path.join(root, "mercbot-0.1.0-rc.1.tar.gz")} is Mercbot 0.1.0-rc.1, older than this copy's 0.1.0. ` +
    "To go back, restore a backup made with Mercbot 0.1.0-rc.1: mercbot restore FILE\n");
  assert.deepEqual(refused.calls, []);
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
});

test("restore of a backup from a pre-release of the installed version isn't refused as newer: it comes back", async (context) => {
  const { root, mercbot, state } = await computer(context);
  const archive = backupOf(root, "candidate.tar.gz", "0.1.0-rc.1", "0.1.0-rc.1's database");
  const restored = await mercbot(["restore", archive]);
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(readFileSync(path.join(state, "database"), "utf8"), "0.1.0-rc.1's database\n");
});

test("versions are ordered as SemVer orders them: by number, a release after its pre-releases, their parts by number then word", () => {
  const ordered = ["0.9.0", "1.2.0-alpha", "1.2.0-alpha.1", "1.2.0-alpha.beta", "1.2.0-beta", "1.2.0-rc.2", "1.2.0-rc.10", "1.2.0", "1.10.0"];
  // Every pair in one bash, the script sourced once: a line "<version> <earlier> <yes|no>" for each.
  const script = `. "${MERCBOT}"; for a in "$@"; do for b in "$@"; do if mercbot_version_after "$a" "$b"; then echo "$a $b yes"; else echo "$a $b no"; fi; done; done`;
  const run = spawnSync("bash", ["-c", script, "after", ...ordered], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const expected = ordered.flatMap((version, index) => ordered.map((earlier, other) => `${version} ${earlier} ${index > other ? "yes" : "no"}`));
  assert.deepEqual(run.stdout.trim().split("\n"), expected);
});

// A release's version names its folder under releases/, which an upgrade empties and `current` links, so an archive
// whose version is a path (9/../../victim, ..) would aim them anywhere: it's refused before anything changes.
test("upgrade refuses a release whose version is a path, before anything changes", async (context) => {
  const { root, home, mercbot } = await computer(context);
  mkdirSync(path.join(home, "releases", "9"));
  mkdirSync(path.join(home, "victim"));
  writeFileSync(path.join(home, "victim", "kept.txt"), "kept");
  const refused = await mercbot(["upgrade", await release(root, "9/../../victim", "path")]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr, `${path.join(root, "mercbot-path.tar.gz")} isn't a release of Mercbot.\n`);
  assert.deepEqual(refused.calls, []);
  assert.equal(readFileSync(path.join(home, "victim", "kept.txt"), "utf8"), "kept");
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
});

test("restore refuses a backup whose version is a path, before anything changes", async (context) => {
  const { root, home, state, mercbot } = await computer(context);
  const archive = backupOf(root, "dotdot.tar.gz", "..", "another database");
  const refused = await mercbot(["restore", archive]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr, `${archive} isn't a backup of Mercbot.\n`);
  assert.deepEqual(refused.calls, []);
  assert.equal(readFileSync(path.join(state, "database"), "utf8"), "0.1.0's data");
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
});

// A backup someone else made may hold members that reach outside the folder it's unpacked in. Each is refused before
// anything changes: no stand-in is called, the database, data and settings stay, and nothing is written outside.

/** A backup of 0.1.0 as backupOf makes one, then changed by `change(made)` and packed with tar's `extra` members. */
function hostileBackup(root, name, change, extra = []) {
  const made = path.join(root, "made");
  rmSync(made, { recursive: true, force: true });
  mkdirSync(path.join(made, "data"), { recursive: true });
  for (const [file, text] of [["version", "0.1.0\n"], ["mercbot.env", "MERCBOT_VAULT_KEY=x\n"], ["database.dump", "another database"]]) {
    writeFileSync(path.join(made, file), text);
  }
  change(made);
  const archive = path.join(root, name);
  execFileSync("tar", ["-czf", archive, "-P", "-C", made, "version", "mercbot.env", "database.dump", "data", ...extra]);
  return archive;
}

/** What a refused restore must leave: no stand-in called, and the copy's database, data folder and settings as they were. */
async function refusedRestore(home, state, mercbot, archive) {
  const settings = readFileSync(path.join(home, "mercbot.env"), "utf8");
  const refused = await mercbot(["restore", archive]);
  assert.deepEqual([refused.status, refused.stderr, refused.calls], [1, `${archive} isn't a backup of Mercbot.\n`, []]);
  assert.equal(readFileSync(path.join(state, "database"), "utf8"), "0.1.0's data");
  assert.equal(lstatSync(path.join(home, "data")).isDirectory(), true, "the data folder is still a folder, not a link");
  assert.equal(readFileSync(path.join(home, "data", "mercbot.key"), "utf8"), `${KEY}\n`);
  assert.equal(readFileSync(path.join(home, "mercbot.env"), "utf8"), settings);
  assert.deepEqual(readdirSync(home).filter((entry) => entry.startsWith("restore.")), [], "nothing is left unpacked");
}

test("restore refuses a backup with a member named through ..: nothing is written beside its folder", async (context) => {
  const { root, home, state, mercbot } = await computer(context);
  // tar -P keeps the name as given: ../outside.txt, unpacked in MERCBOT_HOME/restore.*, would land in MERCBOT_HOME.
  writeFileSync(path.join(root, "outside.txt"), "planted");
  const archive = hostileBackup(root, "dotdot-member.tar.gz", () => {}, ["../outside.txt"]);
  rmSync(path.join(root, "outside.txt"));
  await refusedRestore(home, state, mercbot, archive);
  assert.deepEqual([existsSync(path.join(home, "outside.txt")), existsSync(path.join(root, "outside.txt"))], [false, false]);
});

test("restore refuses a backup with a member named from /: nothing is written there", async (context) => {
  const { root, home, state, mercbot } = await computer(context);
  const planted = path.join(root, "elsewhere", "planted.txt");
  mkdirSync(path.dirname(planted));
  writeFileSync(planted, "planted");
  const archive = hostileBackup(root, "absolute-member.tar.gz", () => {}, [planted]);
  rmSync(planted);
  await refusedRestore(home, state, mercbot, archive);
  assert.equal(existsSync(planted), false);
});

test("restore refuses a backup whose data is a link to another folder, which would become the copy's data", async (context) => {
  const { root, home, state, mercbot } = await computer(context);
  const elsewhere = path.join(root, "elsewhere");
  mkdirSync(elsewhere);
  const archive = hostileBackup(root, "data-link.tar.gz", (made) => {
    rmSync(path.join(made, "data"), { recursive: true });
    symlinkSync(elsewhere, path.join(made, "data"));
  });
  await refusedRestore(home, state, mercbot, archive);
  assert.deepEqual(readdirSync(elsewhere), []);
});

test("restore refuses a backup whose settings are a link to another file, which would be read in as the settings", async (context) => {
  const { root, home, state, mercbot } = await computer(context);
  const secret = path.join(root, "secret.txt");
  writeFileSync(secret, "PRIVATE=someone's key\n");
  const archive = hostileBackup(root, "settings-link.tar.gz", (made) => {
    rmSync(path.join(made, "mercbot.env"));
    symlinkSync(secret, path.join(made, "mercbot.env"));
  });
  await refusedRestore(home, state, mercbot, archive);
});

test("restore never writes a member through a link the backup holds that leads out of its folder", async (context) => {
  const { root, home, state, mercbot } = await computer(context);
  const elsewhere = path.join(root, "elsewhere");
  mkdirSync(elsewhere);
  // The link data/out -> elsewhere first, then a member data/out/planted.txt that would be written through it.
  const archive = hostileBackup(root, "through-link.tar.gz", (made) => symlinkSync(elsewhere, path.join(made, "data", "out")));
  const later = path.join(root, "later");
  mkdirSync(path.join(later, "data", "out"), { recursive: true });
  writeFileSync(path.join(later, "data", "out", "planted.txt"), "planted");
  execFileSync("gzip", ["-d", archive]);
  execFileSync("tar", ["-rf", archive.replace(/\.gz$/u, ""), "-C", later, "data/out/planted.txt"]);
  execFileSync("gzip", [archive.replace(/\.gz$/u, "")]);
  const refused = await mercbot(["restore", archive]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr.split("\n").at(-2), `${archive} can't be read as a backup.`, "tar says why first, in its own words");
  assert.deepEqual(refused.calls, []);
  assert.deepEqual(readdirSync(elsewhere), [], "nothing was written through the link");
  assert.equal(readFileSync(path.join(state, "database"), "utf8"), "0.1.0's data");
  assert.equal(readFileSync(path.join(home, "data", "mercbot.key"), "utf8"), `${KEY}\n`);
});

test("the settings are NAME=value lines: anything else stops the command without showing the line", async (context) => {
  const { home, mercbot } = await computer(context);
  writeFileSync(path.join(home, "mercbot.env"), `APP_PUBLIC_URL=http://localhost:3001\nexport ${DB_PASSWORD}\n`);
  const refused = await mercbot(["status"]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr, `Line 2 of Mercbot's settings (${home}/mercbot.env) isn't NAME=value.\n`);
  assert.equal((await mercbot(["nothing"])).status, 2);
});

test("open while Mercbot runs but doesn't answer yet says it's starting and where to see why, not that it isn't running", async (context) => {
  const { address, server, mercbot, running } = await computer(context);
  running(true);
  server.healthy = false;
  const opened = await mercbot(["open"]);
  assert.deepEqual([opened.status, opened.stdout, opened.calls], [1, "", [IS_ACTIVE]]);
  assert.equal(opened.stderr, `Mercbot is starting, or isn't answering at ${address}. See why with: journalctl --user -u mercbot.service -n 50\n`);
});

test("restore of a backup from a newer Mercbot names the upgrade to run first, with the release's archive", async (context) => {
  const { root, home, state, mercbot } = await computer(context);
  const archive = backupOf(root, "newer.tar.gz", "0.3.0", "0.3.0's database");
  const refused = await mercbot(["restore", archive]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr, `${archive} comes from Mercbot 0.3.0, newer than this copy's 0.1.0. Upgrade first with: mercbot upgrade mercbot-0.3.0.tar.gz\n`);
  assert.deepEqual(refused.calls, []);
  assert.equal(readFileSync(path.join(state, "database"), "utf8"), "0.1.0's data");
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
});

test("--help, -h and help say what each command does on standard output, before Mercbot has any settings", async (context) => {
  const { home, mercbot } = await computer(context);
  rmSync(path.join(home, "mercbot.env"));
  for (const asked of ["--help", "-h", "help"]) {
    const helped = await mercbot([asked]);
    assert.deepEqual([helped.status, helped.stderr], [0, ""], asked);
    assert.equal(helped.stdout, [
      USAGE,
      "",
      "  start                   Start Mercbot, and keep it running after this computer restarts",
      "  stop                    Stop Mercbot until the next mercbot start",
      "  status                  Say whether Mercbot is running and where: exit 0 running, 1 not answering, 3 stopped",
      "  open                    Open Mercbot in your browser with its key",
      "  new-key                 Give Mercbot a new key, which signs every browser out",
      "  backup [FILE]           Save the database, the data and the settings in one archive only you can read",
      "  restore FILE            Bring a backup back, keeping what was there beside it",
      "  upgrade RELEASE.tar.gz  Move to a new release of Mercbot, backing up first",
      "",
      "To begin: mercbot start, then mercbot open.",
      `Backups go in ${home}/backups, unless you name a FILE.`,
      `Mercbot lives in ${home}.`,
      ""
    ].join("\n"), asked);
  }
});

test("a command mercbot doesn't have is named on standard error, with the usage, and exits 2", async (context) => {
  const { mercbot } = await computer(context);
  const unknown = await mercbot(["launch"]);
  assert.deepEqual([unknown.status, unknown.stdout], [2, ""]);
  assert.equal(unknown.stderr, `mercbot has no command called "launch".\n${USAGE}\nSee what each one does with: mercbot --help\n`);
  // A word too short to tell what it meant gets no guess.
  assert.equal((await mercbot(["op"])).stderr, `mercbot has no command called "op".\n${USAGE}\nSee what each one does with: mercbot --help\n`);
  const none = await mercbot([]);
  assert.deepEqual([none.status, none.stdout], [2, ""]);
  assert.equal(none.stderr, `${USAGE}\nSee what each one does with: mercbot --help\n`);
});

test("a mistyped command is answered with the closest one mercbot has, and nothing runs", async (context) => {
  const { mercbot } = await computer(context);
  for (const [typed, meant] of [["strat", "start"], ["stauts", "status"], ["backups", "backup"], ["newkey", "new-key"], ["opne", "open"], ["upgarde", "upgrade"]]) {
    const mistyped = await mercbot([typed]);
    assert.deepEqual([mistyped.status, mistyped.stdout, mistyped.calls], [2, "", []], typed);
    assert.equal(mistyped.stderr, `mercbot has no command called "${typed}". Did you mean "mercbot ${meant}"?\n${USAGE}\nSee what each one does with: mercbot --help\n`, typed);
  }
});

test("restore and upgrade name a file that isn't there as missing, before anything changes", async (context) => {
  const { root, home, mercbot } = await computer(context);
  const missing = path.join(root, "mercbot-backup.tar.gz");
  const restore = await mercbot(["restore", missing]);
  assert.deepEqual([restore.status, restore.stderr, restore.calls], [1, `There's no backup at ${missing}.\n`, []]);
  const upgrade = await mercbot(["upgrade", missing]);
  assert.deepEqual([upgrade.status, upgrade.stderr, upgrade.calls], [1, `There's no release archive at ${missing}.\n`, []]);
  assert.equal((await mercbot(["restore"])).stderr, "Name the backup to bring back: mercbot restore FILE\n");
  assert.equal((await mercbot(["upgrade"])).stderr, "Name the new release's archive: mercbot upgrade mercbot-<version>.tar.gz\n");
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
});

test("an upgrade, a backup and a restore say each long step as it starts on standard error, keeping standard output for the result", async (context) => {
  const { root, home, mercbot, running } = await computer(context);
  running(true);
  const upgraded = await mercbot(["upgrade", await release(root, "0.2.0")]);
  assert.equal(upgraded.status, 0, upgraded.stderr);
  assert.equal(upgraded.stderr, [
    "Preparing Mercbot 0.2.0 beside 0.1.0, which runs on meanwhile. This takes a few minutes.",
    "Stopping Mercbot 0.1.0 to back it up and move it to 0.2.0.",
    "Backing up Mercbot's database, data and settings.",
    "Bringing the database up to date for Mercbot 0.2.0.",
    ""
  ].join("\n"));
  const backup = upgraded.stdout.match(/to go back to it, mercbot restore (\S+)\n/u)[1];

  const saved = await mercbot(["backup", path.join(home, "kept.tar.gz")]);
  assert.equal(saved.stderr, "Backing up Mercbot's database, data and settings.\n");

  const back = await mercbot(["restore", backup]);
  assert.equal(back.status, 0, back.stderr);
  assert.equal(back.stderr, [
    `Stopping Mercbot to bring back ${backup}.`,
    "Bringing the database up to date for Mercbot 0.1.0.",
    ""
  ].join("\n"));
});

test("start says once that it's waiting while Mercbot runs but doesn't answer yet", async (context) => {
  const { address, server, mercbot } = await computer(context);
  let checks = 0;
  server.healthy = false;
  // Mercbot answers its fourth health check.
  server.asked = () => {
    checks += 1;
    server.healthy = checks >= 4;
  };
  const started = await mercbot(["start"]);
  assert.equal(started.status, 0, started.stderr);
  assert.equal(checks, 4);
  assert.equal(started.stderr, `Waiting for Mercbot to answer at ${address}. It can take a minute.\n`);
  assert.equal(started.stdout, `Mercbot is running at ${address}. Open it with: mercbot open\n`);
});

test("an upgrade whose backup fails says the upgrade stopped before changing anything, and Mercbot runs on", async (context) => {
  const { root, home, mercbot, running } = await computer(context);
  running(true);
  const failed = await mercbot(["upgrade", await release(root, "0.2.0")], { DUMP_STATUS: "1" });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Mercbot couldn't save its database, so there's no backup\.\nThe upgrade to Mercbot 0\.2\.0 stopped there, before changing anything: Mercbot 0\.1\.0 runs on\.\n$/u);
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
  assert.equal(withoutWaiting(failed.calls).at(-1), ENABLE, "Mercbot started again");
  assert.ok(!failed.calls.some((call) => call.includes("db:migrate")), "nothing migrated");
});

test("a restore whose database can't be brought up to date says Mercbot wasn't started, what to do, and where what was there is kept", async (context) => {
  const { home, mercbot, running } = await computer(context);
  const archive = path.join(home, "kept.tar.gz");
  assert.equal((await mercbot(["backup", archive])).status, 0);
  writeFileSync(path.join(home, "data", "files", "notes.txt"), "changed later");
  running(true);
  const failed = await mercbot(["restore", archive], { MIGRATE_STATUS: "1" });
  assert.equal(failed.status, 1);
  const [data] = readdirSync(home).filter((name) => name.startsWith("data.before-restore-"));
  const settings = `mercbot.env.before-restore-${data.slice("data.before-restore-".length)}`;
  assert.equal(failed.stderr, [
    `Stopping Mercbot to bring back ${archive}.`,
    "Bringing the database up to date for Mercbot 0.1.0.",
    "Mercbot 0.1.0 couldn't bring the restored database up to date, so Mercbot wasn't started.",
    `Once the reason above is fixed, bring the backup back again with: mercbot restore ${archive}`,
    `What was there before is kept as ${path.join(home, data)} and ${path.join(home, settings)}.`,
    ""
  ].join("\n"));
  assert.equal(readFileSync(path.join(home, data, "files", "notes.txt"), "utf8"), "changed later");
  assert.ok(!failed.calls.includes(ENABLE), "Mercbot isn't started on a database not brought up to date");
});

test("start waits three minutes on the computer's clock for Mercbot to answer, then says it hasn't and where to see why", async (context) => {
  const { state, address, server, mercbot } = await computer(context);
  writeFileSync(path.join(state, "clock"), "1000");
  let checks = 0;
  server.healthy = false;
  // Mercbot never answers; its first health check takes 177 seconds, and each wait after one a second (the sleep), so
  // the checks come at 177, 178, 179 and 180 seconds after the start.
  server.asked = () => {
    checks += 1;
    if (checks === 1) writeFileSync(path.join(state, "clock"), "1177");
  };
  const started = await mercbot(["start"]);
  assert.equal(started.status, 1);
  assert.equal(checks, 4, "it asks at 179 seconds, and stops at 180");
  assert.equal(started.stdout, "");
  assert.equal(started.stderr, [
    `Waiting for Mercbot to answer at ${address}. It can take a minute.`,
    `Mercbot hasn't answered at ${address} in three minutes. See why with: journalctl --user -u mercbot.service -n 50`,
    ""
  ].join("\n"));
});

test("start before Mercbot is installed says to run the installer, and touches nothing", async (context) => {
  const { home, mercbot } = await computer(context);
  rmSync(path.join(home, "current"));
  const refused = await mercbot(["start"]);
  assert.deepEqual([refused.status, refused.stdout, refused.calls], [1, "", []]);
  assert.equal(refused.stderr, `Mercbot isn't installed in ${home}. Run Mercbot's installer.\n`);
});

test("an upgrade whose release can't be prepared or built says so, and stops nothing: the copy runs on", async (context) => {
  const { root, home, mercbot, running } = await computer(context);
  running(true);
  const next = path.join(home, "releases", "0.2.0");
  for (const [failing, calls] of [
    [{ PREPARE_STATUS: "1" }, [`npm run --silent deploy:prepare in ${next}`]],
    [{ BUILD_STATUS: "1" }, [`npm run --silent deploy:prepare in ${next}`, `npm run --silent build in ${next}`]]
  ]) {
    const failed = await mercbot(["upgrade", await release(root, "0.2.0")], failing);
    assert.deepEqual([failed.status, failed.stdout, failed.calls], [1, "", calls], Object.keys(failing)[0]);
    assert.equal(failed.stderr, [
      "Preparing Mercbot 0.2.0 beside 0.1.0, which runs on meanwhile. This takes a few minutes.",
      "Mercbot 0.2.0 couldn't be prepared; this copy still runs 0.1.0.",
      ""
    ].join("\n"), Object.keys(failing)[0]);
    assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
  }
});

test("an upgrade whose migration fails and whose backup can't be put back names the backup to restore, and starts nothing", async (context) => {
  const { root, home, mercbot, running } = await computer(context);
  running(true);
  const failed = await mercbot(["upgrade", await release(root, "0.2.0")], { MIGRATE_STATUS: "1", PSQL_STATUS: "2" });
  assert.equal(failed.status, 1);
  const [backup] = readdirSync(path.join(home, "backups"));
  assert.match(backup, /^mercbot-0\.1\.0-\d{8}-\d{6}\.tar\.gz$/u);
  assert.equal(failed.stdout, "");
  assert.equal(failed.stderr, [
    "Preparing Mercbot 0.2.0 beside 0.1.0, which runs on meanwhile. This takes a few minutes.",
    "Stopping Mercbot 0.1.0 to back it up and move it to 0.2.0.",
    "Backing up Mercbot's database, data and settings.",
    "Bringing the database up to date for Mercbot 0.2.0.",
    `Mercbot 0.2.0 couldn't migrate the database, nor put it back. Bring it back with: mercbot restore ${path.join(home, "backups", backup)}`,
    ""
  ].join("\n"));
  assert.equal(failed.calls.at(-1), "psql --quiet --no-psqlrc -v ON_ERROR_STOP=1 --single-transaction --file=-");
  assert.ok(!failed.calls.includes(ENABLE), "Mercbot isn't started on a database neither migrated nor put back");
  assert.equal(readlinkSync(path.join(home, "current")), "releases/0.1.0");
});
