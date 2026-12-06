import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { lstat, mkdir, readdir, readFile, readlink, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PIECE_BYTES, newSealedKey, sealedSize } from "../../packages/files/src/server/filesCipher.js";
import { runFilesImport } from "../../packages/files/src/server/filesImport.js";
import { MARKER, bucketId, createFilesVolume } from "../../packages/files/src/server/filesVolume.js";
import { createS3Bucket, s3Settings } from "../../packages/files/src/server/s3Bucket.js";
import { startS3Bucket } from "../support/s3Bucket.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// `npm run files:import -- <folder> [--write]` (D-91): a files folder a server kept without a bucket brought into the
// files bucket, each file sealed with the bucket's one files key, never over a different file already there. The bucket
// is the stand-in every bucket test uses (tests/support/s3Bucket.mjs, which checks every request's signature), the
// folder a real one of the test's own, and files_keys the test database's.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const SCRIPT = fileURLToPath(new URL("../../scripts/files-import.mjs", import.meta.url));
// A server reading the bucket back after the import finds its key record there, so it never offers one of its own.
const noSecondKey = Object.freeze({
  keep() {
    throw new Error("a server offered a second files key");
  }
});

/** A new bucket whose files_keys row, if any is made, goes when the test ends. */
async function newBucket(context) {
  const s3 = await startS3Bucket(context);
  const id = bucketId(s3Settings(s3.env));
  context.after(async () => {
    const knex = await connectTestDatabase();
    await knex("files_keys").where({ bucket: id }).del();
    await knex.destroy();
  });
  return { ...s3, id };
}

/** A files folder of the test's own holding `files` (relative path to contents), as a server without a bucket kept it. */
async function filesFolder(context, files) {
  const dir = await tempFolder(context, "mercbot-import-");
  for (const [rel, contents] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), contents);
  }
  return dir;
}

/** Everything in a folder, every level: each entry's kind, contents or link text, size, mode and change time. */
async function snapshot(dir, rel = "", found = {}) {
  for (const name of (await readdir(path.join(dir, rel))).sort()) {
    const child = rel ? `${rel}/${name}` : name;
    const stat = await lstat(path.join(dir, child));
    const kind = stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "dir" : "file";
    found[child] = { kind, size: stat.size, mode: stat.mode, mtimeMs: stat.mtimeMs };
    if (kind === "link") found[child].to = await readlink(path.join(dir, child));
    if (kind === "file") found[child].contents = (await readFile(path.join(dir, child))).toString("base64");
    if (kind === "dir") await snapshot(dir, child, found);
  }
  return found;
}

/** The command run in this process with the server's environment: its exit code and what it printed. */
async function importFolder(s3, folder, ...flags) {
  const out = [];
  const code = await runFilesImport({ argv: [folder, ...flags], env: testServerEnv(s3.env), print: (line) => out.push(line), warn: (line) => out.push(line) });
  return { code, out };
}

/** What a server on the bucket reads at `rel`, through its own empty files folder. */
async function readBack(context, s3, rel) {
  const dir = await tempFolder(context, "mercbot-import-server-");
  const volume = createFilesVolume({ env: s3.env, folder: dir, keys: noSecondKey });
  context.after(() => volume.stop());
  assert.equal(await volume.available(), true);
  return readFile(await volume.tree.fetch(rel));
}

const writes = (s3) => s3.requests.filter((request) => request.method !== "GET");
const keyRows = async (id) => {
  const knex = await connectTestDatabase();
  try {
    return await knex("files_keys").where({ bucket: id }).select("record");
  } finally {
    await knex.destroy();
  }
};

test("a dry run writes nothing anywhere, leaves the folder as it was and says what it would upload", async (context) => {
  const s3 = await newBucket(context);
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan", "homes/3/chats/9/notes.md": "# notes" });
  const before = await snapshot(folder);

  // Its own process, run as a person runs it, from a folder with no .env; this one keeps answering as the bucket.
  const run = await promisify(execFile)(process.execPath, [SCRIPT, folder], { cwd: await tempFolder(context, "mercbot-import-cwd-"), env: testServerEnv(s3.env) });

  assert.equal(run.stderr, "");
  assert.equal(run.stdout, [
    `Bringing ${folder} into the files bucket: a dry run, which writes nothing. Add --write to upload.`,
    "Would upload: 2",
    "Already there: 0",
    "Clashes: 0",
    ""
  ].join("\n"));
  assert.deepEqual(writes(s3), []);
  assert.equal(s3.objects.size, 0);
  assert.deepEqual(await keyRows(s3.id), [], "no files key was kept for the bucket");
  assert.deepEqual(await snapshot(folder), before);
});

