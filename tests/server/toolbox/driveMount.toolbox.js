import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { driveStandIn } from "../../../packages/files/src/server/driveStorage.js";
import { answerDriveToken, registerDriveTokenRoute } from "../../../packages/files/src/server/driveTokenRoute.js";
import { createRemoteMounts } from "../../../packages/files/src/server/remoteMounts.js";
import { startFakeDrive } from "../../support/fakeDrive.mjs";
import { moduleClock } from "../../support/moduleClock.mjs";
import { testServerEnv } from "../../support/testEnv.mjs";
import { toolboxSkip } from "../../support/toolbox.mjs";

// A home's files kept in Google Drive (D-80), for real: rclone's Drive backend, driven through its remote control with
// no mount (D-91), against the stand-in Drive (tests/support/fakeDrive.mjs, reached through its proxy and test
// authority), asking this server's own route for each key. The home's folder here is a working copy: what's in Drive is
// pulled into it, and what's saved, renamed or deleted in it reaches the Drive folder (small files, and big ones in
// resumable chunks); while the account needs signing in again rclone is refused a key and the save waits here, and
// arrives once it's signed in. A key Drive turns down before it runs out (access removed in Google) is renewed at once,
// once, from what rclone says; until a renewal works or the account is signed in again, settling the home's saves
// doesn't wait for them. Needs the toolbox's rclone (npm run tools:install) and openssl.
const has = (command) => spawnSync("sh", ["-c", `command -v ${command}`]).status === 0;
const FOLDER = "application/vnd.google-apps.folder";

/** A Drive call on the stand-in's own address, with a key it handed out. */
async function driveCall(drive, route, init = {}) {
  const response = await fetch(`${drive.url}${route}`, {
    ...init,
    headers: { authorization: `Bearer ${drive.issue().access}`, ...init.headers }
  });
  return response.json();
}

/** Mercbot's folder in the stand-in Drive, as driveStorage.js makes it, and the settings a home keeps for it. */
async function mercbotFolder(drive) {
  const folder = await driveCall(drive, "/drive/v3/files?fields=id,name", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Mercbot – Test home", mimeType: FOLDER })
  });
  return { folder, settings: { kind: "drive", accountId: "41", userId: "7", label: "pat@example.com", folderId: folder.id, folderName: folder.name } };
}

/**
 * The stand-in Drive, this server's key route and the mounts, all closed after the test. `driveKey(drive, homeId,
 * settings, why)` stands for storageSettings.driveKey; `answers` are the key route's status codes, one per key rclone
 * asked for.
 */
