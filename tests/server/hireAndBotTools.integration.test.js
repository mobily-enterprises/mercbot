import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { APPROVAL_OPTIONS } from "../../packages/bots/src/server/botActions.js";
import { GALLERY } from "../../packages/bots/src/server/templates.js";
import { botsOf, homeOfPeople, startBotsService } from "../support/botDoubles.mjs";
import { memberOptions, startBotParts } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// manage's bot actions (hireTools.js), in the person's own turn, as the person, through the bots service as a server
// wires it: propose_bots shows one to three templates on a Hire card (a "hire" message) whose Add is the person's own,
// through Add bots' route (addBots), and adds nothing itself; rename_bot, set_bot_tone (owners alone) and resume_bot are
// done at once through Team's and the bot card's own functions and said in a line whose Undo (`body.undo`) the page runs
// through Classic's routes; archive_bot and add_knowledge are only ever a card, whose yes does it as the person who said
// it, through the same functions. Who may is Classic's: the bot's maker and the home's owners and admins; a bot's tone,
// the home's owners. A stand-in for the model; no provider. The file's tests share one home: Anna its owner, Ben a member
// and Cara an admin, with Mercbot (its main bot, which they ask, in a room of the three) and bots each test makes.

let calls = [];
const answers = [];
const cleanups = [];
let world = null;

before(async () => {
  const cleanup = { after: (work) => cleanups.push(work) };
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const parts = await startBotParts(knex, cleanup);
  const store = fileStoreIn(await tempFolder(cleanup, "mercbot-hire-tools-"));
  const pages = { pathChanged: async () => {}, pathsChanged: async () => {}, copied: async () => {} };
  const bots = startBotsService(cleanup, {
    knex,
    ...parts,
    files: { store, pages },
    reply: async (_bot, _history, tools) => {
      for (const [tool, input] of calls) answers.push(await tools[tool].execute(input));
      calls = [];
      return { text: "OK.", transcript: [] };
    }
  });
  const kit = { knex, cleanup };
  const { homeId, people: [anna, ben, cara] } = await homeOfPeople(kit, ["Anna", "Ben", { name: "Cara", role: "admin" }]);
  const [mercbot] = await botsOf(kit, homeId, anna, ["Mercbot"]);
  await knex("bots").where({ id: mercbot }).update({ is_main: true });
  const { id: roomId, chatBotIds } = await seedChat(knex, { homeId, kind: "private", title: "Crew", people: [anna, ben, cara], bots: [mercbot], madeBy: anna });
  await knex("conversations").where({ id: roomId }).update({ lead_chat_bot_id: chatBotIds.get(String(mercbot)) });
  world = { knex, bots, store, homeId, anna, ben, cara, mercbot, roomId };
});
after(async () => {
  while (cleanups.length) await cleanups.pop()();
});

const as = (person) => memberOptions({ userId: person, homeId: world.homeId });
let made = 0;
/** A bot of the home's own for a test, made by `madeBy`, with a name no other test's bot has. */
async function newBot(name, madeBy) {
  made += 1;
  const [id] = await botsOf({ knex: world.knex }, world.homeId, madeBy, [`${name}${made}`]);
  return { id, name: `${name}${made}` };
}
/** `person` asks Mercbot in the room, whose turn calls manage with `input`: what manage answered. */
async function ask(person, input) {
  const { bots, roomId, mercbot } = world;
  calls = [["manage", input]];
  const sent = await bots.chat.sendMessage(roomId, { text: `<@bot:${mercbot}> please` }, as(person));
  await bots.chat.reply(roomId, { afterMessageId: sent.messages.at(-1).id }, undefined, as(person));
  await bots.drain();
  return answers.at(-1);
}
const botRow = (id) => world.knex("bots").where({ id }).first();
/** The newest message of a kind in the room. */
const newest = (kind) => world.knex("messages").where({ conversation_id: world.roomId, kind }).orderBy("id", "desc").first();
/** The newest line with an Undo in the room: its words and its Undo. */
async function undoLine() {
  const line = await world.knex("messages").where({ conversation_id: world.roomId, kind: "event" }).whereRaw("body->'undo' is not null").orderBy("id", "desc").first();
  return line ? { text: line.body.text, undo: line.body.undo } : null;
}
/** A line's Undo, as the page runs it, through the functions Classic's routes call, as `person`. */
function runUndo(undo, person) {
  const { bots } = world;
  if (undo.op === "renameBot") return bots.updateBot(undo.botId, { name: undo.name }, as(person));
  if (undo.op === "botTone") return bots.updateBot(undo.botId, { tone: undo.tone }, memberOptions({ userId: person, homeId: world.homeId, permissions: ["homes.tone.change"] }));
  if (undo.op === "archiveBot") return bots.archiveBot(undo.botId, as(person));
  throw new Error(`No undo ${undo.op} here.`);
}
/** The person answers the newest card: its yes or its no. */
async function answerCard(person, yes = true) {
  const card = await newest("choice");
  return world.bots.chat.answerChoice(world.roomId, card.id, [yes ? APPROVAL_OPTIONS[0] : APPROVAL_OPTIONS[1]], as(person));
}

