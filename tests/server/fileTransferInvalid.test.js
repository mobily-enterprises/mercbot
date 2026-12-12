import assert from "node:assert/strict";
import test from "node:test";
import { createFileTransfer } from "../../packages/files/src/server/fileTransfer.js";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// Copy to… and Move to… (D-120) asked for in a way that names no transfer: a mode that is neither copy nor move, or a
// place that is neither the home's files, a bot's nor a chat's. Refused before anything is read.

/** The transfer on a store of the test's own; nothing else is reached before these refusals. */
async function transferOf(context) {
  const store = fileStoreIn(await tempFolder(context, "mercbot-transfer-invalid-"));
  return createFileTransfer({ files: { store, pages: null, media: null }, records: null });
}

const home = { kind: "home" };

test("a transfer that is neither a copy nor a move is refused, asking which", async (context) => {
  const transfer = await transferOf(context);
  await assert.rejects(transfer.transfer({ homeId: "4", userId: "1", mode: "link", from: { place: home, path: "/files/shared/a.txt" }, to: { place: home, folder: "/files/shared/B" } }, {}), {
    name: "FilesError",
    statusCode: 400,
    code: "files_transfer_invalid",
    message: "Say whether to copy or move it."
  });
});

test("a transfer to a place that is neither the home's files, a bot's nor a chat's is refused, naming the places", async (context) => {
  const transfer = await transferOf(context);
  await assert.rejects(transfer.transfer({ homeId: "4", userId: "1", mode: "copy", from: { place: home, path: "/files/shared/a.txt" }, to: { place: { kind: "website" }, folder: "/files/shared" } }, {}), {
    name: "FilesError",
    statusCode: 400,
    code: "files_transfer_invalid",
    message: "Name a place: the home's files, a bot's or a chat's."
  });
});
