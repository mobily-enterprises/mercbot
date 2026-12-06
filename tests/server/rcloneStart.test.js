import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createFileMoves } from "../../packages/files/src/server/fileMoves.js";
import { createRemoteMounts } from "../../packages/files/src/server/remoteMounts.js";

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

test("an rclone run whose storage's password can't be prepared answers not started, and shows no setting", async (context) => {
  const { mounts, said } = await withoutRclone(context);
  const webdav = { kind: "webdav", url: "https://dav.example.com", user: "pat", password: PASSWORD };
  const ran = await mounts.transfer("7", ["size", "--json", "dst:Mercbot"], { dst: webdav });
  assert.deepEqual(ran, { code: null, stdout: "", errors: ["spawn rclone ENOENT"], started: false });
  assert.deepEqual(said(), ["rclone couldn't start for a home's files. 7 spawn rclone ENOENT"]);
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
    runs: { runningBefore: async () => false }
  });
  await moves.start("7", { kind: "webdav", url: "https://dav.example.com", user: "pat", password: PASSWORD }, { context: {} });
  const ended = await fileStorage.done;
  assert.equal(ended.moveStatus, "failed");
  assert.deepEqual([ended.move.error, ended.move.sourceUnreadable], [
    "Mercbot couldn't start copying this home's files. They're unchanged where they are; try again in a few minutes.", false
  ]);
  assert.equal(ended.kind, "mercbot", "the home stays on its storage");
});

// D-268: a server on a Unix socket has no address its rclone could ask for a Google Drive's keys, so a Drive is refused
// there in words, its mount and a move's alike, and no rclone starts; listening on the socket itself goes on.
test("on a server listening on a Unix socket, a Google Drive is refused in words and no rclone starts", async (context) => {
  const { mounts, said } = await withoutRclone(context);
  mounts.listening("/run/mercbot/mercbot.sock");
  const refusal = {
    status: 503,
    code: "files_storage_drive_on_socket",
    message: "Google Drive storage can't be opened on this server: it listens on a Unix socket, and rclone asks it for Drive's keys over TCP."
  };
  const drive = { kind: "drive", folderId: "folder-1" };
  for (const attempt of [mounts.folder("7", drive), mounts.transfer("7", ["lsjson", "dst:Mercbot"], { dst: drive })]) {
    await assert.rejects(attempt, (error) => {
      assert.deepEqual({ status: error.status, code: error.code, message: error.message }, refusal);
      return true;
    });
  }
  assert.deepEqual(said(), [], "no rclone was started");
});