const [FIRST, SECOND] = GALLERY;

test("propose_bots without templates answers the ones to choose from, and shows nothing", async () => {
  const before = (await newest("hire"))?.id;
  const answer = await ask(world.ben, { action: "propose_bots" });
  assert.equal(answer.status, "choose");
  assert.ok(answer.mercbots.includes(`${FIRST.name} (${FIRST.tag}): ${FIRST.description}`));
  assert.equal((await newest("hire"))?.id, before, "no Hire card");
});

test("propose_bots shows its bots on a Hire card for the person, adds none, and the card's Add adds one through Add bots", async () => {
  const count = async () => Number((await world.knex("bots").where({ workspace_id: world.homeId }).count({ n: "*" }).first()).n);
  const bots = await count();
  const answer = await ask(world.ben, { action: "propose_bots", templates: [FIRST.name, SECOND.slug], text: "For the shop's bookkeeping" });
  assert.equal(answer.status, "card shown");
  const card = await newest("hire");
  assert.deepEqual({ text: card.body.text, for: card.body.for, bots: card.body.bots.map(({ key, library, inHome }) => ({ key, library, inHome })) }, {
    text: "For the shop's bookkeeping",
    for: { id: world.ben, name: "Ben" },
    bots: [{ key: `library:${FIRST.slug}`, library: FIRST.slug, inHome: false }, { key: `library:${SECOND.slug}`, library: SECOND.slug, inHome: false }]
  });
  assert.equal(await count(), bots, "nothing is added without Add");
  const added = await world.bots.addBots({ bots: [{ library: card.body.bots[0].library }] }, as(world.ben));
  assert.equal(added.added.length, 1);
  assert.equal(await count(), bots + 1);
  // Asked again, the bot added shows as in the home; one alone already in it is refused.
  await ask(world.ben, { action: "propose_bots", templates: [FIRST.slug, SECOND.slug] });
  assert.deepEqual((await newest("hire")).body.bots.map((bot) => bot.inHome), [true, false]);
  assert.deepEqual(await ask(world.ben, { action: "propose_bots", templates: [FIRST.tag] }), {
    error: `${FIRST.name} is in this home already: the person can message it.`
  });
});

test("propose_bots refuses a template there isn't, and more than three", async () => {
  assert.deepEqual(await ask(world.ben, { action: "propose_bots", templates: ["Nonesuch"] }), {
    error: "There's no bot template called \"Nonesuch\". Call propose_bots without templates to see the ones there are."
  });
  const four = GALLERY.slice(0, 4).map((template) => template.slug);
  assert.deepEqual(await ask(world.ben, { action: "propose_bots", templates: four }), { error: "Suggest at most 3 bots." });
});

test("renaming a bot is done at once by its maker, said with Undo, and its Undo puts the name back", async () => {
  const penny = await newBot("Penny", world.ben);
  const answer = await ask(world.ben, { action: "rename_bot", bot: penny.name, name: "Pepper" });
  assert.equal(answer.status, "done");
  assert.equal((await botRow(penny.id)).name, "Pepper");
  const line = await undoLine();
  assert.deepEqual(line, { text: `Renamed ${penny.name} to Pepper`, undo: { op: "renameBot", botId: penny.id, name: penny.name } });
  await runUndo(line.undo, world.ben);
  assert.equal((await botRow(penny.id)).name, penny.name);
});

test("a member who didn't make the bot is refused its rename in Classic's words, and nothing changes", async () => {
  const quill = await newBot("Quill", world.anna);
  assert.deepEqual(await ask(world.ben, { action: "rename_bot", bot: quill.name, name: "Feather" }), {
    error: `Only the person who made ${quill.name} and the home's owners and admins can rename it.`
  });
  assert.equal((await botRow(quill.id)).name, quill.name);
  // An admin may, as on its card.
  assert.equal((await ask(world.cara, { action: "rename_bot", bot: quill.name, name: `${quill.name}x` })).status, "done");
});

