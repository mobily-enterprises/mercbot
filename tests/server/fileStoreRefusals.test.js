import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { FilesError, createFileStore } from "../../packages/files/src/server/fileStore.js";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// The file store's refusals a person reads when what they asked for can't be done: a home's own storage that doesn't
// answer (D-80), a folder made outside the place's folders, and a file named where a folder is wanted.

const NOT_ANSWERING = {
  name: "FilesError",
  statusCode: 503,
  code: "files_storage_not_answering",
  message: "This home's storage isn't answering right now. Try again in a few minutes."
};
const NOT_FOLDER = { name: "FilesError", statusCode: 400, code: "files_not_folder", message: "That's a file, not a folder." };

/**
 * A store whose home 7 keeps its files in storage of its own (`dir`, kept by `tree`), and the homes `explain` was asked
 * about; `explain` does what `why` does (nothing: the store says its own words).
 */
async function ownStorageStore(context, { tree, why = async () => {} }) {
  const dir = await tempFolder(context, "mercbot-own-storage-");
  const volume = await tempFolder(context, "mercbot-volume-");
  const explained = [];
  const store = createFileStore({
    root: "",
    fallback: volume,
    ownStorage: async () => ({ dir, tree }),
    settle: async () => {},
    explain: async (homeId) => {
      explained.push(homeId);
      await why(homeId);
    }
  });
  return { store, explained, place: store.placeFor({ homeId: 7, chatId: 3, chatKind: "public" }) };
}

const answering = { pull: async () => {} };

test("a home's own storage that fails to send its files is refused as not answering, after asking why", async (context) => {
  const { store, explained, place } = await ownStorageStore(context, { tree: { pull: async () => { throw new Error("EIO"); } } });
  await assert.rejects(store.list(place), NOT_ANSWERING);
  assert.deepEqual(explained, ["7"]);
});

test("a home's own storage whose folders can't be made (an I/O error) is refused as not answering, after asking why", async (context) => {
  const { store, explained, place } = await ownStorageStore(context, { tree: answering });
  context.mock.method(fs, "mkdir", async () => { throw Object.assign(new Error("input/output error"), { code: "EIO" }); });
  await assert.rejects(store.list(place), NOT_ANSWERING);
  assert.deepEqual(explained, ["7"]);
});

test("a home's own storage whose mount went away is refused as not answering, after asking why", async (context) => {
  const { store, explained, place } = await ownStorageStore(context, { tree: answering });
  context.mock.method(fs, "mkdir", async () => { throw Object.assign(new Error("transport endpoint is not connected"), { code: "ENOTCONN" }); });
  await assert.rejects(store.list(place), NOT_ANSWERING);
  assert.deepEqual(explained, ["7"]);
});

test("a folder that can't be made for another reason fails as it is, without asking the storage why", async (context) => {
  const { store, explained, place } = await ownStorageStore(context, { tree: answering });
  context.mock.method(fs, "mkdir", async () => { throw Object.assign(new Error("permission denied"), { code: "EACCES" }); });
  await assert.rejects(store.list(place), { code: "EACCES", message: "permission denied" });
  assert.deepEqual(explained, []);
});

test("a home's own storage that knows why it doesn't answer says its own words instead", async (context) => {
  const signIn = new FilesError(409, "Sign in to Google Drive again.", { code: "files_drive_sign_in" });
  const failing = { pull: async () => { throw new Error("EIO"); } };
  const { store, explained, place } = await ownStorageStore(context, { tree: failing, why: async () => { throw signIn; } });
  await assert.rejects(store.list(place), (error) => error === signIn);
  assert.deepEqual(explained, ["7"]);
});

test("a folder made outside the place's folders is refused, naming the folders it can go in", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-store-"));
  await assert.rejects(store.makeFolder(store.placeFor({ homeId: 4, chatId: 9, chatKind: "public", botId: 2 }), "/etc/x"), {
    name: "FilesError",
    statusCode: 400,
    code: "files_folder_destination_invalid",
    message: "Folders can only go in /files/chat, /files/bot or /files/shared."
  });
  await assert.rejects(store.makeFolder(store.homePlace(4), "/files/bot/x"), {
    name: "FilesError",
    statusCode: 400,
    code: "files_folder_destination_invalid",
    message: "Folders can only go in /files/shared."
  });
});

test("listing a file as a folder is refused: it's a file, not a folder", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-store-"));
  const place = store.homePlace(4);
  const real = await store.resolve(place, "/files/shared/plan.txt");
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, "Rome in May");
  await assert.rejects(store.listFolder(place, "/files/shared/plan.txt"), NOT_FOLDER);
});

test("copying into a file as if it were a folder is refused: it's a file, not a folder", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-store-"));
  const place = store.homePlace(4);
  for (const [at, text] of [["/files/shared/plan.txt", "Rome in May"], ["/files/shared/notes.txt", "notes"]]) {
    const real = await store.resolve(place, at);
    await fs.mkdir(path.dirname(real), { recursive: true });
    await fs.writeFile(real, text);
  }
  await assert.rejects(store.transfer({ from: { place, path: "/files/shared/notes.txt" }, to: { place, folder: "/files/shared/plan.txt" } }), NOT_FOLDER);
  assert.equal(await fs.readFile(await store.resolve(place, "/files/shared/plan.txt", { reading: true }), "utf8"), "Rome in May", "the file is left as it was");
});