async function mountedDrive(context, driveKey, { keySeconds } = {}) {
  const drive = await startFakeDrive();
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-drive-mount-"));
  const server = Fastify();
  const answers = [];
  server.addHook("onResponse", async (request, reply) => {
    if (request.url.startsWith("/api/files/drive-token")) answers.push(reply.statusCode);
  });
  const mounts = createRemoteMounts({
    // A test copy (APP_ENV=test, D-87): the stand-in Drive is reached only outside staging and production.
    env: {
      ...testServerEnv({ APP_ENV: "test" }),
      MERCBOT_TEST_GOOGLE_DRIVE_URL: drive.url,
      MERCBOT_TEST_GOOGLE_DRIVE_PROXY: drive.proxy,
      MERCBOT_TEST_GOOGLE_DRIVE_CA: drive.caFile
    },
    dataDir,
    driveKey: (...args) => driveKey(drive, ...args),
    keySeconds
  });
  await registerDriveTokenRoute(server, mounts);
  await server.listen({ host: "127.0.0.1", port: 0 });
  context.after(async () => {
    await mounts.closeAll();
    await server.close();
    await drive.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  mounts.listening(server.server.address());
  return { drive, server, mounts, answers };
}

const signInAgain = () => Object.assign(new Error("Sign in again."), { code: "files_storage_sign_in_again" });
const asKey = ({ access, expiresAt }) => ({ accessToken: access, expiresAt });

/** Waits until `check` holds, for at most `ms`. */
async function until(check, ms, why) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, why);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

test("the token route answers only this machine's own key requests, as a token endpoint does", async () => {
  const mounts = { token: async (key) => ({ access_token: `for-${key}`, token_type: "Bearer", expires_in: 300 }) };
  const form = { grant_type: "refresh_token", refresh_token: "mount-key" };
  const ask = (request) => answerDriveToken(mounts, { socket: { remoteAddress: "127.0.0.1", localAddress: "127.0.0.1" }, headers: {}, form, ...request });
  assert.deepEqual(await ask({}), { status: 200, body: { access_token: "for-mount-key", token_type: "Bearer", expires_in: 300 } });
  assert.equal((await ask({ socket: { remoteAddress: "10.1.2.3", localAddress: "10.1.2.3" } })).status, 200, "the server's own address");
  assert.deepEqual(await ask({ socket: { remoteAddress: "203.0.113.5", localAddress: "10.1.2.3" } }), { status: 403, body: { error: "access_denied" } });
  assert.equal((await ask({ headers: { "x-forwarded-for": "203.0.113.5" } })).status, 403, "came through the proxy");
  assert.equal((await ask({ headers: { forwarded: "for=203.0.113.5" } })).status, 403, "came through the proxy");
  assert.deepEqual(await ask({ form: { grant_type: "authorization_code", code: "x" } }), { status: 400, body: { error: "unsupported_grant_type" } });
});

// The app's own hooks finish a reply later (@fastify/cookie's onSend), and a route that sends without returning the
// reply is answered a second time: in a Test Preview each key rclone asked for logged a 500 and "Reply was already sent".
test("the token route answers each key request once, with the app's later-finishing hooks", async (context) => {
  const logged = [];
  const server = Fastify({ logger: { level: "warn", stream: { write: (line) => void logged.push(JSON.parse(line).msg) } } });
  context.after(() => server.server.listening && server.close());
  server.addHook("onSend", async (_request, _reply, payload) => {
    await new Promise((resolve) => setImmediate(resolve));
    return payload;
  });
  await registerDriveTokenRoute(server, { token: async (key) => ({ access_token: `for-${key}`, token_type: "Bearer", expires_in: 300 }) });
  // Over a real connection, as rclone asks: Fastify sends a second time only to a request with a socket.
  const origin = await server.listen({ host: "127.0.0.1", port: 0 });
  const answer = await fetch(`${origin}/api/files/drive-token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=refresh_token&refresh_token=mount-key"
  });
  assert.deepEqual([answer.status, await answer.json()], [200, { access_token: "for-mount-key", token_type: "Bearer", expires_in: 300 }]);
  await server.close();
  assert.deepEqual(logged, []);
});

test("the stand-in Drive, its proxy and its test authority are never used in staging or production", () => {
  const standIn = { MERCBOT_TEST_GOOGLE_DRIVE_URL: "http://127.0.0.1:9", MERCBOT_TEST_GOOGLE_DRIVE_PROXY: "http://127.0.0.1:8", MERCBOT_TEST_GOOGLE_DRIVE_CA: "/tmp/ca.pem", APP_ENV: "test" };
  assert.deepEqual(driveStandIn(standIn), { url: "http://127.0.0.1:9", proxy: "http://127.0.0.1:8", ca: "/tmp/ca.pem" });
  for (const where of ["staging", "production"]) assert.equal(driveStandIn({ ...standIn, APP_ENV: where }), null, where);
  assert.equal(driveStandIn({}), null);
});

const SKIP = toolboxSkip(["rclone"]) || (has("openssl") ? false : "openssl isn't installed, which the stand-in Drive's certificate needs");

test("a Google Drive folder is mounted: listed, saved to, read, renamed and deleted, and a refused key loses nothing", { skip: SKIP }, async (context) => {
  // The account's key, as driveStorage.js gives it: a short one, so rclone asks for each call; refused while the
  // account needs signing in again.
  let signedOut = false;
  const asked = [];
  const { drive, server, mounts, answers } = await mountedDrive(context, async (standIn, homeId, settings) => {
    asked.push([homeId, settings.accountId]);
    if (signedOut) throw signInAgain();
    return asKey(standIn.issue(2));
  });

  // An unknown mount's key is refused, through the real route and its form parser.
  const unknown = await server.inject({
    method: "POST",
    url: "/api/files/drive-token",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: "grant_type=refresh_token&refresh_token=nobody"
  });
  assert.deepEqual([unknown.statusCode, unknown.json(), unknown.headers["cache-control"]], [400, { error: "invalid_grant" }, "no-store"]);
  answers.length = 0;

  // Mercbot's folder in the person's Drive, with a file the person put there themselves.
  const { folder, settings } = await mercbotFolder(drive);
  const boundary = "mercbot-test";
  await driveCall(drive, "/upload/drive/v3/files?uploadType=multipart", {
    method: "POST",
    headers: { "content-type": `multipart/related; boundary=${boundary}` },
    body: [
      `--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify({ name: "from-pat.txt", parents: [folder.id] }),
      `--${boundary}`, "Content-Type: text/plain", "", "Pat wrote this in Drive.", `--${boundary}--`, ""
    ].join("\r\n")
  });

  const { dir, tree } = await mounts.folder("3", settings);
  assert.ok(existsSync(dir));
  await tree.pull("");
  assert.deepEqual(asked[0], ["3", "41"], "the mount asks for the home's account's key");

  // Listing and download: what the person put there.
  assert.deepEqual(await fs.readdir(dir), ["from-pat.txt"]);
  assert.equal(await fs.readFile(path.join(dir, "from-pat.txt"), "utf8"), "Pat wrote this in Drive.");

  // Upload: a small file in one request, a big one (over rclone's 8 MB chunk) in resumable chunks, in a folder.
  const big = Buffer.alloc(9 * 1024 * 1024, 7);
  await fs.writeFile(path.join(dir, "notes.txt"), "Saved by a bot.");
  await fs.mkdir(path.join(dir, "Reports"));
  await fs.writeFile(path.join(dir, "Reports", "big.bin"), big);
  await mounts.settle("3");
  assert.deepEqual(drive.childrenOf(folder.id), ["Reports", "from-pat.txt", "notes.txt"]);
  assert.equal(drive.named("notes.txt").data.toString("utf8"), "Saved by a bot.");
  assert.equal(drive.named("big.bin").parents[0], drive.named("Reports").id);
  assert.ok(drive.named("big.bin").data.equals(big), "the big file arrives whole");
  assert.ok(drive.requests.some((request) => request.endsWith("?uploadType=resumable")), "in resumable chunks");
  assert.deepEqual(new Set(answers), new Set([200]), "every key request was answered");

  // Rename, then delete: Drive keeps a deleted file in its bin.
  await fs.rename(path.join(dir, "notes.txt"), path.join(dir, "renamed.txt"));
  await mounts.settle("3");
  assert.equal(drive.named("notes.txt"), null);
  assert.equal(drive.named("renamed.txt").data.toString("utf8"), "Saved by a bot.");
  await fs.unlink(path.join(dir, "renamed.txt"));
  await until(() => drive.named("renamed.txt") === null, 5000, "the deleted file leaves the folder");
  assert.deepEqual(drive.childrenOf(folder.id), ["Reports", "from-pat.txt"]);

  // Signed out: rclone is refused a key, and the save waits on this server instead of being lost.
  signedOut = true;
  await fs.writeFile(path.join(dir, "while-signed-out.txt"), "Kept until signed in again.");
  await until(() => answers.includes(400), 10000, "rclone asked for a key and was refused");
  assert.equal(drive.named("while-signed-out.txt"), null);

  // Signed in again: the save arrives.
  signedOut = false;
  await until(() => drive.named("while-signed-out.txt") !== null, 25000, "the waiting save arrives once signed in again");
  assert.equal(drive.named("while-signed-out.txt").data.toString("utf8"), "Kept until signed in again.");
});