test("a bot's tone is the home's owners': done at once with Undo for Anna, refused to an admin", async () => {
  const sage = await newBot("Sage", world.ben);
  assert.deepEqual(await ask(world.cara, { action: "set_bot_tone", bot: sage.name, tone: "serious" }), {
    error: "Only the home's owners can change a bot's tone, on its card. Say so: it wasn't changed."
  });
  assert.equal((await botRow(sage.id)).tone, null);
  assert.equal((await ask(world.anna, { action: "set_bot_tone", bot: sage.name, tone: "serious" })).status, "done");
  assert.equal((await botRow(sage.id)).tone, "serious");
  const line = await undoLine();
  assert.deepEqual(line, { text: `${sage.name} sounds Serious now`, undo: { op: "botTone", botId: sage.id, tone: "home" } });
  await runUndo(line.undo, world.anna);
  assert.equal((await botRow(sage.id)).tone, null);
});

test("an archived bot is brought back at once, said with Undo, which archives it again", async () => {
  const rex = await newBot("Rex", world.ben);
  await world.bots.archiveBot(rex.id, as(world.ben));
  assert.equal((await ask(world.ben, { action: "resume_bot", bot: rex.name })).status, "done");
  assert.equal((await botRow(rex.id)).archived_at, null);
  const line = await undoLine();
  assert.deepEqual(line, { text: `Brought ${rex.name} back`, undo: { op: "archiveBot", botId: rex.id } });
  await runUndo(line.undo, world.ben);
  assert.notEqual((await botRow(rex.id)).archived_at, null);
  assert.equal((await ask(world.ben, { action: "resume_bot", bot: rex.name })).status, "done");
  assert.equal((await ask(world.ben, { action: "resume_bot", bot: rex.name })).status, "unchanged");
});

test("archiving a bot is only ever a card: nothing changes until the person's yes, which archives it as them", async () => {
  const otto = await newBot("Otto", world.ben);
  assert.equal((await ask(world.ben, { action: "archive_bot", bot: otto.name })).status, "waiting_for_approval");
  const card = await newest("choice");
  assert.deepEqual({ action: card.body.action, for: card.body.for.id }, { action: { id: "archive_bot", args: { botId: otto.id, name: otto.name } }, for: world.ben });
  assert.equal((await botRow(otto.id)).archived_at, null);
  await answerCard(world.ben);
  assert.notEqual((await botRow(otto.id)).archived_at, null);
});

test("archiving is refused in words for the main bot and for a member who didn't make the bot, with no card", async () => {
  const before = (await newest("choice"))?.id;
  const ada = await newBot("Ada", world.anna);
  assert.deepEqual(await ask(world.ben, { action: "archive_bot", bot: ada.name }), {
    error: `Only the person who made ${ada.name} and the home's owners and admins can archive it.`
  });
  assert.deepEqual(await ask(world.anna, { action: "archive_bot", bot: "Mercbot" }), {
    error: "Mercbot is this home's main bot, so it can't be archived. Another bot must be the main bot first, in Settings."
  });
  assert.equal((await newest("choice"))?.id, before, "no card");
});

test("adding knowledge is a card showing exactly the text and which bot; its yes adds it, its no adds nothing", async () => {
  const kay = await newBot("Kay", world.ben);
  const text = "Opening hours: 9 to 5, Monday to Friday.";
  assert.equal((await ask(world.ben, { action: "add_knowledge", bot: kay.name, text, name: "Hours" })).status, "waiting_for_approval");
  const card = await newest("choice");
  assert.deepEqual({ question: card.body.question, change: card.body.change }, {
    question: `Add this to ${kay.name}'s knowledge as “Hours”? ${kay.name} will use it when it helps.`,
    change: { before: "", after: text }
  });
  const pieces = () => world.knex("bot_knowledge").where({ bot_id: kay.id }).select("title", "kind", "text", "file_path");
  assert.deepEqual(await pieces(), []);
  await answerCard(world.ben, false);
  assert.deepEqual(await pieces(), []);
  await ask(world.ben, { action: "add_knowledge", bot: kay.name, text, name: "Hours" });
  await answerCard(world.ben);
  assert.deepEqual(await pieces(), [{ title: "Hours", kind: "text", text, file_path: null }]);
});

