import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// manage's file actions (assistantTools.js, roomTools.js): a bot makes a folder or renames a file where it is when the person asks, at once, through
// the files store the file browser's routes use, and says it in a line whose Undo (`body.undo`) the page runs through
// those routes, here through what they call; deleting is only ever a card, and nothing goes before the person's yes.
// A stand-in for the model; no provider. The file's tests share one home: Anna, with Chef in her public room Studio and
// her private chat Notes; each test makes its own files.

let calls = [];
const answers = [];
const sharedCleanups = [];
let world = null;

before(async () => {
  const cleanup = { after: (work) => sharedCleanups.push(work) };
  const store = fileStoreIn(await tempFolder(cleanup, "mercbot-file-change-"));
  const pages = { pathChanged: async () => {}, pathsChanged: async () => {}, copied: async () => {} };
  const kit = await startChatTurns(cleanup, {
    files: { store, pages },
    reply: async (_bot, _history, tools) => {
      for (const [tool, input] of calls) answers.push(await tools[tool].execute(input));
      calls = [];
      return { text: "OK.", transcript: [] };
    }
  });
  const { homeId, people: [anna] } = await homeOfPeople(kit, ["Anna"]);
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const studio = await seedChat(kit.knex, { homeId, kind: "public", title: "Studio", people: [anna], bots: [chef] });
  const notes = await seedChat(kit.knex, { homeId, kind: "private", title: "Notes", people: [anna], bots: [chef] });
  world = { kit, store, homeId, anna, chef, studio: studio.id, notes: notes.id };
});
after(async () => {
  while (sharedCleanups.length) await sharedCleanups.pop()();
});

const as = (person) => memberOptions({ userId: person, homeId: world.homeId });
/** Chef's place in a chat as the file browser's routes open it (?chat=&bot=): what the page's Undo changes. */
const routePlace = (chatId = world.studio, chatKind = "public") =>
  world.store.widened(world.store.placeFor({ homeId: world.homeId, chatId, chatKind, botId: world.chef }));
const exists = async (at, place = routePlace()) => Boolean(await fs.lstat(await world.store.resolve(place, at, { reading: true })).catch(() => null));
async function write(at, text) {
  const file = await world.store.resolve(routePlace(), at);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}
/** Anna asks Chef in `chatId`, whose turn calls manage with `input`: what it answered. */
async function ask(input, chatId = world.studio) {
  const { kit, anna } = world;
  calls = [["manage", input]];
  const sent = await kit.turns.chat.sendMessage(chatId, { text: `<@bot:${world.chef}> please` }, as(anna));
  await kit.turns.chat.reply(chatId, { afterMessageId: sent.messages.at(-1).id }, undefined, as(anna));
  await kit.drain();
  return answers.at(-1);
}
async function undoLine(chatId = world.studio) {
  const line = await world.kit.knex("messages").where({ conversation_id: chatId, kind: "event" }).whereRaw("body->'undo' is not null").orderBy("id", "desc").first();
  return line ? { text: line.body.text, undo: line.body.undo } : null;
}
const newestCard = (chatId = world.studio) => world.kit.knex("messages").where({ conversation_id: chatId, kind: "choice" }).orderBy("id", "desc").first();

test("making a folder is done at once, said with Undo, and its Undo removes the folder while it's empty", async () => {
  const answer = await ask({ action: "make_folder", path: "/files/chat/Recipes" });
  assert.equal(answer.status, "done");
  assert.equal(await exists("/files/chat/Recipes"), true);
  const line = await undoLine();
  assert.deepEqual(line, {
    text: "Made the folder Recipes",
    undo: { op: "removeFolder", chatId: world.studio, botId: world.chef, path: "/files/chat/Recipes" }
  });
  // The page lists the folder first (filesApi.list) and removes it only when it's empty (filesApi.remove).
  const place = routePlace(line.undo.chatId);
  assert.deepEqual((await world.store.listFolder(place, line.undo.path)).entries, []);
  await world.store.remove(place, line.undo.path);
  assert.equal(await exists("/files/chat/Recipes"), false);
});

test("renaming a file keeps it in its folder, at once, and its Undo gives it its old name back", async () => {
  await write("/files/chat/draft.txt", "Soup");
  await ask({ action: "rename_file", path: "/files/chat/draft.txt", name: "soup.txt" });
  assert.deepEqual([await exists("/files/chat/draft.txt"), await exists("/files/chat/soup.txt")], [false, true]);
  const line = await undoLine();
  assert.deepEqual(line, {
    text: "Renamed draft.txt to soup.txt",
    undo: { op: "moveFile", chatId: world.studio, botId: world.chef, from: "/files/chat/soup.txt", to: "/files/chat/draft.txt" }
  });
  // As the file browser's move route does.
  await world.store.move(routePlace(line.undo.chatId), line.undo.from, line.undo.to);
  assert.deepEqual([await exists("/files/chat/draft.txt"), await exists("/files/chat/soup.txt")], [true, false]);
});

test("rename refuses a new name with a folder in it, and nothing moves", async () => {
  await write("/files/chat/stays.txt", "Stays");
  const answer = await ask({ action: "rename_file", path: "/files/chat/stays.txt", name: "/files/shared/stays.txt" });
  assert.deepEqual(answer, { error: "Give rename_file the new name alone, without a folder: it stays where it is. move_file moves it." });
  assert.equal(await exists("/files/chat/stays.txt"), true);
});

test("a folder in the home's files from a private chat is refused in the store's words (widening is the person's to do), and nothing is made", async () => {
  const answer = await ask({ action: "make_folder", path: "/files/shared/Private plans" }, world.notes);
  assert.equal(answer.error, "This is a private chat, so its bots only read /files/shared: what they make stays in /files/chat. Putting it where more people can open it is for a person to do.");
  assert.equal(await undoLine(world.notes), null);
  assert.equal(await exists("/files/shared/Private plans", routePlace(world.notes, "private")), false);
});

test("deleting is a card naming the file, and nothing goes until the person's yes", async () => {
  await write("/files/chat/old.txt", "Old");
  const answer = await ask({ action: "delete_file", path: "/files/chat/old.txt" });
  assert.equal(answer.status, "waiting_for_approval");
  const card = await newestCard();
  assert.deepEqual([card.body.action.id, card.body.question, card.body.for.id], ["delete_file", "Delete old.txt (/files/chat/old.txt)? This can't be undone.", world.anna]);
  assert.equal(await exists("/files/chat/old.txt"), true, "nothing goes until the yes");
  await world.kit.turns.chat.answerChoice(world.studio, String(card.id), ["Go ahead"], as(world.anna));
  assert.equal(await exists("/files/chat/old.txt"), false);
});

test("deleting a file that isn't there is refused with no card", async () => {
  const before = await newestCard();
  const answer = await ask({ action: "delete_file", path: "/files/chat/never.txt" });
  assert.deepEqual(answer, { error: "/files/chat/never.txt isn't there. list_files shows the files." });
  assert.equal((await newestCard())?.id, before?.id);
});
