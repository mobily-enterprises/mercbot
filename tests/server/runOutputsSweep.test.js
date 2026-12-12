import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createFilesVolume } from "../../packages/files/src/server/filesVolume.js";
import { createShell } from "../../packages/files/src/server/shell.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { startS3Bucket } from "../support/s3Bucket.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// The hourly sweep of week-old command outputs (D-48) in the files bucket (D-91) removes them in as many requests at a
// few old outputs as at many: S3's DeleteObjects takes up to 1,000 keys a request. The bucket is the S3 stand-in
// (tests/support/s3Bucket.mjs), which counts each request it answers.

// The files key, kept in memory as the database keeps it (tests/server/filesKeys.integration.test.js).
const keptKeys = new Map();
const keys = Object.freeze({
  async keep(bucket, record) {
    if (!keptKeys.has(bucket)) keptKeys.set(bucket, record);
    return keptKeys.get(bucket);
  }
});

/** A server's file store on the bucket `s3`, in a folder of its own, its volume stopped when the test ends. */
async function bucketStore(context, s3) {
  const cleanup = cleanupStack(context);
  const folder = await tempFolder(cleanup, "mercbot-runs-sweep-");
  const volume = createFilesVolume({ env: { ...s3.env, MERCBOT_FILES_DIR: folder }, folder, keys, log: () => {} });
  const store = createFileStore({ root: folder, fallback: folder, volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  cleanup.after(() => volume.stop());
  assert.equal(await volume.available(), true);
  return store;
}

/**
 * `old` week-old outputs and two of today, of bots in 20 chats, in a bucket of its own; then one hourly sweep on a server
 * that hasn't swept yet: the requests it sent to the bucket, by method, and the outputs left.
 */
async function sweepOf(context, old) {
  const s3 = await startS3Bucket(context);
  const store = await bucketStore(context, s3);
  const weekOld = new Date(Date.now() - 8 * 86400 * 1000);
  for (let at = 0; at < old + 2; at += 1) {
    const seat = String(100 + (at % 20));
    await fs.writeFile(path.join(await store.runsFolder(seat), `${at}.log`), "whole output");
    await store.settleRuns(seat);
    if (at >= 2) s3.objects.get(`runs/${seat}/${at}.log`).modified = weekOld;
  }
  const runs = { stopStale: async () => [], removeOld: async () => 0, runningAmong: async () => new Set(), running: async () => false };
  const shell = createShell({ store, runs, env: {}, meter: {}, internet: { limits: {}, removeOld: async () => 0 } });
  const before = s3.requests.length;
  await shell.sweep();
  const sent = s3.requests.slice(before);
  const left = [...s3.objects.keys()].filter((key) => key.startsWith("runs/") && key.endsWith(".log")).sort();
  return { methods: sent.filter((one) => !one.path.includes("list-type=2")).map((one) => one.method), left };
}

test("the hourly sweep removes 3 week-old command outputs from the bucket in as many requests as 60", async (context) => {
  const few = await sweepOf(context, 3);
  const many = await sweepOf(context, 60);
  assert.deepEqual(few.left, ["runs/100/0.log", "runs/101/1.log"], "today's outputs stay, the week-old ones go");
  assert.deepEqual(many.left, ["runs/100/0.log", "runs/101/1.log"]);
  assert.deepEqual([few.methods, many.methods], [["POST"], ["POST"]], "one DeleteObjects request removes them all");
});