test("a file of the chat's goes into the bot's Knowledge folder on the yes, and becomes what it knows", async () => {
  const lou = await newBot("Lou", world.ben);
  const chatPlace = world.store.placeFor({ homeId: world.homeId, chatId: world.roomId, chatKind: "private", botId: world.mercbot });
  await world.store.write(chatPlace, "/files/chat/prices.txt", "Tea 3, coffee 4.");
  await ask(world.ben, { action: "add_knowledge", bot: lou.name, path: "/files/chat/prices.txt" });
  assert.equal((await newest("choice")).body.question, `Add prices.txt (/files/chat/prices.txt) to ${lou.name}'s knowledge? ${lou.name} will read it and use it when it helps.`);
  await answerCard(world.ben);
  assert.deepEqual(await world.knex("bot_knowledge").where({ bot_id: lou.id }).select("title", "kind", "file_path"), [
    { title: "prices.txt", kind: "file", file_path: "/files/bot/Knowledge/prices.txt" }
  ]);
  const copied = await world.store.existingFile(world.store.botPlace({ homeId: world.homeId, botId: lou.id }), "/files/bot/Knowledge/prices.txt");
  assert.ok(copied.real);
});

test("knowledge is its maker's and the home's owners' and admins' to add: a member who didn't make the bot is refused", async () => {
  const mo = await newBot("Mo", world.anna);
  assert.deepEqual(await ask(world.ben, { action: "add_knowledge", bot: mo.name, text: "Something" }), {
    error: `Only the person who made ${mo.name} and the home's owners and admins can change what it knows.`
  });
});

test("a card's yes from someone who may no longer change the bot copies no file into its Knowledge folder", async () => {
  const nell = await newBot("Nell", world.ben);
  const chatPlace = world.store.placeFor({ homeId: world.homeId, chatId: world.roomId, chatKind: "private", botId: world.mercbot });
  await world.store.write(chatPlace, "/files/chat/menu.txt", "Soup 5, bread 2.");
  assert.equal((await ask(world.ben, { action: "add_knowledge", bot: nell.name, path: "/files/chat/menu.txt" })).status, "waiting_for_approval");
  // Before Ben's yes, the bot became Anna's: Ben may no longer change what it knows.
  await world.knex("bots").where({ id: nell.id }).update({ made_by: world.anna });
  await answerCard(world.ben);
  const said = await newest("event");
  assert.deepEqual({ text: said.body.text, detail: said.body.detail }, {
    text: `${nell.name} wasn't given it`,
    detail: `Only the person who made ${nell.name} and the home's owners and admins can change what it knows.`
  });
  await assert.rejects(world.store.existingFile(world.store.botPlace({ homeId: world.homeId, botId: nell.id }), "/files/bot/Knowledge/menu.txt"));
  assert.deepEqual(await world.knex("bot_knowledge").where({ bot_id: nell.id }).select("id"), []);
});

test("propose_bots a second time in one reply answers that the Hire card is shown already, and the reply has one card", async () => {
  const { bots, roomId, mercbot, knex } = world;
  const hires = async () => Number((await knex("messages").where({ conversation_id: roomId, kind: "hire" }).count({ n: "*" }).first()).n);
  const before = await hires();
  calls = [["manage", { action: "propose_bots", templates: [SECOND.slug] }], ["manage", { action: "propose_bots", templates: [SECOND.slug] }]];
  const sent = await bots.chat.sendMessage(roomId, { text: `<@bot:${mercbot}> please` }, as(world.ben));
  await bots.chat.reply(roomId, { afterMessageId: sent.messages.at(-1).id }, undefined, as(world.ben));
  await bots.drain();
  assert.deepEqual(answers.slice(-2).map((answer) => answer.status), ["card shown", "already shown"]);
  assert.deepEqual(answers.at(-1), { status: "already shown", note: "The Hire card is under your message already." });
  assert.equal(await hires(), before + 1);
});

test("add_knowledge refuses both text and a path, and neither, with no card", async () => {
  const before = (await newest("choice"))?.id;
  const vi = await newBot("Vi", world.ben);
  const refusal = { error: "Give add_knowledge either the text (text) or a file's path (path), not both." };
  assert.deepEqual(await ask(world.ben, { action: "add_knowledge", bot: vi.name, text: "Hours", path: "/files/chat/prices.txt" }), refusal);
  assert.deepEqual(await ask(world.ben, { action: "add_knowledge", bot: vi.name }), refusal);
  assert.equal((await newest("choice"))?.id, before, "no card");
});

test("add_knowledge refuses a path outside the chat's, the bot's and the shared files, with no card", async () => {
  const before = (await newest("choice"))?.id;
  const wes = await newBot("Wes", world.ben);
  assert.deepEqual(await ask(world.ben, { action: "add_knowledge", bot: wes.name, path: "/etc/passwd" }), {
    error: "Name a file in /files/chat, /files/bot or /files/shared."
  });
  assert.equal((await newest("choice"))?.id, before, "no card");
});