test("a key Drive turns down before it runs out is renewed at once, once; a refused renewal signs the mount out at once", { skip: SKIP }, async (context) => {
  // The account's hour-long key, as storageSettings.driveKey gives it, renewed when told which key Drive turned down.
  // Once `withdrawn` (access removed in Google), Google refuses that renewal, and the account is signed out.
  let key = null;
  let withdrawn = false;
  let signedOut = false;
  const renewals = [];
  const { drive, mounts, answers } = await mountedDrive(context, async (standIn, _homeId, _settings, why = {}) => {
    if (why.refused) {
      renewals.push(why.refused);
      if (withdrawn) {
        signedOut = true;
        throw signInAgain();
      }
      if (why.refused === key.accessToken) key = asKey(standIn.issue());
    }
    if (signedOut) throw signInAgain();
    key ||= asKey(standIn.issue());
    return key;
  }, { keySeconds: 2 });
  const { settings } = await mercbotFolder(drive);
  const { dir } = await mounts.folder("3", settings);
  await fs.writeFile(path.join(dir, "first.txt"), "Saved with the first key.");
  await mounts.settle("3");
  assert.ok(drive.named("first.txt"));
  const first = key.accessToken;

  // Drive turns down the key, which hasn't run out: rclone's log says so, and the mount asks for a new key at once,
  // once however often rclone is turned down; the save arrives with the new key.
  drive.expire(first);
  await fs.writeFile(path.join(dir, "second.txt"), "Saved once the key was renewed.");
  await until(() => renewals.length > 0, 10000, "the mount asked to renew the key Drive turned down");
  assert.equal(renewals[0], first);
  await until(() => drive.named("second.txt") !== null, 25000, "the save arrives with the new key");
  assert.deepEqual(renewals, [first], "renewed once");

  // Access removed: the new key is turned down too and Google refuses to renew it. The mount is refused its next key
  // at once (the home says "Sign in again"), and asks no more renewals; the saves wait on this server. rclone asks for
  // a waiting save's key only when it tries that save again, 2, 4 then 8 s later, so three saves give three refusals
  // in one try.
  withdrawn = true;
  const before = answers.length;
  drive.expire(key.accessToken);
  for (const name of ["third.txt", "fourth.txt", "fifth.txt"]) await fs.writeFile(path.join(dir, name), "Kept until signed in again.");
  await until(() => renewals.length === 2, 10000, "the mount asked to renew the second key");
  await mounts.refusal("3");
  await until(() => answers.slice(before).includes(400), 10000, "rclone is refused its next key");
  await until(() => answers.slice(before).filter((status) => status === 400).length >= 3, 15000, "rclone kept asking");
  assert.equal(renewals.length, 2, "no renewal once Google refused");
  assert.equal(drive.named("third.txt"), null);

  // Nothing arrives before the account is signed in again, so a reply or a shutdown doesn't wait for it.
  const settling = Date.now();
  await mounts.settle("3");
  assert.ok(Date.now() - settling < 5000, "settling doesn't wait for saves that can't arrive");
});

