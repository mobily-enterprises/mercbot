import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createFileMoves } from "../../packages/files/src/server/fileMoves.js";
import { createRemoteMounts } from "../../packages/files/src/server/remoteMounts.js";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// When rclone can't start (remoteMounts.js transfer), the run says so, with the real error and none of the storage's
// settings, and a move of a home's files (fileMoves.js) ends saying Mercbot couldn't start copying, not that the files
// where they are couldn't be read. A server with no rclone: an empty tools folder and an empty PATH.
const PASSWORD = "webdav-password-never-shown";

async function withoutRclone(context) {
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-no-rclone-"));
  const env = { PATH: empty, MERCBOT_TOOLS_DIR: empty, MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const mounts = createRemoteMounts({ env, dataDir: empty });
  const warnings = context.mock.method(console, "warn", () => {});
  context.after(async () => {
    await mounts.closeAll();
    await fs.rm(empty, { recursive: true, force: true });
  });
  const said = () => warnings.mock.calls.map((call) => call.arguments.join(" "));
  return { env, empty, mounts, said };
}

test("an rclone run that can't start answers and logs the error, and not started", async (context) => {
  const { mounts, said } = await withoutRclone(context);
  const ran = await mounts.transfer("7", ["size", "--json", "/nowhere"], {});
  assert.deepEqual(ran, { code: null, stdout: "", errors: ["spawn rclone ENOENT"], started: false });
  assert.deepEqual(said(), ["rclone couldn't start for a home's files. 7 spawn rclone ENOENT"]);
});

// An rclone that runs but can't obscure the password (its `obscure` fails, saying the password on its error output): the
// run goes no further, and neither its answer nor the log holds the password. Any other run of it is written down.
test("an rclone run whose storage's password can't be prepared answers not started, and shows no setting", async (context) => {
  const { empty, said } = await withoutRclone(context);
  const runs = path.join(empty, "runs");
  await fs.writeFile(path.join(empty, "rclone"), [
    "#!/bin/sh",
    "if [ \"$1\" = obscure ]; then read -r password; printf '%s\\n' \"$password\" >&2; exit 3; fi",
    `printf '%s\\n' "$*" >> '${runs}'`,
    ""
  ].join("\n"), { mode: 0o755 });
  const mounts = createRemoteMounts({ env: { PATH: empty, MERCBOT_TOOLS_DIR: empty, MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") }, dataDir: empty });
  context.after(() => mounts.closeAll());
  const webdav = { kind: "webdav", url: "https://dav.example.com", user: "pat", password: PASSWORD };
  const ran = await mounts.transfer("7", ["size", "--json", "dst:Mercbot"], { dst: webdav });
  assert.deepEqual(ran, { code: null, stdout: "", errors: ["rclone couldn't read the password."], started: false });
  assert.deepEqual(said(), ["rclone couldn't start for a home's files. 7 rclone couldn't read the password."]);
  assert.equal(await fs.readFile(runs, "utf8").catch(() => "none"), "none", "rclone ran nothing more");
});

// An rclone whose `obscure` exits at once, reading none of the password: the password, longer than a pipe holds, can't be
// written to it, and that refused write is the failed run's, answered as above, never an error the server doesn't catch.
test("an rclone run whose obscure exits before reading the password answers not started", async (context) => {
  const { empty, said } = await withoutRclone(context);
  await fs.writeFile(path.join(empty, "rclone"), ["#!/bin/sh", "exit 3", ""].join("\n"), { mode: 0o755 });
  const mounts = createRemoteMounts({ env: { PATH: empty, MERCBOT_TOOLS_DIR: empty, MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") }, dataDir: empty });
  context.after(() => mounts.closeAll());
  const webdav = { kind: "webdav", url: "https://dav.example.com", user: "pat", password: "p".repeat(1024 * 1024) };
  const ran = await mounts.transfer("7", ["size", "--json", "dst:Mercbot"], { dst: webdav });
  assert.deepEqual(ran, { code: null, stdout: "", errors: ["rclone couldn't read the password."], started: false });
  assert.deepEqual(said(), ["rclone couldn't start for a home's files. 7 rclone couldn't read the password."]);
});

/** file_storage's resource as fileMoves.js uses it, for one home's row. */
function fakeFileStorage() {
  let row = null;
  let ended;
  const done = new Promise((resolve) => (ended = resolve));
  const matches = (where) => row && Object.entries(where).every(([key, value]) => {
    if (key === "moveStatuses") return value.includes(row.moveStatus);
    if (key === "moveLeaseExpired") return row.moveClaim === null;
    return row[key] === value;
  });
  return {
    done,
    raw: (sql) => sql,
    withTransaction: (_options, work) => work({}),
    async createMany([created]) {
      row ??= { workspaceId: "7", moveClaim: null, moveStatus: null, ...created };
    },
    lockWhere: async (where) => (matches(where) ? [row] : []),
    async patchWhere(where, patch, { returning }) {
      if (!matches(where)) return returning === "count" ? 0 : [];
      Object.assign(row, patch);
      if (["done", "failed", "cancelled"].includes(row.moveStatus)) ended(row);
      return returning === "count" ? 1 : [row];
    },
    queryAll: async () => [row]
  };
}

test("a move whose rclone can't start ends saying Mercbot couldn't start copying, not that the files can't be read", async (context) => {
  const { env, empty, mounts } = await withoutRclone(context);
  const fileStorage = fakeFileStorage();
  const moves = createFileMoves({
    fileStorage,
    systemContext: () => ({ forWorkspace: () => ({}) }),
    env,
    store: { ownFolder: async () => path.join(empty, "own"), settle: async () => {}, removeOwnFolder: async () => {} },
    mounts,
    drive: {},
    runs: { runningBefore: async () => false },
    sealed: sealedValuesFor(env)
  });
  await moves.start("7", { kind: "webdav", url: "https://dav.example.com", user: "pat", password: PASSWORD }, { context: {} });
  const ended = await fileStorage.done;
  assert.equal(ended.moveStatus, "failed");
  assert.deepEqual([ended.move.error, ended.move.sourceUnreadable], [
    "Mercbot couldn't start copying this home's files. They're unchanged where they are; try again in a few minutes.", false
  ]);
  assert.equal(ended.kind, "mercbot", "the home stays on its storage");
});

// D-268: a server on a Unix socket binds no TCP port, so its rclone can't ask it for a Google Drive's keys: a move's run
// is handed its key in its environment, runs until just before that key runs out (`--max-duration`, ended softly),
// and runs again with a fresh key when it stopped there (rclone exits 10). A stand-in `rclone`, first on PATH, records
// what each run was given, and exits 10 the first time and 0 after (or as a test tells it: `steps`, its shell lines
// after the record, given the file that marks its first run done).
const NOW = Date.UTC(2027, 0, 4, 9, 0, 0);
const HOUR = 3600 * 1000;

const RAN_OUT_ONCE = (ran) => [`if [ -f '${ran}' ]; then exit 0; fi`, `: > '${ran}'`, "exit 10"];
// What rclone logs when Drive turns its key down.
const TURNED_DOWN = "printf '%s\\n' 'googleapi: Error 401: Request had invalid authentication credentials., authError' >&2";

async function socketServer(context, driveKey, steps = RAN_OUT_ONCE) {
  context.mock.timers.enable({ apis: ["Date"], now: NOW });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-rclone-stand-in-"));
  const ran = path.join(dir, "ran");
  const log = path.join(dir, "runs");
  await fs.writeFile(path.join(dir, "rclone"), [
    "#!/bin/sh",
    `printf '%s\\n' "$*" "$RCLONE_CONFIG_DST_TOKEN" "$RCLONE_CONFIG_DST_TOKEN_URL" >> '${log}'`,
    ...steps(ran),
    ""
  ].join("\n"), { mode: 0o755 });
  const env = { PATH: dir, MERCBOT_TOOLS_DIR: dir, MERCBOT_VAULT_KEY: randomBytes(32).toString("base64"), MERCBOT_LISTEN_SOCKET: "/run/mercbot/mercbot.sock" };
  const mounts = createRemoteMounts({ env, dataDir: dir, driveKey });
  mounts.listening("/run/mercbot/mercbot.sock");
  context.after(async () => {
    await mounts.closeAll();
    await fs.rm(dir, { recursive: true, force: true });
  });
  /** Each run's arguments, the key it was handed and its key address, in order. */
  const runs = async () => {
    const lines = (await fs.readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean);
    return Array.from({ length: lines.length / 3 }, (_, at) => ({ args: lines[at * 3], token: JSON.parse(lines[at * 3 + 1]), tokenUrl: lines[at * 3 + 2] }));
  };
  return { mounts, runs };
}

test("on a server listening on a Unix socket, a Drive move's run is handed its key and runs again with a fresh one when it stops before the key runs out", async (context) => {
  const asked = [];
  const { mounts, runs } = await socketServer(context, async (homeId, settings) => {
    asked.push([homeId, settings.folderId]);
    return { accessToken: `drive-key-${asked.length}`, expiresAt: NOW + HOUR };
  });
  const drive = { kind: "drive", accountId: "41", folderId: "folder-1" };
  const ran = await mounts.transfer("7", ["lsjson", "dst:Mercbot"], { dst: drive });
  assert.deepEqual(ran, { code: 0, stdout: "", errors: [], started: true });
  assert.deepEqual(asked, [["7", "folder-1"], ["7", "folder-1"]]);
  const flags = "--config /dev/null --use-json-log --stats 2s --stats-log-level NOTICE --max-duration 3550s --cutoff-mode soft";
  const expiry = new Date(NOW + HOUR).toISOString();
  assert.deepEqual(await runs(), [
    { args: `lsjson dst:Mercbot ${flags}`, token: { access_token: "drive-key-1", token_type: "Bearer", refresh_token: "", expiry }, tokenUrl: "http://127.0.0.1:1/" },
    { args: `lsjson dst:Mercbot ${flags}`, token: { access_token: "drive-key-2", token_type: "Bearer", refresh_token: "", expiry }, tokenUrl: "http://127.0.0.1:1/" }
  ]);
});

test("on a server listening on a Unix socket, a Drive move whose key is refused starts no rclone and answers the refusal's words", async (context) => {
  const { mounts, runs } = await socketServer(context, async () => {
    throw Object.assign(new Error("Pat's Google Drive needs signing in again."), { code: "files_storage_sign_in_again" });
  });
  const ran = await mounts.transfer("7", ["lsjson", "dst:Mercbot"], { dst: { kind: "drive", accountId: "41", folderId: "folder-1" } });
  assert.deepEqual(ran, { code: null, stdout: "", errors: ["Pat's Google Drive needs signing in again."], started: true });
  assert.deepEqual(await runs(), [], "no rclone was started");
});

/** The account's keys as connections.accessToken gives them: the same one, renewed when told Drive turned it down. */
function renewingKeys() {
  const renewals = [];
  let key = "drive-key-1";
  const driveKey = async (_homeId, _settings, why = {}) => {
    if (why.refused) {
      renewals.push(why.refused);
      key = `drive-key-${renewals.length + 1}`;
    }
    return { accessToken: key, expiresAt: NOW + HOUR };
  };
  return { renewals, driveKey };
}

test("on a server listening on a Unix socket, a Drive move whose key Drive turns down mid-run runs again with the renewed key", async (context) => {
  const { renewals, driveKey } = renewingKeys();
  const { mounts, runs } = await socketServer(context, driveKey, (ran) => [
    `if [ -f '${ran}' ]; then exit 0; fi`, `: > '${ran}'`, TURNED_DOWN, "exit 1"
  ]);
  const ran = await mounts.transfer("7", ["lsjson", "dst:Mercbot"], { dst: { kind: "drive", accountId: "41", folderId: "folder-1" } });
  assert.deepEqual(ran, { code: 0, stdout: "", errors: [], started: true });
  assert.deepEqual(renewals, ["drive-key-1"]);
  assert.deepEqual((await runs()).map(({ token }) => token.access_token), ["drive-key-1", "drive-key-2"]);
});

test("on a server listening on a Unix socket, a Drive move runs again at most 3 times when every renewed key is turned down too", async (context) => {
  const { renewals, driveKey } = renewingKeys();
  const { mounts, runs } = await socketServer(context, driveKey, () => [TURNED_DOWN, "exit 1"]);
  const ran = await mounts.transfer("7", ["lsjson", "dst:Mercbot"], { dst: { kind: "drive", accountId: "41", folderId: "folder-1" } });
  assert.deepEqual(ran, { code: 1, stdout: "", errors: [], started: true });
  assert.deepEqual((await runs()).map(({ token }) => token.access_token), ["drive-key-1", "drive-key-2", "drive-key-3", "drive-key-4"]);
  assert.deepEqual(renewals, ["drive-key-1", "drive-key-2", "drive-key-3"], "the last run's turned-down key isn't renewed: no run is left to use it");
});
