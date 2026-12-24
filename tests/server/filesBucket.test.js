import assert from "node:assert/strict";
import fs, { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import test from "node:test";
import { missingKeyLines } from "../../packages/account/src/server/keys.js";
import { createRetention } from "../../packages/account/src/server/retention.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { PIECE_BYTES, SealError, newSealedKey, openSealedKey, openStream, sealStream, sealedSize } from "../../packages/files/src/server/filesCipher.js";
import { bucketId, createFilesVolume } from "../../packages/files/src/server/filesVolume.js";
import { S3Error, createS3Bucket, s3Settings } from "../../packages/files/src/server/s3Bucket.js";
import { createShell } from "../../packages/files/src/server/shell.js";
import { PULL_FRESH_MS } from "../../packages/files/src/server/syncedTree.js";
import { startS3Bucket } from "../support/s3Bucket.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// Bots' files in an S3 bucket (D-91), with no FUSE: each server works on a copy of what it uses in its files folder,
// pulled from the bucket before it's read and pushed once it's settled, every file sealed with a key only the
// passphrase opens. The bucket is a stand-in (tests/support/s3Bucket.mjs) reached path-style at its own endpoint, as
// Garage and MinIO are, and checking every request's signature.
// Chat `chatId` in home `homeId`, a Public one, with bot `botId` at work there, as a store's placeFor makes it; that
// needs none of a store's folders.
const places = fileStoreIn(os.tmpdir());
const at = (homeId, chatId, botId) => places.placeFor({ homeId, chatId, chatKind: "public", botId });

/**
 * What one test's servers share, the test's own: a clock, and the database's files_keys. Another server sees a change
 * at its next pull, which comes once its last is PULL_FRESH_MS old (syncedTree.js): the test moves the clock on by that
 * much (nextPull), in place of waiting it out. files_keys is kept as databaseFilesKeys keeps it: the first record
 * offered for a bucket is kept, every offer answers it, and each offer's bucket is in `offered`
 * (tests/server/filesKeys.integration.test.js keeps them in PostgreSQL).
 */
const shares = new WeakMap();
function sharedBy(context) {
  if (!shares.has(context)) {
    const kept = new Map();
    const offered = [];
    const keys = Object.freeze({
      async keep(bucket, record) {
        offered.push(bucket);
        if (!kept.has(bucket)) kept.set(bucket, record);
        return kept.get(bucket);
      }
    });
    shares.set(context, { clockMs: Date.now(), kept, offered, keys });
  }
  return shares.get(context);
}
const nextPull = (context) => {
  sharedBy(context).clockMs += PULL_FRESH_MS;
};

/** One server on the bucket: its files folder, volume and store, stopped after the test. */
async function server(context, s3, { env = {}, folder = null } = {}) {
  const dir = folder ?? await mkdtemp(path.join(os.tmpdir(), "mercbot-bucket-"));
  const logs = [];
  const serverEnv = { ...s3.env, MERCBOT_FILES_DIR: dir, ...env };
  const shared = sharedBy(context);
  const volume = createFilesVolume({ env: serverEnv, folder: dir, keys: shared.keys, log: (line) => logs.push(line), now: () => shared.clockMs });
  const store = createFileStore({ root: dir, fallback: dir, volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  context.after(async () => {
    await volume.stop();
    if (!folder) await rm(dir, { recursive: true, force: true });
  });
  return { dir, env: serverEnv, volume, store, logs };
}

const seal = (key, data, chunk = data.length || 1) => {
  const pieces = [];
  for (let index = 0; index < data.length; index += chunk) pieces.push(data.subarray(index, index + chunk));
  return buffer(Readable.from(pieces).pipe(sealStream(key)));
};
const open = (key, sealed) => buffer(Readable.from([sealed]).pipe(openStream(key)));

test("files are sealed before they reach the bucket, and only the files key opens them, whole and unchanged", async () => {
  const { key, record } = await newSealedKey("correct horse");
  assert.ok((await openSealedKey("correct horse", record)).equals(key));
  await assert.rejects(openSealedKey("wrong horse", record), (error) => error instanceof SealError && error.message === "MERCBOT_FILES_PASSPHRASE doesn't open the files bucket's key.");
  assert.doesNotMatch(record, new RegExp(key.toString("base64").replace(/[+/=]/gu, "."), "u"), "the record never holds the key itself");

  for (const size of [0, 1, PIECE_BYTES - 1, PIECE_BYTES, PIECE_BYTES + 1, 3 * PIECE_BYTES + 5]) {
    const data = Buffer.alloc(size, 0).map((_, index) => (index * 7) % 251);
    const sealed = await seal(key, data, 1000);
    assert.equal(sealed.length, sealedSize(size), `${size} bytes sealed`);
    assert.ok(sealed.subarray(0, 4).equals(Buffer.from("MBF1")));
    assert.ok((await open(key, sealed)).equals(data), `${size} bytes opened`);
  }
  const data = Buffer.alloc(3 * PIECE_BYTES + 5, 9);
  const sealed = await seal(key, data);
  const piece = PIECE_BYTES + 16;
  const changed = Buffer.from(sealed);
  changed[20 + piece + 100] ^= 1;
  const broken = {
    "a changed byte": changed,
    "the end cut off": sealed.subarray(0, sealed.length - 10),
    "the last piece dropped": sealed.subarray(0, 20 + 3 * piece),
    "a piece dropped": Buffer.concat([sealed.subarray(0, 20 + piece), sealed.subarray(20 + 2 * piece)]),
    "pieces swapped": Buffer.concat([sealed.subarray(0, 20), sealed.subarray(20 + piece, 20 + 2 * piece), sealed.subarray(20, 20 + piece), sealed.subarray(20 + 2 * piece)]),
    "not a sealed file": Buffer.from("plain text, never sealed")
  };
  for (const [why, bytes] of Object.entries(broken)) await assert.rejects(open(key, bytes), SealError, why);
  await assert.rejects(open((await newSealedKey("other")).key, sealed), SealError, "another key");
});

test("the bucket is reached path-style at its own endpoint, as Garage and MinIO are, under its prefix, with any key's name", async (context) => {
  const s3 = await startS3Bucket(context, { pageSize: 2 });
  const settings = s3Settings({ ...s3.env, MERCBOT_FILES_S3_ENDPOINT: `${s3.endpoint}//`, MERCBOT_FILES_S3_PREFIX: "tenant/one" });
  assert.deepEqual([settings.endpoint, settings.prefix, settings.missing], [s3.endpoint, "tenant/one/", []]);
  const bucket = createS3Bucket(settings);
  context.after(() => bucket.close());
  const names = ["plain.txt", "with space.txt", "plus+sign.txt", "percent%20.txt", "hash#and?query=1&x.txt", "ünïcødé/文件.txt", "(parens) 'quotes'!*~.txt", "deep/a/b/c.txt"];
  for (const name of names) assert.match(await bucket.write(name, Buffer.from(`body of ${name}`)), /^"[0-9a-f]{32}"$/u, name);
  for (const name of names) assert.equal((await bucket.read(name)).toString(), `body of ${name}`, name);
  assert.deepEqual([...s3.objects.keys()].sort(), names.map((name) => `tenant/one/${name}`).sort(), "every key under the prefix");

  // Listed in pages (two keys a page here, a thousand on S3), each key as written, with its size, ETag and time.
  const before = s3.requests.length;
  const listed = await bucket.list("");
  assert.deepEqual(listed.map((object) => object.key), [...names].sort());
  assert.ok(listed.every((object) => object.size === Buffer.byteLength(`body of ${object.key}`) && /^"[0-9a-f]{32}"$/u.test(object.etag) && object.modified > 0));
  const pages = s3.requests.slice(before);
  assert.equal(pages.length, 4);
  assert.ok(pages.slice(1).every((request) => request.path.includes("continuation-token=")));
  assert.deepEqual((await bucket.list("deep/")).map((object) => object.key), ["deep/a/b/c.txt"]);

  // Path-style: every request is <endpoint>/<bucket>/<key>, signed for the bucket's region.
  assert.ok(s3.requests.every((request) => request.path.startsWith("/mercbot-files/") || request.path.startsWith("/mercbot-files?")));
  assert.ok(s3.requests.every((request) => request.headers.host === new URL(s3.endpoint).host && request.status < 300));
  assert.match(s3.requests[0].headers.authorization, /^AWS4-HMAC-SHA256 Credential=GKtest\/\d{8}\/garage\/s3\/aws4_request, /u);

  await bucket.remove("plain.txt");
  await bucket.remove("plain.txt");
  assert.equal(await bucket.read("plain.txt"), null);
  s3.failNext(1);
  await assert.rejects(bucket.read("deep/a/b/c.txt"), (error) => error instanceof S3Error && error.status === 503 && error.code === "SlowDown");
  const wrong = createS3Bucket({ ...settings, secretAccessKey: "not it" });
  context.after(() => wrong.close());
  await assert.rejects(wrong.read("deep/a/b/c.txt"), (error) => error instanceof S3Error && error.status === 403 && error.code === "SignatureDoesNotMatch");
});

// S3's DeleteObjects answers 200 with an <Error> for each key it wouldn't remove (one the keys may not delete): the
// removal fails, naming the key as Mercbot knows it (without the prefix) and why; the request's other keys are gone.
test("a key the bucket won't remove fails a removal of many, naming the key and why", async (context) => {
  const s3 = await startS3Bucket(context);
  const bucket = createS3Bucket(s3Settings({ ...s3.env, MERCBOT_FILES_S3_PREFIX: "tenant" }));
  context.after(() => bucket.close());
  for (const name of ["a.txt", "b.txt", "c.txt"]) await bucket.write(name, Buffer.from(name));
  s3.refuseRemoving(["tenant/b.txt"]);
  await assert.rejects(bucket.removeMany(["a.txt", "b.txt", "c.txt"]), (error) =>
    error instanceof S3Error && error.code === "AccessDenied" && error.message === "The files bucket didn't remove b.txt: AccessDenied Access Denied");
  assert.deepEqual([...s3.objects.keys()], ["tenant/b.txt"]);
});

// A store without S3's batch delete answers DeleteObjects 501 NotImplemented, whatever it carries.
test("a store without the batch delete has many files removed one request a key", async (context) => {
  const s3 = await startS3Bucket(context, { oldDeletes: "none" });
  const bucket = createS3Bucket(s3Settings(s3.env));
  context.after(() => bucket.close());
  for (const name of ["a.txt", "b.txt", "c.txt", "d.txt"]) await bucket.write(name, Buffer.from(name));
  const before = s3.requests.length;
  await bucket.removeMany(["a.txt", "b.txt", "c.txt"]);
  assert.deepEqual(s3.requests.slice(before).map((one) => [one.method, one.status]), [["POST", 501], ["DELETE", 204], ["DELETE", 204], ["DELETE", 204]]);
  assert.deepEqual([...s3.objects.keys()], ["d.txt"]);
});

// A listing's XML is read with one pattern for each tag it names, made once: never one per tag per object listed (a
// sweep of the runs or a pull of a big folder reads thousands).
test("reading a bucket listing makes no pattern for each object listed: none at 3 objects as at 300", async (context) => {
  const s3 = await startS3Bucket(context);
  const bucket = createS3Bucket(s3Settings(s3.env));
  context.after(() => bucket.close());
  const Real = globalThis.RegExp;
  /** The tag patterns (`<Key>…</Key>`) made while `under` is listed. */
  const madeWhile = async (under) => {
    let made = 0;
    globalThis.RegExp = new Proxy(Real, {
      construct(target, args) {
        if (/^<\w+>/u.test(String(args[0]))) made += 1;
        return Reflect.construct(target, args);
      }
    });
    try {
      await bucket.list(under);
    } finally {
      globalThis.RegExp = Real;
    }
    return made;
  };
  for (let at = 0; at < 300; at += 1) await bucket.write(`many/${at}.txt`, Buffer.from("x"));
  for (let at = 0; at < 3; at += 1) await bucket.write(`few/${at}.txt`, Buffer.from("x"));
  await madeWhile("few/");
  assert.equal((await bucket.list("many/")).length, 300);
  assert.deepEqual([await madeWhile("few/"), await madeWhile("many/")], [0, 0]);
});

test("the bucket's settings come from the environment, naming each that's missing, never a value", () => {
  assert.equal(s3Settings({}), null);
  const aws = s3Settings({ MERCBOT_FILES_S3_BUCKET: "b", MERCBOT_FILES_S3_REGION: "eu-west-1", MERCBOT_FILES_S3_ACCESS_KEY_ID: "id", MERCBOT_FILES_S3_SECRET_ACCESS_KEY: "secret" });
  assert.deepEqual([aws.endpoint, aws.prefix, aws.missing], ["https://s3.eu-west-1.amazonaws.com", "", []]);
  assert.deepEqual(s3Settings({ MERCBOT_FILES_S3_BUCKET: "b", MERCBOT_FILES_S3_ACCESS_KEY_ID: "id" }).missing, [
    "MERCBOT_FILES_S3_REGION", "MERCBOT_FILES_S3_SECRET_ACCESS_KEY"
  ]);
  assert.deepEqual(s3Settings({ ...aws, MERCBOT_FILES_S3_BUCKET: "b", MERCBOT_FILES_S3_REGION: "r", MERCBOT_FILES_S3_ACCESS_KEY_ID: "i", MERCBOT_FILES_S3_SECRET_ACCESS_KEY: "s", MERCBOT_FILES_S3_PREFIX: "../up" }).missing, [
    "MERCBOT_FILES_S3_PREFIX (letters, digits, dots, hyphens and underscores, in folders, never \".\" or \"..\")"
  ]);
});

test("without every bucket setting files stay in the files folder, the bucket is never asked, and the start says what's missing", async (context) => {
  const s3 = await startS3Bucket(context);
  const dir = await tempFolder(context, "mercbot-bucket-");
  const { keys } = sharedBy(context);
  for (const name of Object.keys(s3.env)) {
    const env = { ...s3.env, [name]: "" };
    if (name === "MERCBOT_FILES_S3_ENDPOINT") continue;
    assert.equal(createFilesVolume({ env, folder: dir, keys }).kind, "folder", name);
    assert.deepEqual(missingKeyLines(env).filter((line) => line.includes("Bots' file storage")), [
      `${name} isn't set, so this is off: Bots' file storage. Files stay in a folder on this machine, which only suits a single server.`
    ], name);
  }
  assert.equal(createFilesVolume({ env: { ...s3.env, MERCBOT_FILES_S3_ENDPOINT: "" }, folder: dir, keys }).kind, "bucket", "the endpoint is AWS's by default");
  assert.deepEqual(s3.requests, []);
});

test("two servers on one bucket see each other's files once they're settled, and the bucket holds none readable", async (context) => {
  const s3 = await startS3Bucket(context);
  const [one, two] = [await server(context, s3), await server(context, s3)];
  const text = "Quarterly report: confidential figures.";

  // Written on one server, settled (a reply's end, D-19): the other finds it, whole.
  const { chat } = await one.store.prepare(at(3, 12, 7));
  await writeFile(path.join(chat, "report.txt"), text);
  await mkdir(path.join(chat, "Drafts"));
  await one.store.settle(3);
  assert.deepEqual((await two.store.list(at(3, 12, 7))).chat.map((file) => file.path), ["/files/chat/report.txt"]);
  assert.equal(await readFile((await two.store.existingFile(at(3, 12, 7), "/files/chat/report.txt")).real, "utf8"), text);
  assert.deepEqual((await two.store.listFolder(at(3, 12, 7), "/files/chat")).entries.map((entry) => entry.path), ["/files/chat/Drafts", "/files/chat/report.txt"]);
  const sealed = [...s3.objects].filter(([key]) => !key.endsWith("/") && key !== ".mercbot-files");
  assert.deepEqual(sealed.map(([key]) => key), ["homes/3/chats/12/report.txt"]);
  assert.ok(sealed.every(([, object]) => object.body.subarray(0, 4).toString() === "MBF1" && !object.body.includes(text)));

  // A chat's files stay its own, and another home's stay its own.
  assert.deepEqual((await two.store.list(at(3, 13, 7))).chat, []);
  await assert.rejects(two.store.existingFile(at(3, 13, 7), "/files/chat/report.txt"), /isn't there/);
  assert.deepEqual((await two.store.list(at(4, 12, 7))).chat, []);

  // Moved, made and removed on the second: the first sees it at its next pull.
  await two.store.move(at(3, 12, 7), "/files/chat/report.txt", "/files/shared/Team/report.txt");
  await two.store.makeFolder(two.store.homePlace(3), "/files/shared/Archive");
  await two.store.remove(at(3, 12, 7), "/files/chat/Drafts");
  await two.store.settle(3);
  nextPull(context);
  assert.deepEqual((await one.store.list(at(3, 13, 8))).shared.map((file) => file.path), ["/files/shared/Team/report.txt"]);
  assert.deepEqual((await one.store.list(at(3, 12, 7))).chat, []);
  assert.deepEqual((await one.store.listFolder(one.store.homePlace(3), "/files/shared")).entries.map((entry) => entry.path), ["/files/shared/Archive", "/files/shared/Team"]);
  assert.deepEqual((await one.store.listFolder(at(3, 12, 7), "/files/chat")).entries, []);
  await one.store.remove(one.store.homePlace(3), "/files/shared/Team/report.txt");
  await one.store.settle(3);
  nextPull(context);
  await assert.rejects(two.store.existingFile(at(3, 12, 7), "/files/shared/Team/report.txt"), /isn't there/);
  assert.ok(![...s3.objects.keys()].some((key) => key.endsWith("report.txt")));

  // A deleted chat's folder goes from the bucket, and the other server finds none of its files at its next pull;
  // another chat's stay.
  const { chat: other } = await one.store.prepare(at(3, 13, 7));
  await writeFile(path.join(other, "minutes.txt"), "kept");
  await writeFile(path.join(chat, "plan.txt"), "goes");
  await one.store.settle(3);
  await two.store.removeChatFolder(3, 12);
  assert.ok(![...s3.objects.keys()].some((key) => key.startsWith("homes/3/chats/12/")));
  nextPull(context);
  assert.deepEqual((await one.store.list(at(3, 12, 7))).chat, []);
  assert.deepEqual((await one.store.list(at(3, 13, 7))).chat.map((file) => file.path), ["/files/chat/minutes.txt"]);
});

// Changes made here that nothing settled (a command's files, a desktop app's) reach the bucket by the server's own push,
// every 5 seconds (D-19). It sends the areas (a home, a computer, a chat's runs) whose files changed here, as the
// working copy's watch tells it, never a walk of the whole working copy on every tick; a full walk every 5 minutes is
// the backstop for a change the watch didn't tell.
test("the bucket's push sends the areas changed here, looking at nothing while nothing changed; a whole walk every 5 minutes is its backstop", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const s3 = await startS3Bucket(context);
  const one = await server(context, s3);
  // A working copy with three homes of 40 files each, all in the bucket.
  for (const homeId of [3, 4, 5]) {
    const { shared } = await one.store.prepare(at(homeId, 12, 7));
    for (let file = 0; file < 40; file += 1) await writeFile(path.join(shared, `f${file}.txt`), "x");
    await one.store.settle(homeId);
  }
  one.volume.startSyncing();
  /**
   * One tick of the push, run until its work has ended: no look at the working copy and no request to the bucket open,
   * and none started, for 50 turns of the event loop. The files and folders it looked at, by home.
   */
  const tick = async (ms = 5000) => {
    let pending = 0;
    /** `name` of fs, counted while each call is open: a slow one (a busy machine's thread pool) isn't the push's end. */
    const watched = (name) => {
      const original = fs[name];
      return context.mock.method(fs, name, async (...args) => {
        pending += 1;
        try {
          return await original.apply(fs, args);
        } finally {
          pending -= 1;
        }
      });
    };
    const lstat = watched("lstat");
    const readdirCalls = watched("readdir");
    // A file is sent as opened through its folder opened (syncedTree.js push): each folder's opening is a look at it.
    const opens = watched("open");
    try {
      // The servers' shared clock moves with the timers.
      sharedBy(context).clockMs += ms;
      context.mock.timers.tick(ms);
      let seen = "";
      // Turns spent waiting on open work aren't counted against the 5,000 (the file's own bound catches a hang).
      for (let round = 0, quiet = 0; round < 5000 && quiet < 50;) {
        await new Promise(setImmediate);
        const busy = pending > 0 || s3.openNow() > 0;
        if (!busy) round += 1;
        const now = `${lstat.mock.callCount() + readdirCalls.mock.callCount() + opens.mock.callCount()}/${s3.requests.length}`;
        quiet = !busy && now === seen ? quiet + 1 : 0;
        seen = now;
      }
    } finally {
      lstat.mock.restore();
      readdirCalls.mock.restore();
      opens.mock.restore();
    }
    const homes = {};
    for (const call of [...lstat.mock.calls, ...readdirCalls.mock.calls, ...opens.mock.calls]) {
      const home = /[/\\]homes[/\\](\d+)/u.exec(String(call.arguments[0]))?.[1];
      if (home) homes[home] = (homes[home] ?? 0) + 1;
    }
    return homes;
  };
  const add = (into, homes) => {
    for (const [home, count] of Object.entries(homes)) into[home] = (into[home] ?? 0) + count;
  };
  await tick(); // its first push sends whatever was there before it watched
  const idle = await tick();
  context.diagnostic(`an idle tick looked at ${JSON.stringify(idle)}`);
  assert.deepEqual(idle, {}, "an idle tick looks at none of the working copy");

  // A command writes a file in home 4's folder: the next tick sends it, looking at home 4's alone.
  const { shared } = await one.store.prepare(at(4, 12, 7));
  await writeFile(path.join(shared, "written.txt"), "by a command");
  let looked = {};
  for (let round = 0; round < 200 && !s3.objects.has("homes/4/shared/written.txt"); round += 1) add(looked, await tick());
  assert.ok(s3.objects.has("homes/4/shared/written.txt"), "the change reached the bucket");
  assert.deepEqual(Object.keys(looked), ["4"], "only home 4's folder was looked at");

  // Five minutes on, the whole working copy is walked once, whatever the watch told.
  looked = {};
  for (let second = 0; second < 300; second += 5) add(looked, await tick());
  context.diagnostic(`five minutes looked at ${JSON.stringify(looked)}`);
  // One walk of each home: its 40 files (home 4's 41) and its folders, once; a second walk would double each.
  assert.deepEqual(looked, { 3: 49, 4: 50, 5: 49 }, "the backstop walked every home, once in those five minutes");
});

// A new server's files folder may not exist yet when it starts pushing (a fresh data folder, one moved aside): it's made
// then, and watched, so the push sends only what changed, never all of it every tick for want of a watch.
test("a files folder that doesn't exist yet is made and watched when the push starts, never left to a whole push every tick", async (context) => {
  const s3 = await startS3Bucket(context);
  const parent = await mkdtemp(path.join(os.tmpdir(), "mercbot-bucket-new-"));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const folder = path.join(parent, "data", "files");
  const one = await server(context, s3, { folder });
  one.volume.startSyncing();
  assert.deepEqual(one.logs.filter((line) => /watch/u.test(line)), [], "no fallback for want of a watch");
  assert.ok((await stat(folder)).isDirectory(), "the folder was made");
});

test("a file another server settled a moment ago is found at once, without waiting for the next pull", async (context) => {
  const s3 = await startS3Bucket(context);
  const [one, two] = [await server(context, s3), await server(context, s3)];
  assert.deepEqual((await two.store.list(at(3, 12, 7))).shared, []);
  const { shared } = await one.store.prepare(at(3, 12, 7));
  await writeFile(path.join(shared, "new.txt"), "just made");
  await one.store.settle(3);
  assert.equal(await readFile((await two.store.existingFile(at(3, 12, 7), "/files/shared/new.txt")).real, "utf8"), "just made");
});

test("a change made here and not yet sent wins over the bucket's, and goes when it's sent; a stopping server sends what's left", async (context) => {
  const s3 = await startS3Bucket(context);
  const [one, two] = [await server(context, s3), await server(context, s3)];
  const { shared } = await one.store.prepare(at(3, 12, 7));
  await writeFile(path.join(shared, "plan.txt"), "first");
  await one.store.settle(3);
  const theirs = path.join((await two.store.prepare(at(3, 12, 7))).shared, "plan.txt");
  assert.equal(await readFile(theirs, "utf8"), "first");

  await writeFile(theirs, "changed on two");
  await writeFile(path.join(shared, "plan.txt"), "changed on one, sent first");
  await one.store.settle(3);
  nextPull(context);
  await two.store.list(at(3, 12, 7));
  assert.equal(await readFile(theirs, "utf8"), "changed on two", "kept until it's sent");
  await two.store.settle(3);
  nextPull(context);
  await one.store.list(at(3, 12, 7));
  assert.equal(await readFile(path.join(shared, "plan.txt"), "utf8"), "changed on two", "then everyone's");

  // Written and never settled: the server sends it as it stops (D-19).
  await writeFile(theirs, "written as the server stopped");
  await two.volume.stop();
  nextPull(context);
  await one.store.list(at(3, 12, 7));
  assert.equal(await readFile(path.join(shared, "plan.txt"), "utf8"), "written as the server stopped");
});

test("servers that start together on a new bucket use one files key, the database's, whatever the store does with conditional writes", async (context) => {
  // A store that takes If-None-Match, one that ignores it, and one that refuses it 501 NotImplemented.
  const stores = { takes: {}, ignores: { ignoreIfNoneMatch: true }, refuses: { refuseConditionalWrites: true } };
  for (const [store, options] of Object.entries(stores)) {
    const s3 = await startS3Bucket(context, options);
    const servers = [];
    for (let index = 0; index < 3; index += 1) servers.push(await server(context, s3));
    const { offered, kept } = sharedBy(context);
    const id = bucketId({ endpoint: s3.endpoint, bucket: "mercbot-files", prefix: "" });
    const offeredHere = () => offered.filter((bucket) => bucket === id);
    assert.deepEqual(await Promise.all(servers.map(({ volume }) => volume.available())), [true, true, true], store);
    // Each server offered the key it made, at once; the database kept one, which is the bucket's record.
    assert.deepEqual(offeredHere(), [id, id, id], store);
    assert.equal(s3.objects.get(".mercbot-files").body.toString("utf8"), kept.get(id), store);
    assert.equal(s3.requests.filter((one) => one.headers["if-none-match"] || one.headers["if-match"]).length, 0, `${store}: no conditional write`);
    assert.equal(s3.requests.filter((one) => one.status >= 500).length, 0, store);
    const { shared } = await servers[0].store.prepare(at(3, 12, 7));
    await writeFile(path.join(shared, "made-first.txt"), "one key for all");
    await servers[0].store.settle(3);
    for (const other of servers.slice(1)) {
      const found = await other.store.existingFile(at(3, 12, 7), "/files/shared/made-first.txt");
      assert.equal(await readFile(found.real, "utf8"), "one key for all", store);
    }
    // A server starting later reads the bucket's record and asks the database nothing.
    const later = await server(context, s3);
    assert.equal(await later.volume.available(), true, store);
    assert.deepEqual(offeredHere(), [id, id, id], `${store}: the bucket's record is enough`);
  }
});

test("a wrong passphrase, or a files folder holding anything else, keeps the bucket off and says why; nothing is written", async (context) => {
  const s3 = await startS3Bucket(context);
  const one = await server(context, s3);
  assert.equal(await one.volume.available(), true);

  const wrong = await server(context, s3, { env: { MERCBOT_FILES_PASSPHRASE: "not the one" } });
  assert.equal(await wrong.volume.available(), false);
  assert.deepEqual(wrong.logs, ["The files bucket isn't available, so files can't be read or saved: MERCBOT_FILES_PASSPHRASE doesn't open the files bucket's key."]);
  await assert.rejects(wrong.store.list(at(3, 12, 7)), { code: "files_unavailable", message: "Files aren't available on this server right now." });

  const folder = await tempFolder(context, "mercbot-bucket-");
  await writeFile(path.join(folder, "kept.txt"), "a person's own file");
  const foreign = await server(context, s3, { folder });
  assert.equal(await foreign.volume.available(), false);
  assert.match(foreign.logs[0], /holds files that aren't a copy of the files bucket; bring them into the bucket \(npm run files:import\), then empty it, or set MERCBOT_FILES_DIR to an empty folder$/u);
  assert.equal(await readFile(path.join(folder, "kept.txt"), "utf8"), "a person's own file");

  // A server's own copy from before it restarted is emptied: the bucket holds what it sent.
  await rm(path.join(folder, "kept.txt"));
  const before = await server(context, s3, { folder });
  const { shared } = await before.store.prepare(at(3, 12, 7));
  await writeFile(path.join(shared, "sent.txt"), "in the bucket");
  await before.volume.stop();
  const after = await server(context, s3, { folder });
  assert.equal(await after.volume.available(), true);
  assert.deepEqual((await readdir(folder)).sort(), [".mercbot-files", ".mercbot-files-working"]);
  assert.equal(await readFile((await after.store.existingFile(at(3, 12, 7), "/files/shared/sent.txt")).real, "utf8"), "in the bucket");
});

test("a computer's screenshot, a bot's command outputs in a chat, a profile picture and a private folder reach every server", async (context) => {
  const s3 = await startS3Bucket(context);
  const [one, two] = [await server(context, s3), await server(context, s3)];

  const computer = await one.store.computerFolder(5);
  await mkdir(path.join(computer, "screenshots"));
  await writeFile(path.join(computer, "screenshots", "s1.png"), "png bytes");
  await writeFile(path.join(computer, "browser.json"), "saved browser");
  await one.store.settleComputer(5);
  assert.equal(await readFile(await two.store.computerFile(5, "screenshots/s1.png"), "utf8"), "png bytes");
  assert.equal(await two.store.computerFile(5, "screenshots/none.png"), null);
  assert.equal(await readFile(path.join(await two.store.computerFolder(5), "browser.json"), "utf8"), "saved browser");
  assert.deepEqual(await two.store.computerIds(), ["5"]);
  await two.store.removeComputerFolder(5);
  assert.deepEqual(await one.store.computerIds(), []);
  assert.ok(![...s3.objects.keys()].some((key) => key.startsWith("rooms/")));

  await writeFile(path.join(await one.store.runsFolder(9), "17.log"), "whole output");
  await one.store.settleRuns(9);
  assert.deepEqual((await two.store.runOutputs()).map(({ chatBotId, name }) => [chatBotId, name]), [["9", "17.log"]]);
  assert.equal(await readFile(path.join(await two.store.runsFolder(9), "17.log"), "utf8"), "whole output");
  await two.store.removeRunOutput("9", "17.log");
  assert.deepEqual(await one.store.runOutputs(), []);
  // A deleted chat's: each of its bots' outputs goes from the bucket at once, and every server sees them gone.
  await writeFile(path.join(await one.store.runsFolder(10), "18.log"), "a deleted chat's output");
  await writeFile(path.join(await one.store.runsFolder(11), "19.log"), "another chat's");
  await one.store.settleRuns(10);
  await one.store.settleRuns(11);
  await two.store.removeRunsFolder(10);
  assert.deepEqual((await one.store.runOutputs()).map(({ chatBotId, name }) => [chatBotId, name]), [["11", "19.log"]]);
  assert.ok(![...s3.objects.keys()].some((key) => key.startsWith("runs/10/")));

  const pictures = await one.store.profilePicturesFolder(4);
  await mkdir(path.join(pictures, "4"), { recursive: true });
  await writeFile(path.join(pictures, "4", "picture.webp"), "webp bytes");
  await one.store.settleProfilePicture(4);
  assert.equal(await readFile(path.join(await two.store.profilePicturesFolder(4), "4", "picture.webp"), "utf8"), "webp bytes");

  await writeFile(path.join(await one.store.privateFolder("safety-evidence"), "case.json"), "{}");
  await one.store.settlePrivate("safety-evidence");
  assert.equal(await readFile(path.join(await two.store.privateFolder("safety-evidence"), "case.json"), "utf8"), "{}");
});

test("archives of the usage kept older than seven years are deleted from the bucket, whichever server archived them", async (context) => {
  const s3 = await startS3Bucket(context);
  const [one, two] = [await server(context, s3), await server(context, s3)];
  assert.equal(await one.volume.available(), true);
  const old = path.join(one.dir, "usage-archive", "daily", "2001-02");
  await mkdir(old, { recursive: true });
  await writeFile(path.join(old, "homes-000000000000-000000099999.csv.gz"), "archived long ago");
  const young = path.join(one.dir, "usage-archive", "daily", "2099-01");
  await mkdir(young, { recursive: true });
  await writeFile(path.join(young, "homes-000000000000-000000099999.csv.gz"), "kept");
  assert.deepEqual(await one.volume.stop().then(() => [...s3.objects.keys()].filter((key) => key.endsWith(".csv.gz")).sort()), [
    "usage-archive/daily/2001-02/homes-000000000000-000000099999.csv.gz", "usage-archive/daily/2099-01/homes-000000000000-000000099999.csv.gz"
  ]);

  // The sweep's database work done (no month left to archive), the other server deletes what's too old.
  const knex = { raw: async () => ({ rows: [] }) };
  const filesSync = () => two.volume.sync;
  await createRetention({ resources: { usageJobs: {} }, systemContext: () => ({}), env: two.env, knex, archivedColumns: [], filesSync }).sweep();
  assert.deepEqual([...s3.objects.keys()].filter((key) => key.startsWith("usage-archive/daily/2001-02")), []);
  assert.deepEqual([...s3.objects.keys()].filter((key) => key.endsWith(".csv.gz")), ["usage-archive/daily/2099-01/homes-000000000000-000000099999.csv.gz"]);
});

// A folder that goes (a deleted chat's, a bot's emptied working folder, a home's old copy after a move) goes from the
// bucket in batches: its list, then one request per 1,000 of its files and folders, however many it holds.
test("a deleted chat's folder goes from the bucket in as many requests with 3 files as with 900: its list and one delete per 1,000 keys", async (context) => {
  const s3 = await startS3Bucket(context);
  const one = await server(context, s3);
  assert.equal(await one.volume.available(), true);
  /** `count` files in chat 12's folder, in two sub-folders, beside another chat's file that stays. */
  const fill = (count) => {
    for (let at = 0; at < count; at += 1) {
      s3.objects.set(`homes/3/chats/12/${at % 2 ? "a" : "a/b"}/f-${at}.txt`, { body: Buffer.from("x"), etag: `"${at}"`, modified: new Date() });
    }
    s3.objects.set("homes/3/chats/13/kept.txt", { body: Buffer.from("kept"), etag: "\"k\"", modified: new Date() });
  };
  /** The bucket requests removing chat 12's folder sends, by kind. */
  const removing = async () => {
    const before = s3.requests.length;
    await one.store.removeChatFolder(3, 12);
    const sent = s3.requests.slice(before);
    assert.ok(sent.every((request) => request.status < 300), "the bucket refused nothing");
    assert.deepEqual([...s3.objects.keys()].filter((key) => key.startsWith("homes/3/")), ["homes/3/chats/13/kept.txt"]);
    const kinds = sent.map((request) => (request.path.includes("list-type=2") ? "list" : request.method === "POST" && /\?delete\b/u.test(request.path) ? "delete many" : request.method));
    return Object.fromEntries([...new Set(kinds)].map((kind) => [kind, kinds.filter((each) => each === kind).length]));
  };
  fill(3);
  const few = await removing();
  fill(900);
  const many = await removing();
  assert.deepEqual(few, { list: 1, "delete many": 1 });
  assert.deepEqual(many, few, `3 files took ${JSON.stringify(few)}, 900 took ${JSON.stringify(many)}`);
  // Past 1,000 keys, a request per 1,000: the bucket's list pages and DeleteObjects take no more.
  fill(1500);
  assert.deepEqual(await removing(), { list: 2, "delete many": 2 });
});

// A computer's screenshot, and its saved browser's files, reach the bucket alone as each is written (D-50, D-91): sending
// one never looks again at every screenshot its computer took before.
test("a computer's new screenshot reaches the bucket looking at as many files with 3 screenshots before it as with 400", async (context) => {
  const s3 = await startS3Bucket(context);
  const one = await server(context, s3);
  const shots = path.join(await one.store.computerFolder(5), "screenshots");
  await mkdir(shots, { recursive: true });
  /** The files under the screenshots folder looked at here while one new screenshot is sent, with `count` sent before. */
  const lookedAt = async (count) => {
    for (let at = 0; at < count; at += 1) await writeFile(path.join(shots, `${count}-${at}.jpg`), "jpg");
    await one.store.settleComputer(5);
    await writeFile(path.join(shots, `new-${count}.jpg`), "new jpg");
    const lstat = context.mock.method(fs, "lstat");
    await one.store.settleComputer(5, `screenshots/new-${count}.jpg`);
    const looked = lstat.mock.calls.filter((call) => String(call.arguments[0]).startsWith(shots)).length;
    lstat.mock.restore();
    assert.ok(s3.objects.has(`rooms/5/screenshots/new-${count}.jpg`), "the new screenshot is in the bucket");
    return looked;
  };
  const few = await lookedAt(3);
  const many = await lookedAt(400);
  assert.equal(many, few, `with 3 screenshots before it ${few} files were looked at, with 400 ${many}`);
  // A saved browser's file that goes is gone from the bucket the same way, alone.
  await writeFile(path.join(await one.store.computerFolder(5), "profile-1.sealed"), "sealed");
  await one.store.settleComputer(5, "profile-1.sealed");
  assert.ok(s3.objects.has("rooms/5/profile-1.sealed"));
  await rm(path.join(await one.store.computerFolder(5), "profile-1.sealed"));
  await one.store.settleComputer(5, "profile-1.sealed");
  assert.ok(!s3.objects.has("rooms/5/profile-1.sealed"));
  assert.ok(s3.objects.has("rooms/5/screenshots/new-3.jpg"), "and nothing else of the computer's goes");
});

// check_command says whether a run's output was cut (D-48) from whether its whole output is kept, never by reading it:
// that file holds up to 16 MB, and on the bucket the bot's folder of outputs would come down whole to find it.
test("check_command says a run's output was cut with one list of the bot's outputs, reading none, with 3 kept as with 40", async (context) => {
  const s3 = await startS3Bucket(context);
  const [one, two] = [await server(context, s3), await server(context, s3)];
  assert.equal(await two.volume.available(), true, "the second server has opened the bucket's key");
  const rows = new Map();
  const runs = { find: async (id) => rows.get(String(id)) ?? null };
  const shell = createShell({ store: two.store, runs, env: {}, meter: {}, internet: { limits: {} } });
  let next = 100;
  /** The bucket's requests while check_command looks at a cut run and an uncut one, with `count` outputs kept. */
  const checking = async (count) => {
    const runsDir = await one.store.runsFolder(9);
    for (let at = 0; at < count; at += 1) await writeFile(path.join(runsDir, `${next += 1}.log`), "x".repeat(64 * 1024));
    await one.store.settleRuns(9);
    const cut = String(next);
    rows.set(cut, { id: cut, chatBotId: "9", status: "done", output: "the first part", changed: [] });
    rows.set("99", { id: "99", chatBotId: "9", status: "done", output: "all of it", changed: [] });
    nextPull(context);
    const before = s3.requests.length;
    const [whole, uncut] = [await shell.check(cut), await shell.check("99")];
    assert.equal(whole.truncated, true, "the cut run says so");
    assert.equal(uncut.truncated, undefined, "the uncut one doesn't");
    const sent = s3.requests.slice(before);
    return { lists: sent.filter((one) => one.path.includes("list-type=2")).length, reads: sent.filter((one) => !one.path.includes("list-type=2")).length };
  };
  assert.deepEqual(await checking(3), { lists: 2, reads: 0 });
  assert.deepEqual(await checking(40), { lists: 2, reads: 0 });

  // Without the bucket, the whole output's file is looked at, never read.
  const store = fileStoreIn(await tempFolder(context, "mercbot-runs-"));
  await writeFile(path.join(await store.runsFolder(9), "17.log"), "x".repeat(1024 * 1024));
  rows.set("17", { id: "17", chatBotId: "9", status: "done", output: "the first part", changed: [] });
  const local = createShell({ store, runs, env: {}, meter: {}, internet: { limits: {} } });
  const readFileCalls = context.mock.method(fs, "readFile");
  assert.equal((await local.check("17")).truncated, true);
  assert.equal((await local.check("99")).truncated, undefined);
  assert.equal(readFileCalls.mock.calls.filter((call) => String(call.arguments[0]).includes(`${path.sep}runs${path.sep}`)).length, 0, "no output read");
  readFileCalls.mock.restore();
});

// A bot's working folder in a chat (D-184): kept from one command to the next on any server, and emptied everywhere when
// its job ends, the folder itself kept for a computer's session that has it mounted.
test("a bot's working folder reaches every server, and emptying it empties it everywhere but keeps the folder", async (context) => {
  const s3 = await startS3Bucket(context);
  const [one, two] = [await server(context, s3), await server(context, s3)];
  const mine = await one.store.work.folder(12);
  await mkdir(path.join(mine, "vcf-work"));
  await writeFile(path.join(mine, "vcf-work", "parsed.json"), "{}");
  await one.store.work.settle(12);
  assert.equal(await readFile(path.join(await two.store.work.folder(12), "vcf-work", "parsed.json"), "utf8"), "{}");
  assert.deepEqual((await one.store.work.list()).map(({ chatBotId }) => chatBotId), ["12"]);

  await two.store.work.clear(12);
  assert.deepEqual(await readdir(await two.store.work.folder(12)), [], "emptied, and still there");
  assert.ok(![...s3.objects.keys()].some((key) => key.startsWith("work/")), "gone from the bucket");
  nextPull(context);
  assert.deepEqual(await one.store.work.list(), []);
  assert.deepEqual(await readdir(await one.store.work.folder(12)), [], "the other server's copy goes at its next pull");
  await assert.rejects(() => one.store.work.folder("../homes"), /chat_bots id/u);
});

test("without the bucket, a bot's working folder is emptied in its files folder and listed with its newest change", async (context) => {
  const dir = await tempFolder(context, "mercbot-work-");
  const store = fileStoreIn(dir);
  const work = await store.work.folder(3);
  await mkdir(path.join(work, "deep", "er"), { recursive: true });
  await writeFile(path.join(work, "deep", "er", "a.csv"), "a");
  await writeFile(path.join(work, "older.csv"), "o");
  const newest = Date.UTC(2026, 0, 2);
  await utimes(path.join(work, "deep", "er", "a.csv"), new Date(newest), new Date(newest));
  await utimes(path.join(work, "older.csv"), new Date(Date.UTC(2026, 0, 1)), new Date(Date.UTC(2026, 0, 1)));
  assert.deepEqual(await store.work.list(), [{ chatBotId: "3", modified: newest }], "its newest file, however deep");
  await store.work.clear(3);
  assert.deepEqual(await readdir(work), []);
  assert.deepEqual(await store.work.list(), []);
  // Only a bot's own folder, by its numeric chat_bots id, is ever listed: anything else there is never emptied by name,
  // and never stops the sweep that empties the rest.
  await mkdir(path.join(dir, "work", "..notaseat", "x"), { recursive: true });
  await writeFile(path.join(dir, "work", "..notaseat", "x", "y"), "y");
  await writeFile(path.join(work, "b.csv"), "b");
  assert.deepEqual((await store.work.list()).map(({ chatBotId }) => chatBotId), ["3"]);
  // A link a bot's command left in its folder goes on its own: what it points to, anywhere on the server, stays.
  const outside = path.join(dir, "someone-elses.txt");
  await writeFile(outside, "kept");
  await symlink(outside, path.join(work, "link"));
  await store.work.clear(3);
  assert.equal(await readFile(outside, "utf8"), "kept");
  assert.deepEqual(await readdir(work), []);
  await assert.rejects(() => store.work.clear("../homes"), /chat_bots id/u);
});
