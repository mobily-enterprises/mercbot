import assert from "node:assert/strict";
import { mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { __testables } from "../../packages/computer/src/server/computers.js";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

const { browserFile } = __testables;

// D-187: a bot gives a page one of its chat's files (use_web_page's upload). The page's browser runs in the computer's
// sandbox, beside its profile (/profile: the sign-ins made on it, a coding tool's), and a bot's command can make a link
// among the chat's files that leads there in that sandbox. So the browser is given a copy of the file this server read
// itself, from the chat's folders and never through a link, where nothing the bot runs can change it.

/** A chat's files on a volume of the test's own, and the computer's shared folder (/io in its sandbox). */
async function chatComputer(context) {
  const volume = await tempFolder(context, "mb-uploads-");
  const store = fileStoreIn(volume);
  const place = { workspaceId: "3", chatId: "7", chatKind: "public" };
  const dirs = await store.prepare(store.placeFor({ homeId: "3", chatId: "7", chatKind: "public" }));
  const io = path.join(volume, "io");
  await mkdir(io);
  const given = browserFile({
    files: { store },
    placeOf: async (computerId) => (computerId === "7" ? place : null),
    shared: (computerId, name) => (computerId === "7" ? { file: path.join(io, name), inside: `/io/${name}` } : null)
  });
  return { given, chat: dirs.chat, io };
}

test("a page is given a copy of one of the chat's files, read by this server, which a later change to the file leaves as it was", async (context) => {
  const { given, chat, io } = await chatComputer(context);
  await mkdir(path.join(chat, "Uploads"));
  await writeFile(path.join(chat, "Uploads", "poster.png"), "the poster");

  const inside = await given("7", "/files/chat/Uploads/poster.png");
  await writeFile(path.join(chat, "Uploads", "poster.png"), "changed afterwards");

  assert.match(inside, /^\/io\/upload-[0-9a-f]{16}\/poster\.png$/u);
  assert.equal(await readFile(path.join(io, inside.slice("/io/".length)), "utf8"), "the poster");
});

test("a link among the chat's files is never given to a page, wherever it leads, nor a file outside the chat's folders", async (context) => {
  const { given, chat, io } = await chatComputer(context);
  await writeFile(path.join(chat, "real.png"), "a picture");
  // In the computer's sandbox these lead to its browser's sign-ins and a coding tool's.
  await symlink("/profile/Default/Cookies", path.join(chat, "cookies.png"));
  await symlink("/profile/.coding", path.join(chat, "coding"));
  await symlink("real.png", path.join(chat, "same.png"));
  const refused = {
    "/files/chat/cookies.png": "files_file_gone",
    "/files/chat/coding/.claude/.credentials.json": "files_file_gone",
    "/files/chat/same.png": "files_file_gone",
    "/files/chat/../../profile/Default/Cookies": "files_path_outside",
    "/files/bot/logo.png": "files_path_outside"
  };
  for (const [file, code] of Object.entries(refused)) {
    await assert.rejects(given("7", file), { code }, file);
  }
  assert.deepEqual(await readdir(io), [], "nothing was given to the browser");
});

// The shared folder is the sandbox's to change as well: code running there (a page that took over the browser) can leave
// a link in it to a folder of this server's, which the next copy must never be written through.
test("a link the computer's sandbox left in its shared folder is never written through: the copy goes in a folder of its own", async (context) => {
  const { given, chat, io } = await chatComputer(context);
  await writeFile(path.join(chat, "poster.png"), "the poster");
  const outside = await tempFolder(context, "mb-uploads-outside-");
  // An absolute link, as the sandbox's /io/uploads made to lead to this server's own folder.
  await symlink(outside, path.join(io, "uploads"));

  const inside = await given("7", "/files/chat/poster.png");

  assert.deepEqual(await readdir(outside), [], "nothing was written where the link leads");
  assert.equal(await readFile(path.join(io, inside.slice("/io/".length)), "utf8"), "the poster");
});