test("a renewal that fails for another reason isn't tried again at once", { skip: SKIP }, async (context) => {
  let key = null;
  const renewals = [];
  const { drive, mounts, answers } = await mountedDrive(context, async (standIn, _homeId, _settings, why = {}) => {
    if (why.refused) {
      renewals.push(why.refused);
      throw new Error("Google didn't answer.");
    }
    key ||= asKey(standIn.issue());
    return key;
  }, { keySeconds: 2 });
  const { settings } = await mercbotFolder(drive);
  const { dir } = await mounts.folder("3", settings);
  await fs.writeFile(path.join(dir, "first.txt"), "Saved.");
  await mounts.settle("3");

  // Google doesn't answer the renewal: rclone, turned down again and again, waits for the next try. rclone tries a
  // waiting save again 2, 4 then 8 s later, so four saves turn it down four times in one try.
  drive.expire(key.accessToken);
  for (const name of ["second.txt", "third.txt", "fourth.txt", "fifth.txt"]) await fs.writeFile(path.join(dir, name), "Waits.");
  await until(() => renewals.length === 1, 10000, "the mount asked to renew the key Drive turned down");
  const asked = answers.length;
  await until(() => answers.length > asked + 3, 15000, "rclone kept trying");
  assert.equal(renewals.length, 1, "not again before the wait is over");

  // Nothing arrives before a renewal works, so a reply or a shutdown doesn't wait for it.
  const settling = Date.now();
  await mounts.settle("3");
  assert.ok(Date.now() - settling < 5000, "settling doesn't wait for saves that can't arrive");
});

// D-268: a server listening on a Unix socket binds no TCP port, so there rclone asks no one for a key: the mount's rclone
// is handed the account's key in its environment, and in that key's last minute (as the account renews it) a new rclone
// with a fresh key takes its place, the old one finishing its calls first. Every CHECK_SECONDS the mount reads its key
// again, so it follows its account (signed out, signed in again, renewed by another server). The mount's clock is
// moved (moduleClock), never waited out; its rclone, a real process, gets real time to start in.
const CHECK_SECONDS = 240;
const LAST_MINUTE_MS = 50_000;

/** This process's child processes still running: the mount's rclones. */
const children = () => process.getActiveResourcesInfo().filter((kind) => kind === "ProcessWrap").length;

/**
 * Runs the mount's `work`, moving its clock past each short pause it takes on the way: while it waits for its rclone, a
 * real process, to start answering, that process gets real time to start in.
 */
