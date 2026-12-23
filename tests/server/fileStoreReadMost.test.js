import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// A file read with a most (readFound, readBytes): its bytes when it holds at most that many, else no bytes and its size,
// so a caller with a limit never holds more than it in memory.

/** A home's chat 3 folder in a store of the test's own, with `name` written there holding `size` bytes. */
async function fileOf(context, name, size) {
  const store = fileStoreIn(await tempFolder(context, "mercbot-read-most-"));
  const place = store.placeFor({ homeId: 7, chatId: 3, chatKind: "public" });
  await store.prepare(place);
  const real = await store.resolve(place, `/files/chat/${name}`);
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, Buffer.alloc(size, 0x61));
  return { store, place, virtualPath: `/files/chat/${name}` };
}

test("a file of exactly the most bytes is read whole", async (context) => {
  const { store, place, virtualPath } = await fileOf(context, "fits.txt", 64);
  assert.deepEqual(await store.readBytes(place, virtualPath, { most: 64 }), { bytes: Buffer.alloc(64, 0x61), size: 64 });
});

test("a file one byte over the most answers no bytes, and its size", async (context) => {
  const { store, place, virtualPath } = await fileOf(context, "over.txt", 65);
  assert.deepEqual(await store.readBytes(place, virtualPath, { most: 64 }), { bytes: null, size: 65 });
});