test("--write uploads each missing file sealed, and a server on the bucket reads back the same bytes", async (context) => {
  const s3 = await newBucket(context);
  const big = Buffer.alloc(3 * PIECE_BYTES + 5).map((_, index) => (index * 7) % 251);
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan", "homes/3/bots/7/everyone/big.bin": big });
  const before = await snapshot(folder);

  const { code, out } = await importFolder(s3, folder, "--write");

  assert.deepEqual(out, [`Bringing ${folder} into the files bucket.`, "Uploaded: 2", "Already there: 0", "Clashes: 0"]);
  assert.equal(code, 0);
  assert.deepEqual([...s3.objects.keys()].sort(), [MARKER, "homes/3/bots/7/everyone/big.bin", "homes/3/shared/plan.txt"]);
  for (const [rel, plain] of [["homes/3/shared/plan.txt", Buffer.from("the plan")], ["homes/3/bots/7/everyone/big.bin", big]]) {
    const sealed = s3.objects.get(rel).body;
    assert.equal(sealed.subarray(0, 4).toString(), "MBF1", `${rel} is sealed`);
    assert.equal(sealed.length, sealedSize(plain.length));
    assert.equal(sealed.includes(plain.subarray(0, 8)), false, `${rel}'s contents aren't in the bucket as they are`);
    assert.ok((await readBack(context, s3, rel)).equals(plain), `${rel} read back`);
  }
  assert.deepEqual(await snapshot(folder), before);
});

test("a file the bucket already holds with the same contents is skipped", async (context) => {
  const s3 = await newBucket(context);
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan", "homes/3/shared/empty.txt": "" });
  assert.equal((await importFolder(s3, folder, "--write")).code, 0);
  const uploaded = Object.fromEntries([...s3.objects].map(([key, object]) => [key, object.etag]));
  s3.requests.length = 0;

  const { code, out } = await importFolder(s3, folder, "--write");

  assert.deepEqual(out, [`Bringing ${folder} into the files bucket.`, "Uploaded: 0", "Already there: 2", "Clashes: 0"]);
  assert.equal(code, 0);
  assert.deepEqual(writes(s3), []);
  assert.deepEqual(Object.fromEntries([...s3.objects].map(([key, object]) => [key, object.etag])), uploaded);
});

test("a different file at the same path is a clash: left as it is in the bucket, listed, and the exit is 1", async (context) => {
  const s3 = await newBucket(context);
  const first = await filesFolder(context, { "homes/3/shared/plan.txt": "alpha", "homes/3/shared/notes.txt": "one" });
  assert.equal((await importFolder(s3, first, "--write")).code, 0);
  const kept = new Map([...s3.objects].map(([key, object]) => [key, object.body]));
  // The same size and other bytes, then another size.
  const second = await filesFolder(context, { "homes/3/shared/plan.txt": "omega", "homes/3/shared/notes.txt": "three", "homes/3/shared/new.txt": "new" });

  const { code, out } = await importFolder(s3, second, "--write");

  assert.deepEqual(out, [
    `Bringing ${second} into the files bucket.`,
    "Uploaded: 1",
    "Already there: 0",
    "Clashes: 2 (a different file is in the bucket at the same path, and stays as it is)",
    "  homes/3/shared/notes.txt",
    "  homes/3/shared/plan.txt"
  ]);
  assert.equal(code, 1);
  for (const [key, body] of kept) assert.ok(s3.objects.get(key).body.equals(body), `${key} unchanged`);
  assert.equal((await readBack(context, s3, "homes/3/shared/plan.txt")).toString(), "alpha");
  assert.equal((await readBack(context, s3, "homes/3/shared/new.txt")).toString(), "new");
});

