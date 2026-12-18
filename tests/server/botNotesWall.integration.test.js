import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { seedChat, seedChats } from "../support/chatFixtures.mjs";
import { memberOptions, startBotRecords } from "../support/botRecords.mjs";
import { botsOf, homeOfPeople } from "../support/homes.mjs";
import { plansDuring, queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Where a bot's notes are read (D-305): a note is the chat it was learned in's. A public room's are read in every chat
// of the bot; a private chat's in that chat and in other private chats whose people (now) were all in it, never in a
// public room and never in a chat with someone who wasn't there; another bot's never. Notes are seeded as rows and read
// through the model's reader for the bot in each chat, as a turn reads them.

let knex = null;
let records = null;
const stopping = [];

before(async () => {
  knex = await connectTestDatabase();
  records = await startBotRecords(knex, { after: (work) => stopping.push(work) });
});
after(async () => {
  while (stopping.length) await stopping.pop()();
  await knex.destroy();
});

const seedNote = async (homeId, botId, chatId, text, sources = []) => {
  await knex("bot_notes").insert({ workspace_id: homeId, bot_id: botId, conversation_id: chatId, text, source_chat_ids: sources });
};

/** The texts of the notes Chef's turn in `chatId`, asked by `askerId`, reads. */
const readIn = async ({ homeId, botId }, chatId, askerId) => {
  const reader = { context: records.readers.forBot({ homeId, botId, chatId, askerId }) };
  return (await records.notes.list(botId, reader)).map((note) => note.text).sort();
};

/**
 * The Rossi home: Anna, Xavier and Yara, the bots Chef and Pulse, a public room, a private chat of Anna and Xavier
 * (where Chef learned something), and the chats a note might reach from it.
 */
async function rossiHome(context) {
  const kit = { knex, cleanup: context };
  const { homeId, people: [anna, xavier, yara] } = await homeOfPeople(kit, ["Anna", "Xavier", "Yara"]);
  const [chef, pulse] = await botsOf(kit, homeId, anna, ["Chef", "Pulse"]);
  const chat = async (shape) => (await seedChat(knex, { homeId, bots: [chef, pulse], ...shape })).id;
  const chats = {
    room: await chat({ kind: "public", title: "Room", people: [anna, yara] }),
    learned: await chat({ kind: "private", title: "Learned", people: [anna, xavier] }),
    annaAlone: await chat({ kind: "private", title: "Anna alone", people: [anna] }),
    sameTwo: await chat({ kind: "private", title: "Same two", people: [anna, xavier] }),
    withYara: await chat({ kind: "private", title: "With Yara", people: [anna, yara] }),
    direct: (await seedChat(knex, { homeId, direct: { userId: anna, botId: chef } })).id,
    nobody: await chat({ kind: "private", title: "Nobody", people: [] })
  };
  await seedNote(homeId, chef, chats.learned, "Xavier is vegetarian");
  await seedNote(homeId, chef, chats.room, "The party is on the 14th");
  await seedNote(homeId, pulse, chats.learned, "Pulse's own note");
  return { homeId, anna, xavier, yara, chef, pulse, chats };
}

test("a private chat's note is read there and where only its people are, never in a public room or with someone who wasn't there", async (t) => {
  const home = await rossiHome(t);
  const chef = { homeId: home.homeId, botId: home.chef };
  const party = "The party is on the 14th";
  const vegetarian = "Xavier is vegetarian";
  assert.deepEqual(await readIn(chef, home.chats.learned, home.anna), [party, vegetarian], "where it was learned");
  assert.deepEqual(await readIn(chef, home.chats.annaAlone, home.anna), [party, vegetarian], "with fewer of its people");
  assert.deepEqual(await readIn(chef, home.chats.sameTwo, home.xavier), [party, vegetarian], "with the same people");
  assert.deepEqual(await readIn(chef, home.chats.direct, home.anna), [party, vegetarian], "in Anna's own chat with Chef");
  assert.deepEqual(await readIn(chef, home.chats.withYara, home.anna), [party], "never with Yara, who wasn't there");
  assert.deepEqual(await readIn(chef, home.chats.room, home.anna), [party], "never in a public room");
  assert.deepEqual(await readIn(chef, home.chats.nobody, home.anna), [party], "never in a private chat with no people");
});

test("adding someone who wasn't there stops a chat reading a private chat's notes; removing them brings them back; its own stay", async (t) => {
  const home = await rossiHome(t);
  const chef = { homeId: home.homeId, botId: home.chef };
  await seedNote(home.homeId, home.chef, home.chats.annaAlone, "Anna takes her coffee black");
  const before = await readIn(chef, home.chats.annaAlone, home.anna);
  assert.ok(before.includes("Xavier is vegetarian"), "Anna alone reads Learned's note");
  await knex("chat_people").insert({ conversation_id: home.chats.annaAlone, workspace_id: home.homeId, user_id: home.yara });
  const joined = await readIn(chef, home.chats.annaAlone, home.anna);
  assert.ok(!joined.includes("Xavier is vegetarian"), "with Yara in it, not any more");
  assert.ok(joined.includes("Anna takes her coffee black"), "its own note stays");
  await knex("chat_people").where({ conversation_id: home.chats.annaAlone, user_id: home.yara }).delete();
  assert.ok((await readIn(chef, home.chats.annaAlone, home.anna)).includes("Xavier is vegetarian"), "Yara gone, it's back");
});

test("a public room's note is read in every chat of the bot, and another bot's notes never", async (t) => {
  const home = await rossiHome(t);
  for (const [name, chatId] of Object.entries(home.chats)) {
    const read = await readIn({ homeId: home.homeId, botId: home.chef }, chatId, home.anna);
    assert.ok(read.includes("The party is on the 14th"), `the room's note in ${name}`);
    assert.ok(!read.includes("Pulse's own note"), `never Pulse's note in ${name}`);
  }
  assert.deepEqual(await readIn({ homeId: home.homeId, botId: home.pulse }, home.chats.learned, home.anna), ["Pulse's own note"], "Pulse reads its own");
});

test("deleting a chat forgets the notes learned in it", async (t) => {
  const home = await rossiHome(t);
  await knex("conversations").where({ id: home.chats.room }).delete();
  assert.deepEqual(await readIn({ homeId: home.homeId, botId: home.chef }, home.chats.learned, home.anna), ["Xavier is vegetarian"]);
});

test("a person reads the notes of the chats they can open", async (t) => {
  const home = await rossiHome(t);
  const asPerson = (userId) => memberOptions({ homeId: home.homeId, userId });
  const yaraSees = (await records.notes.list(home.chef, asPerson(home.yara))).map((note) => note.text);
  assert.deepEqual(yaraSees, ["The party is on the 14th"], "Yara wasn't in Learned");
  const xavierSees = (await records.notes.list(home.chef, asPerson(home.xavier))).map((note) => note.text).sort();
  assert.deepEqual(xavierSees, ["The party is on the 14th", "Xavier is vegetarian"], "Xavier was");
});

test("a note made from another chat is read in a chat whose people are all in that chat too", async (t) => {
  const home = await rossiHome(t);
  await seedNote(home.homeId, home.chef, home.chats.annaAlone, "The cake is a surprise", [home.chats.learned]);
  const read = await readIn({ homeId: home.homeId, botId: home.chef }, home.chats.annaAlone, home.anna);
  assert.deepEqual(read, ["The cake is a surprise", "The party is on the 14th", "Xavier is vegetarian"]);
});

test("taking someone out of a note's source chat hides the note where they are, and bringing them back shows it", async (t) => {
  const home = await rossiHome(t);
  const chef = { homeId: home.homeId, botId: home.chef };
  await seedNote(home.homeId, home.chef, home.chats.sameTwo, "The cake is a surprise", [home.chats.learned]);
  await knex("chat_people").where({ conversation_id: home.chats.learned, user_id: home.xavier }).delete();
  assert.ok(!(await readIn(chef, home.chats.sameTwo, home.anna)).includes("The cake is a surprise"), "Xavier out of Learned: hidden in Same two");
  await knex("chat_people").insert({ conversation_id: home.chats.learned, workspace_id: home.homeId, user_id: home.xavier });
  assert.ok((await readIn(chef, home.chats.sameTwo, home.anna)).includes("The cake is a surprise"), "Xavier back: read again");
});

test("a note whose source chat was deleted stays hidden", async (t) => {
  const home = await rossiHome(t);
  const gone = (await seedChat(knex, { homeId: home.homeId, kind: "private", title: "Gone", people: [home.anna, home.xavier] })).id;
  await seedNote(home.homeId, home.chef, home.chats.sameTwo, "The cake is a surprise", [gone]);
  await knex("conversations").where({ id: gone }).delete();
  assert.deepEqual(await readIn({ homeId: home.homeId, botId: home.chef }, home.chats.sameTwo, home.anna), ["The party is on the 14th", "Xavier is vegetarian"]);
});

test("the memory's reader never reads a public room's note made from a private chat", async (t) => {
  const home = await rossiHome(t);
  await seedNote(home.homeId, home.chef, home.chats.room, "The cake is a surprise", [home.chats.learned]);
  const memory = { context: records.readers.forHome({ homeId: home.homeId, botId: home.chef }) };
  assert.deepEqual((await records.notes.list(home.chef, memory)).map((note) => note.text), ["The party is on the 14th"]);
});

test("a turn's read of its bot's notes is one statement, however many notes and chats there are", async (t) => {
  const kit = { knex, cleanup: t };
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const reading = (await seedChat(knex, { homeId, kind: "private", title: "Reading", people: [anna], bots: [chef] })).id;
  const countAt = async (chatCount, notesPerChat) => {
    const chats = await seedChats(knex, homeId, Array.from({ length: chatCount }, (_, at) => ({
      kind: at % 2 ? "public" : "private", title: `Chat ${chatCount}-${at}`, people: at % 3 ? [anna, ben] : [anna], bots: [chef]
    })));
    await knex("bot_notes").insert(chats.flatMap((chatId) => Array.from({ length: notesPerChat }, (_, at) => ({
      workspace_id: homeId, bot_id: chef, conversation_id: chatId, text: `Fact ${chatId}-${at}`, source_chat_ids: chats
    }))));
    const reader = { context: records.readers.forBot({ homeId, botId: chef, chatId: reading, askerId: anna }) };
    return queriesDuring(knex, () => records.notes.list(chef, reader), { matching: /bot_notes/u });
  };
  const few = await countAt(2, 1);
  const many = await countAt(20, 5);
  assert.equal(few, 1, "one statement");
  assert.equal(many, few, "the same at 100 notes in 20 chats");
});

test("a turn's and the memory's reads of a bot's notes, sources checked, read as many rows however many chats other homes hold", async (t) => {
  const kit = { knex, cleanup: t };
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const [reading, source] = await seedChats(knex, homeId, [
    { kind: "private", title: "Reading", people: [anna, ben], bots: [chef] },
    { kind: "private", title: "Source", people: [anna, ben], bots: [chef] }
  ]);
  await seedNote(homeId, chef, reading, "The cake is a surprise", [source]);
  const readers = {
    turn: { context: records.readers.forBot({ homeId, botId: chef, chatId: reading, askerId: anna }) },
    memory: { context: records.readers.forHome({ homeId, botId: chef }) }
  };
  const rowsRead = async () => {
    const read = {};
    for (const [name, options] of Object.entries(readers)) {
      read[name] = (await plansDuring(knex, () => records.notes.list(chef, options))).reduce((sum, plan) => sum + plan.rowsRead, 0);
    }
    return read;
  };

  const alone = await rowsRead();
  // Another home's many public and private chats, Anna in each.
  const other = await homeOfPeople(kit, ["Zed"], { name: "Other", slug: "other" });
  await seedChats(knex, other.homeId, Array.from({ length: 200 }, (_, at) => ({ kind: at % 2 ? "public" : "private", title: `Other ${at}`, people: [other.people[0], anna] })));
  assert.deepEqual(await rowsRead(), alone);
});
