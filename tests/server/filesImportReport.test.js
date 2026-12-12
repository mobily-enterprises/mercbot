import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { newSealedKey } from "../../packages/files/src/server/filesCipher.js";
import { runFilesImport } from "../../packages/files/src/server/filesImport.js";
import { MARKER } from "../../packages/files/src/server/filesVolume.js";
import { createS3Bucket, s3Settings } from "../../packages/files/src/server/s3Bucket.js";
import { startS3Bucket } from "../support/s3Bucket.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// `npm run files:import -- <folder> [--write]` (D-91): what it says and the exit code for what it can't start on (2),
// a path in the bucket of another kind than in the folder (a clash, 1), what it leaves out, and an upload the bucket
// refuses (1). The bucket is the stand-in every bucket test uses (tests/support/s3Bucket.mjs), holding a key record
// already, so nothing here asks the database for one (filesImport.integration.test.js covers that).
const USAGE = "Usage: npm run files:import -- <folder> [--write]";

/** A new bucket holding a key record of its own and `objects` (key to contents), as another server left them. */
async function bucketHolding(context, objects = {}) {
  const s3 = await startS3Bucket(context);
  const bucket = createS3Bucket(s3Settings(s3.env));
  context.after(() => bucket.close());
  await bucket.write(MARKER, Buffer.from((await newSealedKey(s3.env.MERCBOT_FILES_PASSPHRASE)).record));
  for (const [key, contents] of Object.entries(objects)) await bucket.write(key, Buffer.from(contents));
  s3.requests.length = 0;
  return s3;
}

/** A files folder of the test's own holding `files` (relative path to contents) and the empty `folders`. */
async function filesFolder(context, files, folders = []) {
  const dir = await tempFolder(context, "mercbot-import-report-");
  for (const [rel, contents] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), contents);
  }
  for (const rel of folders) await mkdir(path.join(dir, rel), { recursive: true });
  return dir;
}

/** The command run in this process with the server's environment and `argv`: its exit code and what it said, in order. */
async function importWith(s3, argv) {
  const out = [];
  const code = await runFilesImport({ argv, env: testServerEnv(s3.env), print: (line) => out.push(line), warn: (line) => out.push(line) });
  return { code, out };
}

const writes = (s3) => s3.requests.filter((request) => request.method !== "GET");

test("without a folder it says how it's run, exits 2 and asks the bucket nothing", async (context) => {
  const s3 = await bucketHolding(context);
  assert.deepEqual(await importWith(s3, []), { code: 2, out: [USAGE] });
  assert.deepEqual(await importWith(s3, ["--write"]), { code: 2, out: [USAGE] });
  assert.deepEqual(s3.requests, []);
});

test("with two folders it says how it's run, exits 2 and asks the bucket nothing", async (context) => {
  const s3 = await bucketHolding(context);
  const [one, two] = [await filesFolder(context, {}), await filesFolder(context, {})];
  assert.deepEqual(await importWith(s3, [one, two, "--write"]), { code: 2, out: [USAGE] });
  assert.deepEqual(s3.requests, []);
});

test("a flag in place of the folder says how it's run, exits 2 and asks the bucket nothing", async (context) => {
  const s3 = await bucketHolding(context);
  assert.deepEqual(await importWith(s3, ["--dry-run"]), { code: 2, out: [USAGE] });
  assert.deepEqual(s3.requests, []);
});

test("a path that isn't a folder is refused by name, exits 2 and asks the bucket nothing", async (context) => {
  const s3 = await bucketHolding(context);
  const dir = await filesFolder(context, { "plan.txt": "the plan" });
  for (const given of [path.join(dir, "plan.txt"), path.join(dir, "nowhere")]) {
    assert.deepEqual(await importWith(s3, [given, "--write"]), { code: 2, out: [`${given} isn't a folder. ${USAGE}`] }, given);
  }
  assert.deepEqual(s3.requests, []);
});

test("a file where the bucket has a folder is a clash, left as it is, and the exit is 1", async (context) => {
  const s3 = await bucketHolding(context, { "homes/3/shared/docs/kept.txt": "the bucket's" });
  const folder = await filesFolder(context, { "homes/3/shared/docs": "a file here" });

  const { code, out } = await importWith(s3, [folder, "--write"]);

  assert.deepEqual(out, [
    `Bringing ${folder} into the files bucket.`,
    "Uploaded: 0",
    "Already there: 0",
    "Clashes: 1 (a different file is in the bucket at the same path, and stays as it is)",
    "  homes/3/shared/docs"
  ]);
  assert.equal(code, 1);
  assert.deepEqual(writes(s3), []);
});

test("a file under a path the bucket holds as a file is a clash, left as it is, and the exit is 1", async (context) => {
  const s3 = await bucketHolding(context, { "homes/3/shared/a": "the bucket's file" });
  const folder = await filesFolder(context, { "homes/3/shared/a/b.txt": "under it here" });

  const { code, out } = await importWith(s3, [folder, "--write"]);

  assert.deepEqual(out, [
    `Bringing ${folder} into the files bucket.`,
    "Uploaded: 0",
    "Already there: 0",
    "Clashes: 1 (a different file is in the bucket at the same path, and stays as it is)",
    "  homes/3/shared/a/b.txt"
  ]);
  assert.equal(code, 1);
  assert.deepEqual(writes(s3), []);
});

test("an empty folder where the bucket has a file is a clash, left as it is, and the exit is 1", async (context) => {
  const s3 = await bucketHolding(context, { "homes/3/shared/x": "the bucket's file" });
  const folder = await filesFolder(context, {}, ["homes/3/shared/x"]);

  const { code, out } = await importWith(s3, [folder, "--write"]);

  assert.deepEqual(out, [
    `Bringing ${folder} into the files bucket.`,
    "Uploaded: 0",
    "Already there: 0",
    "Clashes: 1 (a different file is in the bucket at the same path, and stays as it is)",
    "  homes/3/shared/x/"
  ]);
  assert.equal(code, 1);
  assert.deepEqual(writes(s3), []);
});

test("a special file is left out, and said so", async (context) => {
  const s3 = await bucketHolding(context);
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan" });
  await promisify(execFile)("mkfifo", [path.join(folder, "homes/3/shared/pipe")]);

  const { code, out } = await importWith(s3, [folder, "--write"]);

  assert.deepEqual(out, [
    `Bringing ${folder} into the files bucket.`,
    "Uploaded: 1",
    "Already there: 0",
    "Clashes: 0",
    "Left out: 1 special file (pipes, sockets and devices)"
  ]);
  assert.equal(code, 0);
  assert.deepEqual(writes(s3).map((request) => request.path), ["/mercbot-files/homes/3/shared/plan.txt"]);
});

test("an upload the bucket refuses is listed as failed with why, and the exit is 1", async (context) => {
  const s3 = await bucketHolding(context);
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan" });
  // The upload is refused as it arrives, as a store under load refuses it.
  s3.whenOpen("PUT", 1).then(() => s3.failNext(1));

  const { code, out } = await importWith(s3, [folder, "--write"]);

  assert.deepEqual(out, [
    `Bringing ${folder} into the files bucket.`,
    "Uploaded: 0",
    "Already there: 0",
    "Clashes: 0",
    "Failed: 1",
    "  homes/3/shared/plan.txt: The files bucket answered PUT homes/3/shared/plan.txt with 503 SlowDown: Please reduce your request rate."
  ]);
  assert.equal(code, 1);
  assert.equal(s3.objects.has("homes/3/shared/plan.txt"), false);
});
