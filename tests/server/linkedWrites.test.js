import assert from "node:assert/strict";
import { symlink } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// A bot's command can make links in its files, so a write lands where its links lead (fileStore.js landsWritable): one
// whose link leads out of every folder of its place is refused as outside the bot's files, before anything is written.
test("a write through a link that leads out of every folder of its place is refused as outside the bot's files", async (context) => {
  const dir = await tempFolder(context, "mercbot-linked-writes-");
  const files = fileStoreIn(path.join(dir, "files"));
  const chat = files.placeFor({ homeId: "7", chatId: "11", chatKind: "public", botId: "5" });
  const dirs = await files.prepare(chat);
  await symlink(dir, path.join(dirs.chat, "away"));
  await assert.rejects(files.resolve(chat, "/files/chat/away/planted.txt"), (error) => {
    assert.deepEqual(
      { status: error.status, code: error.code, message: error.message },
      { status: 400, code: "files_path_outside", message: "That's not one of the bot's files." }
    );
    return true;
  });
  assert.equal(await files.resolve(chat, "/files/chat/notes/new.txt"), path.join(dirs.chat, "notes", "new.txt"), "a write in the place's own folder still resolves");
});
