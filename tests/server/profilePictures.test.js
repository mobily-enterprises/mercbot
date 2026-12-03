import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createFilesVolume } from "../../packages/files/src/server/filesVolume.js";
import { PROFILE_PICTURES, profilePictureDriver } from "../../packages/files/src/server/profilePictures.js";
import { startS3Bucket } from "../support/s3Bucket.mjs";

// People's profile pictures (D-19): on Mercbot's shared volume, never on a server's own disk; one
// still in JSKIT's own storage from before moves over the first time it's read.
const PICTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/** JSKIT's storage driver as it was: pictures by unstorage key, in memory. */
function earlierStorage(entries = {}) {
  const kept = new Map(Object.entries(entries));
  return {
    kept,
    getItemRaw: async (key) => kept.get(key) ?? null,
    removeItem: async (key) => {
      kept.delete(key);
    }
  };
}

async function volume(t, { mounted = true } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-pictures-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  if (mounted) await fs.writeFile(path.join(dir, ".mercbot-files"), "");
  const store = createFileStore({ root: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  return { dir, folder: store.profilePicturesFolder };
}

test("a picture is saved, read and removed on the volume, under the person's own folder", async (t) => {
  const { dir, folder } = await volume(t);
  const earlier = earlierStorage();
  const driver = profilePictureDriver({ folder, earlier });
  const file = path.join(dir, "profile-pictures", "7", "avatar");

  await driver.setItemRaw("7:avatar", PICTURE);
  assert.deepEqual(await fs.readFile(file), PICTURE);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["avatar"], "no half-written copy is left beside it");
  assert.deepEqual(await driver.getItemRaw("7:avatar"), PICTURE);
  assert.equal(await driver.hasItem("7:avatar"), true);
  assert.deepEqual(await driver.getKeys(), ["7:avatar"]);

  await driver.removeItem("7:avatar");
  assert.equal(existsSync(file), false);
  assert.equal(await driver.getItemRaw("7:avatar"), null, "a person with no picture has none");
  assert.equal(await driver.hasItem("7:avatar"), false);
});

test("a picture JSKIT kept before moves to the volume when it's first read, and only once", async (t) => {
  const { dir, folder } = await volume(t);
  const earlier = earlierStorage({ [`${PROFILE_PICTURES}:7:avatar`]: PICTURE, [`${PROFILE_PICTURES}:8:avatar`]: PICTURE });
  const driver = profilePictureDriver({ folder, earlier });

  assert.deepEqual(await driver.getItemRaw("7:avatar"), PICTURE);
  assert.deepEqual(await fs.readFile(path.join(dir, "profile-pictures", "7", "avatar")), PICTURE);
  assert.equal(earlier.kept.has(`${PROFILE_PICTURES}:7:avatar`), false, "the old copy is gone once it's on the volume");
  assert.deepEqual(await driver.getItemRaw("7:avatar"), PICTURE, "later reads find it on the volume");

  // Removing a picture that never moved removes the old copy too.
  await driver.removeItem("8:avatar");
  assert.equal(earlier.kept.has(`${PROFILE_PICTURES}:8:avatar`), false);
  assert.equal(await driver.getItemRaw("8:avatar"), null);
});

test("a picture saved through another server while an old one moves over stays", async (t) => {
  const { dir, folder } = await volume(t);
  const newer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9]);
  const earlier = earlierStorage({ [`${PROFILE_PICTURES}:7:avatar`]: PICTURE });
  // The person saves a new picture just as this server finds the old one in its own folder.
  const driver = profilePictureDriver({
    folder,
    earlier: {
      ...earlier,
      getItemRaw: async (key) => {
        await driver.setItemRaw("7:avatar", newer);
        return earlier.getItemRaw(key);
      }
    }
  });

  assert.deepEqual(await driver.getItemRaw("7:avatar"), newer);
  const file = path.join(dir, "profile-pictures", "7", "avatar");
  assert.deepEqual(await fs.readFile(file), newer, "the new picture is the one kept");
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["avatar"], "no copy is left beside it");
  assert.equal(earlier.kept.has(`${PROFILE_PICTURES}:7:avatar`), false, "the old copy is gone");
});

