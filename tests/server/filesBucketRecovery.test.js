import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fsSync from "node:fs";
import { writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createFilesVolume } from "../../packages/files/src/server/filesVolume.js";
import { moduleClock } from "../support/moduleClock.mjs";
import { startS3Bucket } from "../support/s3Bucket.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// The files bucket (D-91) when it, or this machine, lets a server down: a bucket that didn't open is tried again once
// 30 seconds have passed, a working copy the system won't watch (or whose watch fails) is still sent at every push, and
// pushes that fail are tried again at the next one and logged at most once a minute. The bucket is the stand-in every
// bucket test uses (tests/support/s3Bucket.mjs). The volume's waits pass on clocks the test moves: its own `now`, and
// its push timer held by moduleClock, never waited out.
const places = fileStoreIn(os.tmpdir());
const at = (homeId) => places.placeFor({ homeId, chatId: 12, chatKind: "public", botId: 7 });
const RETRY_MS = 30_000;
const PUSH_EVERY_MS = 5000;
const SLOW_DOWN = "with 503 SlowDown: Please reduce your request rate.";

/** A server's volume and store on `s3`, in its own files folder, on the clock `clock.ms`; stopped after the test. */
async function server(context, s3, clock = { ms: 1_000_000 }) {
  const dir = await tempFolder(context, "mercbot-bucket-recovery-");
  const logs = [];
  const keys = Object.freeze({ keep: async (_bucket, record) => record });
  const volume = createFilesVolume({ env: s3.env, folder: dir, keys, log: (line) => logs.push(line), now: () => clock.ms });
  const store = createFileStore({ root: dir, fallback: dir, volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  context.after(() => volume.stop());
  return { dir, volume, store, logs, clock };
}

/** Waits a turn of the event loop at a time until `done()`, failing in words after 10 seconds, which only a hang takes. */
async function until(done, what) {
  const end = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > end) assert.fail(`Never ${what}.`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Moves the push timer on a tick at a time until `done()`: a tick whose push still runs from the one before is skipped,
 * as the volume skips it, so the ticks go on until the push has done it. Fails in words after 10 seconds.
 */
async function pushUntil(timer, done, what) {
  const end = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > end) assert.fail(`Never ${what}.`);
    await timer.advance(PUSH_EVERY_MS);
    for (let turn = 0; turn < 100 && !done(); turn += 1) await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * A file written in home `homeId`'s shared folder of the working copy, whose folders are in the bucket already, and
 * which nothing settles: the push alone sends it, in one request.
 */
async function written({ store }, homeId, name) {
  const { shared } = await store.prepare(at(homeId));
  await store.settle(homeId);
  await writeFile(path.join(shared, name), `${name} of home ${homeId}`);
  return `homes/${homeId}/shared/${name}`;
}

/** Starts the volume's push with `watch` standing in for node:fs's, as the system answers it; Node's own again after. */
function startSyncingWith(context, volume, watch) {
  const mocked = context.mock.method(fsSync, "watch", watch);
  syncBuiltinESMExports();
  try {
    volume.startSyncing();
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
}

test("a files bucket that didn't open is tried again only once 30 seconds have passed on the volume's clock", async (context) => {
  const s3 = await startS3Bucket(context);
  const one = await server(context, s3);
  s3.failNext(1);

  assert.equal(await one.volume.available(), false);
  assert.deepEqual(one.logs, [`The files bucket isn't available, so files can't be read or saved: The files bucket answered GET .mercbot-files ${SLOW_DOWN}`]);
  const asked = s3.requests.length;

  one.clock.ms += RETRY_MS - 1;
  assert.equal(await one.volume.available(), false);
  assert.equal(s3.requests.length, asked, "the bucket isn't asked again before 30 seconds");
  one.clock.ms += 2;
  assert.equal(await one.volume.available(), true);
  assert.equal(one.logs.length, 1);
});

test("a working copy the system won't watch is sent whole to the files bucket by the push, and the log says why", async (context) => {
  const timer = moduleClock(context, "filesVolume.js");
  const s3 = await startS3Bucket(context);
  const one = await server(context, s3);
  assert.equal(await one.volume.available(), true);
  const first = await written(one, 3, "before.txt");

  startSyncingWith(context, one.volume, () => {
    throw new Error("ENOSPC: System limit for number of file watchers reached");
  });

  assert.deepEqual(one.logs, [
    "The files folder can't be watched for changes, so all of it is sent to the files bucket every 5 s: ENOSPC: System limit for number of file watchers reached"
  ]);
  await pushUntil(timer, () => s3.objects.has(first), "sent what was there before the push started");
  // Nothing tells the push of a change: it sends it all the same.
  const later = await written(one, 4, "later.txt");
  await pushUntil(timer, () => s3.objects.has(later), "sent a file written after the push started");
});

test("a working copy whose watch fails is sent whole to the files bucket by the push from then on, and the log says why", async (context) => {
  const timer = moduleClock(context, "filesVolume.js");
  const s3 = await startS3Bucket(context);
  const one = await server(context, s3);
  assert.equal(await one.volume.available(), true);
  const first = await written(one, 3, "before.txt");
  const watcher = Object.assign(new EventEmitter(), { close() {} });

  startSyncingWith(context, one.volume, () => watcher);
  watcher.emit("error", new Error("EMFILE: too many open files"));

  assert.deepEqual(one.logs, [
    "Watching the files folder for changes stopped, so all of it is sent to the files bucket every 5 s: EMFILE: too many open files"
  ]);
  // The first push sends all of it whatever the watch: what's written after shows the push still sends it all.
  await pushUntil(timer, () => s3.objects.has(first), "sent what was there before the push started");
  const later = await written(one, 4, "later.txt");
  await pushUntil(timer, () => s3.objects.has(later), "sent a file written after the watch failed");
});

test("a whole push the files bucket refused is tried again at the next tick", async (context) => {
  const timer = moduleClock(context, "filesVolume.js");
  const s3 = await startS3Bucket(context);
  const one = await server(context, s3);
  assert.equal(await one.volume.available(), true);
  // Written before the push starts, so the watch never tells of it: the first tick's push of all of it is what sends it.
  const file = await written(one, 3, "plan.txt");
  one.volume.startSyncing();
  s3.failNext(1);

  await timer.advance(PUSH_EVERY_MS);
  await until(() => one.logs.length === 1, "logged the refused push");
  assert.equal(s3.objects.has(file), false);
  await pushUntil(timer, () => s3.objects.has(file), "sent the file the refused push held");
});

/** A volume whose first tick's push was refused and logged at `clock.ms`, with the bucket refusing every request after. */
async function refusedOnce(context) {
  const timer = moduleClock(context, "filesVolume.js");
  const s3 = await startS3Bucket(context);
  const one = await server(context, s3);
  assert.equal(await one.volume.available(), true);
  const file = await written(one, 3, "plan.txt");
  one.volume.startSyncing();
  s3.failNext(1_000_000);
  await timer.advance(PUSH_EVERY_MS);
  await until(() => one.logs.length === 1, "logged the refused push");
  return { one, file };
}

const refusedLine = (file) => `Sending files to the files bucket failed for 1 folder(s), tried again in a moment: The files bucket answered PUT ${file} ${SLOW_DOWN}`;

test("a refused push a minute after the last one logged isn't logged again", async (context) => {
  const { one, file } = await refusedOnce(context);
  one.clock.ms += 60_000;
  // Stopping, the server sends what's left: refused again, at a minute exactly.
  await one.volume.stop();
  assert.deepEqual(one.logs, [refusedLine(file)]);
});

test("a refused push more than a minute after the last one logged is logged again", async (context) => {
  const { one, file } = await refusedOnce(context);
  one.clock.ms += 60_001;
  await one.volume.stop();
  assert.deepEqual(one.logs, [refusedLine(file), refusedLine(file)]);
});