test("the bucket's bookkeeping names in the folder are left out", async (context) => {
  const s3 = await newBucket(context);
  const folder = await filesFolder(context, {
    [MARKER]: "",
    ".mercbot-files-working": "a working copy of the files bucket\n",
    ".mercbot-files-old/plan.txt": "an old copy",
    ".mbsync/up-0123456789abcdef": "half a file",
    "homes/3/shared/plan.txt": "the plan"
  });
  const { record } = await newSealedKey(s3.env.MERCBOT_FILES_PASSPHRASE);
  await createS3Bucket(s3Settings(s3.env)).write(MARKER, Buffer.from(record));

  const { code, out } = await importFolder(s3, folder, "--write");

  assert.deepEqual(out, [`Bringing ${folder} into the files bucket.`, "Uploaded: 1", "Already there: 0", "Clashes: 0"]);
  assert.equal(code, 0);
  assert.deepEqual([...s3.objects.keys()].sort(), [MARKER, "homes/3/shared/plan.txt"]);
  assert.equal(s3.objects.get(MARKER).body.toString(), record, "the bucket's key record stays as it was");
});

test("it seals with the key record the bucket holds, and keeps no key in the database", async (context) => {
  const s3 = await newBucket(context);
  const { record } = await newSealedKey(s3.env.MERCBOT_FILES_PASSPHRASE);
  await createS3Bucket(s3Settings(s3.env)).write(MARKER, Buffer.from(record));
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan" });

  assert.equal((await importFolder(s3, folder, "--write")).code, 0);

  assert.equal(s3.objects.get(MARKER).body.toString(), record);
  assert.deepEqual(await keyRows(s3.id), []);
  assert.equal((await readBack(context, s3, "homes/3/shared/plan.txt")).toString(), "the plan");
});

test("a bucket with no key record yet gets the one the database keeps for it, never a key of its own", async (context) => {
  const s3 = await newBucket(context);
  const { record } = await newSealedKey(s3.env.MERCBOT_FILES_PASSPHRASE);
  const knex = await connectTestDatabase();
  await knex("files_keys").insert({ bucket: s3.id, record });
  await knex.destroy();
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan" });

  assert.equal((await importFolder(s3, folder)).code, 0);
  assert.equal(s3.objects.size, 0, "a dry run doesn't write the key record either");
  assert.equal((await importFolder(s3, folder, "--write")).code, 0);

  assert.equal(s3.objects.get(MARKER).body.toString(), record);
  assert.deepEqual(await keyRows(s3.id), [{ record }]);
  assert.equal((await readBack(context, s3, "homes/3/shared/plan.txt")).toString(), "the plan");
});

test("a link is left out, and said so, as the files bucket keeps no links", async (context) => {
  const s3 = await newBucket(context);
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan" });
  await symlink("plan.txt", path.join(folder, "homes/3/shared/link.txt"));
  await symlink("..", path.join(folder, "homes/3/shared/up"));

  const { code, out } = await importFolder(s3, folder, "--write");

  assert.deepEqual(out, [
    `Bringing ${folder} into the files bucket.`,
    "Uploaded: 1",
    "Already there: 0",
    "Clashes: 0",
    "Left out: 2 links (the files bucket keeps no links)"
  ]);
  assert.equal(code, 0);
  assert.deepEqual([...s3.objects.keys()].sort(), [MARKER, "homes/3/shared/plan.txt"]);
});

test("an empty folder is made in the bucket as a folder, as a server's push makes it", async (context) => {
  const s3 = await newBucket(context);
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan" });
  await mkdir(path.join(folder, "homes/3/shared/drafts/old"), { recursive: true });

  const { code, out } = await importFolder(s3, folder, "--write");

  assert.deepEqual(out, [`Bringing ${folder} into the files bucket.`, "Uploaded: 1 and 1 empty folder", "Already there: 0", "Clashes: 0"]);
  assert.equal(code, 0);
  assert.deepEqual([...s3.objects.keys()].sort(), [MARKER, "homes/3/shared/drafts/old/", "homes/3/shared/plan.txt"]);
  assert.equal(s3.objects.get("homes/3/shared/drafts/old/").body.length, 0);
});

test("without the files bucket's settings it refuses, naming what's missing, and reads nothing", async (context) => {
  const s3 = await newBucket(context);
  const folder = await filesFolder(context, { "homes/3/shared/plan.txt": "the plan" });
  const out = [];
  const env = testServerEnv({ ...s3.env, MERCBOT_FILES_PASSPHRASE: "", MERCBOT_FILES_S3_REGION: "" });

  const code = await runFilesImport({ argv: [folder, "--write"], env, print: (line) => out.push(line), warn: (line) => out.push(line) });

  assert.deepEqual(out, ["This server has no files bucket to bring the folder into: set MERCBOT_FILES_S3_REGION and MERCBOT_FILES_PASSPHRASE, as the server has them."]);
  assert.equal(code, 2);
  assert.deepEqual(s3.requests, []);
});