async function moving(clock, work) {
  let done = false;
  const going = work.finally(() => (done = true));
  while (!done) {
    if (clock.timeouts()) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await clock.advance(150);
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return going;
}

/** Moves the clock in short steps until the mount's rclone was swapped: a second one started, and one is left. */
async function swapped(clock, rclones, why) {
  const deadline = Date.now() + 15_000;
  let second = false;
  while (!second || rclones() !== 1) {
    assert.ok(Date.now() < deadline, why);
    second ||= rclones() === 2;
    await new Promise((resolve) => setTimeout(resolve, 10));
    await clock.advance(150);
  }
}

/**
 * The stand-in Drive and the mounts of a server listening on a Unix socket, with no key route, all closed after the
 * test. `driveKey(drive, at, homeId, settings, why)` stands for storageSettings.driveKey, `at` the mount's moved time.
 */
async function socketDrive(context, driveKey) {
  const drive = await startFakeDrive();
  const base = children();
  const clock = moduleClock(context, "remoteMounts.js", { dates: true });
  const startedAt = Date.now();
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-drive-socket-"));
  const mounts = createRemoteMounts({
    env: {
      ...testServerEnv({ APP_ENV: "test" }),
      MERCBOT_LISTEN_SOCKET: "/run/mercbot/mercbot.sock",
      MERCBOT_TEST_GOOGLE_DRIVE_URL: drive.url,
      MERCBOT_TEST_GOOGLE_DRIVE_PROXY: drive.proxy,
      MERCBOT_TEST_GOOGLE_DRIVE_CA: drive.caFile
    },
    dataDir,
    driveKey: (...args) => driveKey(drive, startedAt + clock.now(), ...args)
  });
  mounts.listening("/run/mercbot/mercbot.sock");
  context.after(async () => {
    await moving(clock, mounts.closeAll());
    await drive.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const { folder, settings } = await mercbotFolder(drive);
  return {
    drive,
    clock,
    mounts,
    folder,
    open: () => moving(clock, mounts.folder("3", settings)),
    settle: () => moving(clock, mounts.settle("3")),
    rclones: () => children() - base
  };
}

/** The key each upload to the stand-in Drive came with, from the `from`th Drive call on. */
const uploadKeys = (drive, from = 0) => drive.keysUsed.slice(from).filter(({ request }) => request.startsWith("POST /upload/")).map(({ key }) => key);

test("on a server listening on a Unix socket, a Drive mount is listed, read and saved to with the key handed to its rclone, and nothing asks for a key", { skip: SKIP }, async (context) => {
  const asked = [];
  let key = null;
  const { drive, folder, open, settle } = await socketDrive(context, async (standIn, at, homeId, settings) => {
    asked.push([homeId, settings.accountId]);
    key ||= { accessToken: standIn.issue(7200).access, expiresAt: at + 3600_000 };
    return key;
  });
  drive.add({ name: "from-pat.txt", parents: [folder.id], data: "Pat wrote this in Drive." });
  const from = drive.keysUsed.length;

  const { dir, tree } = await open();
  await tree.pull("");
  assert.deepEqual(await fs.readdir(dir), ["from-pat.txt"]);
  assert.equal(await fs.readFile(path.join(dir, "from-pat.txt"), "utf8"), "Pat wrote this in Drive.");
  await fs.writeFile(path.join(dir, "notes.txt"), "Saved by a bot.");
  await settle();
  assert.equal(drive.named("notes.txt").data.toString("utf8"), "Saved by a bot.");

  assert.deepEqual(asked, [["3", "41"]], "the mount read the home's account's key once, as it started");
  assert.deepEqual(new Set(drive.keysUsed.slice(from).map((used) => used.key)), new Set([key.accessToken]), "every Drive call came with the key handed to rclone");
  assert.deepEqual(drive.requests.filter((request) => request.startsWith("POST /token")), [], "rclone asked no one for a key");
});

test("on a server listening on a Unix socket, in its key's last minute a Drive mount's rclone is swapped for one with a fresh key", { skip: SKIP }, async (context) => {
  // The account's key, renewed as connections.accessToken renews it: once it has under a minute left.
  const keys = [];
  const { drive, clock, open, settle, rclones } = await socketDrive(context, async (standIn, at) => {
    if (!keys.length || keys.at(-1).expiresAt - at < 60_000) keys.push({ accessToken: standIn.issue(7200).access, expiresAt: at + 200_000 });
    return keys.at(-1);
  });
  const { dir } = await open();
  await fs.writeFile(path.join(dir, "first.txt"), "Saved with the first key.");
  await settle();
  assert.deepEqual(uploadKeys(drive), [keys[0].accessToken]);

  await clock.advance(200_000 - LAST_MINUTE_MS - 1000);
  assert.equal(keys.length, 1, "short of its last minute, the key isn't renewed");
  assert.equal(rclones(), 1);
  await clock.advance(1000);
  await swapped(clock, rclones, "a new rclone took the old one's place, and the old one exited");
  assert.equal(keys.length, 2);

  const from = drive.keysUsed.length;
  await fs.writeFile(path.join(dir, "second.txt"), "Saved with the fresh key.");
  await settle();
  assert.equal(drive.named("second.txt").data.toString("utf8"), "Saved with the fresh key.");
  assert.deepEqual(uploadKeys(drive, from), [keys[1].accessToken]);
  assert.equal(rclones(), 1, "one rclone is left");
});

test("on a server listening on a Unix socket, a key Drive turns down is renewed and handed to a new rclone at once, and the save arrives", { skip: SKIP }, async (context) => {
  let key = null;
  const renewals = [];
  const { drive, open, settle, rclones } = await socketDrive(context, async (standIn, at, _homeId, _settings, why = {}) => {
    if (why.refused) {
      renewals.push(why.refused);
      key = { accessToken: standIn.issue(7200).access, expiresAt: at + 3600_000 };
    }
    key ||= { accessToken: standIn.issue(7200).access, expiresAt: at + 3600_000 };
    return key;
  });
  const { dir } = await open();
  await fs.writeFile(path.join(dir, "first.txt"), "Saved with the first key.");
  await settle();
  const first = key.accessToken;

  drive.expire(first);
  const from = drive.keysUsed.length;
  await fs.writeFile(path.join(dir, "second.txt"), "Saved once the key was renewed.");
  await settle();
  assert.deepEqual(renewals, [first], "renewed once");
  assert.equal(drive.named("second.txt").data.toString("utf8"), "Saved once the key was renewed.");
  assert.equal(uploadKeys(drive, from).at(-1), key.accessToken, "the save went with the renewed key");
  await until(() => rclones() === 1, 15_000, "the old rclone exits");
});

test("on a server listening on a Unix socket, a Drive mount signed out at a check keeps its saves here, and they arrive once it's signed in again", { skip: SKIP }, async (context) => {
  let key = null;
  let signedOut = false;
  const { drive, clock, mounts, open, settle, rclones } = await socketDrive(context, async (standIn, at) => {
    if (signedOut) throw signInAgain();
    key ||= { accessToken: standIn.issue(7200).access, expiresAt: at + 3600_000 };
    return key;
  });
  const { dir } = await open();
  await fs.writeFile(path.join(dir, "first.txt"), "Saved while signed in.");
  await settle();
  const first = key.accessToken;

  // Signed out: the next check hands the mount an rclone with no key, and a save waits here.
  signedOut = true;
  key = null;
  await clock.advance(CHECK_SECONDS * 1000);
  await swapped(clock, rclones, "the mount's rclone was swapped for one with no key");
  await fs.writeFile(path.join(dir, "while-signed-out.txt"), "Kept until signed in again.");
  let late = null;
  const settled = await Promise.race([
    mounts.settle("3").then(() => "settled"),
    new Promise((resolve) => (late = setTimeout(resolve, 5000, "still waiting")))
  ]).finally(() => clearTimeout(late));
  assert.equal(settled, "settled", "settling doesn't wait for saves that can't arrive");
  assert.equal(drive.named("while-signed-out.txt"), null);
  assert.equal(await fs.readFile(path.join(dir, "while-signed-out.txt"), "utf8"), "Kept until signed in again.");

  // Signed in again: the next check hands it the new key, and the waiting save goes with the next push.
  signedOut = false;
  await clock.advance(CHECK_SECONDS * 1000);
  await swapped(clock, rclones, "the mount's rclone was swapped for one with the new key");
  const from = drive.keysUsed.length;
  await settle();
  assert.equal(drive.named("while-signed-out.txt").data.toString("utf8"), "Kept until signed in again.");
  assert.notEqual(key.accessToken, first);
  assert.deepEqual(uploadKeys(drive, from), [key.accessToken]);
});
