import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createRemoteMounts } from "../../packages/files/src/server/remoteMounts.js";
import { moduleClock } from "../support/moduleClock.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// A home's own storage is reached through an rclone of its own (remoteMounts.js folder, D-80): started on its first use,
// started again when the home's settings changed (the old one stopped first), and shared by uses that ask while it
// starts; one whose remote control never answers is killed, and the home told its storage couldn't be opened. A Google
// Drive can't be opened before the server listens, as its rclone asks the server for its keys. A stand-in `rclone`,
// first on PATH, answers `obscure` and serves its remote control on the socket it's given, noting each start and stop.
const MOUNTS = "packages/files/src/server/remoteMounts.js";

/**
 * A server's mounts with a stand-in rclone that answers (`serves`) or whose remote control never does: `events()` are
 * what each rclone noted, `{ pid, event, pass }` (pass: the password it was given, as `obscure` made it).
 */
async function withStandIn(context, { serves = true } = {}) {
  const dir = await tempFolder(context, "mercbot-own-storage-");
  const log = path.join(dir, "events");
  await fs.writeFile(path.join(dir, "rclone"), `#!${process.execPath}
const fs = require("node:fs");
const http = require("node:http");
const note = (event) => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, event, pass: process.env.RCLONE_CONFIG_PERSON_PASS }) + "\\n");
const [command, ...rest] = process.argv.slice(2);
if (command === "obscure") {
  let input = "";
  process.stdin.on("data", (chunk) => (input += chunk)).on("end", () => process.stdout.write("obscured:" + input + "\\n"));
} else if (command === "rcd") {
  note("start");
  process.on("SIGTERM", () => {
    note("stop");
    process.exit(0);
  });
  if (${serves}) {
    const socket = rest[rest.indexOf("--rc-addr") + 1].replace(/^unix:\\/\\//, "");
    http.createServer((request, response) => {
      request.resume();
      request.on("end", () => response.end(request.url === "/operations/list" ? '{"list":[]}' : "{}"));
    }).listen(socket);
  } else {
    setInterval(() => {}, 1 << 30);
  }
}
`, { mode: 0o755 });
  const env = { PATH: dir, MERCBOT_TOOLS_DIR: dir, MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const mounts = createRemoteMounts({ env, dataDir: dir, driveKey: async () => ({ accessToken: "stand-in", expiresAt: null }) });
  context.after(() => mounts.closeAll());
  const events = async () => (await fs.readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { mounts, events };
}

const webdav = (password) => ({ kind: "webdav", url: "https://dav.example.com/dav", user: "pat", password, vendor: "other" });

test("a home's storage asked for with changed settings stops its rclone, then starts one with the new settings", async (context) => {
  const { mounts, events } = await withStandIn(context);
  await mounts.folder("7", webdav("first-password"));
  await mounts.folder("7", webdav("second-password"));
  const noted = await events();
  assert.deepEqual(noted.map(({ event, pass }) => [event, pass]), [
    ["start", "obscured:first-password"],
    ["stop", "obscured:first-password"],
    ["start", "obscured:second-password"]
  ]);
  assert.equal(noted[1].pid, noted[0].pid, "the first rclone stopped");
  assert.notEqual(noted[2].pid, noted[0].pid);
});

test("a home's storage asked for again with the same settings uses the rclone it has", async (context) => {
  const { mounts, events } = await withStandIn(context);
  const first = await mounts.folder("7", webdav("first-password"));
  const again = await mounts.folder("7", webdav("first-password"));
  assert.equal(again.tree, first.tree);
  assert.deepEqual((await events()).map(({ event }) => event), ["start"]);
});

test("two uses of a home's storage asked for together share one rclone's start", async (context) => {
  const { mounts, events } = await withStandIn(context);
  const [one, two] = await Promise.all([mounts.folder("7", webdav("first-password")), mounts.folder("7", webdav("first-password"))]);
  assert.equal(one.tree, two.tree);
  assert.deepEqual((await events()).map(({ event }) => event), ["start"]);
});

// It's asked 100 times, 150 ms apart (15 s), on a clock the test moves.
test("a home's storage whose rclone never answers is refused as not opened now, and that rclone is killed", async (context) => {
  const { mounts, events } = await withStandIn(context, { serves: false });
  const clock = moduleClock(context, MOUNTS);
  const opening = mounts.folder("7", webdav("first-password"));
  const refused = assert.rejects(opening, { message: "Your storage couldn't be opened right now." });
  // The rclone is running before the clock moves: it notes its start as it begins.
  while (!(await events()).length) await new Promise((resolve) => setImmediate(resolve));
  for (let tries = 0; tries < 100; tries += 1) await clock.passTimeout(150);
  await refused;
  const [started] = await events();
  // Killed, it's gone once Node has heard it end, a moment after; the bound only catches one never killed.
  const alive = () => {
    try {
      process.kill(started.pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const giveUpAt = Date.now() + 10_000;
  while (alive() && Date.now() < giveUpAt) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(alive(), false, "the rclone that never answered was killed");
  assert.deepEqual((await events()).map(({ event }) => event), ["start"], "it was killed, not asked to stop");
});

test("a home's Google Drive asked for before the server listens is refused, starting nothing", async (context) => {
  const { mounts, events } = await withStandIn(context);
  await assert.rejects(mounts.folder("7", { kind: "drive", accountId: "41", folderId: "folder-1" }), { message: "This server isn't listening yet." });
  assert.deepEqual(await events(), []);
});