test("without the volume no picture is saved or shown, and nothing lands on the server's disk", async (t) => {
  const { dir, folder } = await volume(t, { mounted: false });
  const earlier = earlierStorage({ [`${PROFILE_PICTURES}:7:avatar`]: PICTURE });
  const driver = profilePictureDriver({ folder, earlier });

  await assert.rejects(driver.setItemRaw("9:avatar", PICTURE), { statusCode: 503, code: "files_unavailable" });
  await assert.rejects(driver.getItemRaw("7:avatar"), { statusCode: 503, code: "files_unavailable" });
  assert.deepEqual(await fs.readdir(dir), [], "the unmounted folder stays empty");
  assert.equal(earlier.kept.has(`${PROFILE_PICTURES}:7:avatar`), true, "the old copy waits for the volume");
});

test("only a person's picture is reachable: other names are refused", async (t) => {
  const { folder } = await volume(t);
  const driver = profilePictureDriver({ folder, earlier: earlierStorage() });
  for (const key of ["..:avatar", "7:..", "7/../x", "", "7:av atar"]) {
    await assert.rejects(driver.setItemRaw(key, PICTURE), /isn't a profile picture's name/u, key);
  }
});

// The files key, kept in memory as the database keeps it (tests/server/filesKeys.integration.test.js).
const keptKeys = new Map();
const keys = Object.freeze({
  async keep(bucket, record) {
    if (!keptKeys.has(bucket)) keptKeys.set(bucket, record);
    return keptKeys.get(bucket);
  }
});

/** A server whose files are in the files bucket (D-91): its own folder here, and the pictures' driver as FilesFeature mounts it. */
async function bucketServer(t, s3, earlier) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-pictures-bucket-"));
  const volume = createFilesVolume({ env: { ...s3.env, MERCBOT_FILES_DIR: folder }, folder, keys, log: () => {} });
  const store = createFileStore({ root: folder, fallback: folder, volume, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  t.after(async () => {
    await volume.stop();
    await fs.rm(folder, { recursive: true, force: true });
  });
  assert.equal(await volume.available(), true);
  return profilePictureDriver({ folder: store.profilePicturesFolder, saved: store.settleProfilePicture, earlier, exists: store.profilePictureExists });
}

test("whether a person has a picture is one list of their folder in the files bucket, never a read of the picture", async (t) => {
  const s3 = await startS3Bucket(t);
  const earlier = earlierStorage({ [`${PROFILE_PICTURES}:8:avatar`]: PICTURE });
  await (await bucketServer(t, s3, earlier)).setItemRaw("7:avatar", PICTURE);
  // Another server, which has never seen it.
  const other = await bucketServer(t, s3, earlier);
  /** What hasItem answers, and the bucket requests it sent, by kind. */
  const asked = async (key) => {
    const before = s3.requests.length;
    const has = await other.hasItem(key);
    return { has, requests: s3.requests.slice(before).map((one) => (one.path.includes("list-type=2") ? "list" : one.method)) };
  };
  assert.deepEqual(await asked("7:avatar"), { has: true, requests: ["list"] });
  assert.deepEqual(await asked("9:avatar"), { has: false, requests: ["list"] });
  // One kept before the volume (JSKIT's own storage) is there too, and stays where it is until it's read.
  assert.deepEqual(await asked("8:avatar"), { has: true, requests: ["list"] });
  assert.equal(earlier.kept.has(`${PROFILE_PICTURES}:8:avatar`), true);
  // Read, it comes whole.
  assert.deepEqual(await other.getItemRaw("7:avatar"), PICTURE);
});
