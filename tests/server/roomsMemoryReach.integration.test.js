import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { seedChat, seedMessage, seedMessages } from "../support/chatFixtures.mjs";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { plansDuring, queriesDuring } from "../support/queryCount.mjs";

// A bot's rooms memory reaches its other chats (D-113; B2's test 2): Chef in Kitchen answers from what was said in
// Garden, through its digest, through "since then" for what came after it, and through recall for an exact line; and
// recall everywhere finds a public chat Chef isn't in. Before B2 a turn in Kitchen knew nothing of Garden. Stand-ins
// for the model and the digest's writer; no provider is called.

// Chef's turn in Kitchen, asked once for every test of the paths below: what it was handed and what its tools answered.
const sharedCleanups = [];
let turn = null;

before(async () => {
  const turns = [];
  let tooling = null;
  const kit = await startChatTurns({ after: (work) => sharedCleanups.push(work) }, {
    // The digest's writer keeps every line it's handed, so what reached it reaches the turns.
    writeMemory: async (_system, content) => content.split("\n").filter((line) => line.startsWith("[")).join("\n"),
    reply: async (_bot, history, tools, state) => {
      const results = tooling ? await tooling(tools) : {};
      turns.push({ history: JSON.stringify(history), state, results });
      return { text: "Noted.", transcript: [] };
    }
  });
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const garden = await seedChat(kit.knex, { homeId, title: "Garden", people: [anna, ben], bots: [chef] });
  const kitchen = await seedChat(kit.knex, { homeId, title: "Kitchen", people: [anna, ben], bots: [chef] });
  const attic = await seedChat(kit.knex, { homeId, title: "Attic", people: [ben] });
  await seedMessage(kit.knex, { homeId, chatId: garden.id, userId: anna, body: { text: "The tomatoes go in on the fourteenth", authorName: "Anna" } });
  await seedMessage(kit.knex, { homeId, chatId: attic.id, userId: ben, body: { text: "The ladder is behind the boiler", authorName: "Ben" } });

  // Chef's digest is made from Garden and Kitchen.
  await kit.records.roomsMemory.ask([{ botId: chef, minutes: 0 }], {}, { context: kit.systemContext("memory reach").forWorkspace(homeId) });
  assert.equal(await kit.roomsMemory.runner.runOne(), true);

  // Then, in Garden, a line after the digest.
  await seedMessage(kit.knex, { homeId, chatId: garden.id, userId: ben, body: { text: "Ben bought the stakes yesterday", authorName: "Ben" } });

  tooling = async (tools) => ({
    exact: await tools.recall.execute({ words: "tomatoes fourteenth" }),
    elsewhere: await tools.recall.execute({ words: "ladder boiler" }),
    everywhere: await tools.recall.execute({ words: "ladder boiler", everywhere: true }),
    around: await tools.readChat.execute({ chat: "Garden" })
  });
  // In a chat of two people, a bot answers when it is named.
  const options = kit.as(anna, homeId);
  const sent = await kit.turns.chat.sendMessage(kitchen.id, { text: "Chef, when do the tomatoes go in?" }, options);
  await kit.turns.chat.reply(kitchen.id, { afterMessageId: sent.messages.at(-1).id }, undefined, options);
  await kit.drain();
  turn = turns.at(-1);
});
after(async () => {
  while (sharedCleanups.length) await sharedCleanups.pop()();
});

test("a bot's turn in one chat holds its digest of another, after the chat's own state, not in its history", () => {
  assert.ok(!turn.history.includes("fourteenth"), "Garden isn't in Kitchen's history");
  // The home's common knowledge and the rooms memory are the state note's last part, after the chat's own state
  // (D-113): everything before them stays cached.
  assert.ok(turn.state.indexOf("- The home's common knowledge") > turn.state.indexOf("- Your routines in this chat"), "after the chat's state");
  assert.match(turn.state, /<<rooms memory>>[\s\S]*The tomatoes go in on the fourteenth[\s\S]*<<end of rooms memory>>/u, "the digest has Garden's line");
});

test("a bot's turn holds what another chat said since its digest, at the state note's end", () => {
  assert.match(turn.state.split("\n").at(-1), /Ben bought the stakes yesterday/u, "since then ends it");
  assert.match(turn.state, /Since then[^\n]*\n\[Garden · Ben · [^\]]+\]: Ben bought the stakes yesterday/u, "since then has Garden's newer line");
});

test("recall finds an exact line of the bot's own chats, and searches only them unless asked", () => {
  assert.match(turn.results.exact.found, /\[Garden · Anna · [^\]]+ · line \d+\]: The tomatoes go in on the fourteenth/u, "recall finds the exact line");
  assert.match(turn.results.elsewhere.found, /^Nothing matched/u, "recall searches the bot's own chats unless asked");
});

test("recall everywhere finds a public chat the bot isn't in", () => {
  assert.match(turn.results.everywhere.found, /\[Attic · Ben · [^\]]+\]: The ladder is behind the boiler/u, "everywhere finds a public chat Chef isn't in");
});

test("read_chat reads another chat by its name", () => {
  assert.match(turn.results.around.found, /The tomatoes go in[\s\S]*Ben bought the stakes/u, "read_chat reads Garden by its name");
});

/** Anna and Ben's home, with Chef in their Kitchen, and Chef's reader there as Anna asks, for "since then" and its limits. */
async function kitchenOf(context) {
  const kit = await startChatTurns(context, { writeMemory: async () => "" });
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const kitchen = await seedChat(kit.knex, { homeId, title: "Kitchen", people: [anna, ben], bots: [chef] });
  const reader = { context: kit.records.readers.forBot({ homeId, botId: chef, chatId: kitchen.id, askerId: anna }) };
  const limits = ROOMS_MEMORY_LIMITS.since;
  return { kit, homeId, anna, ben, chef, kitchen, reader, limits };
}

test("\"since then\" costs the same for a few chats as for many, and names only counts past its chats", async (context) => {
  const { kit, homeId, anna, ben, chef, kitchen, reader, limits } = await kitchenOf(context);
  let made = { chats: 0, lines: 0 };
  const addChats = async (count, lines) => {
    made = { chats: made.chats + count, lines: made.lines + count * lines };
    for (let index = 0; index < count; index += 1) {
      const chat = await seedChat(kit.knex, { homeId, title: `Chat ${index}`, people: [anna, ben], bots: [chef] });
      for (let line = 0; line < lines; line += 1) {
        await seedMessage(kit.knex, { homeId, chatId: chat.id, userId: ben, body: { text: `Line ${line} of chat ${index}`, authorName: "Ben" } });
      }
    }
  };
  let since = null;
  const counted = () => queriesDuring(kit.knex, async () => { since = await kit.records.roomsMemory.sinceThen(chef, kitchen.id, { covers: {} }, limits, reader); });

  await addChats(2, 3);
  const few = await counted();
  assert.equal(since.chats.length, 2);
  assert.deepEqual(since.chats.map((chat) => chat.lines.length), [3, 3]);
  await addChats(limits.chats - 2, 12);
  const full = await counted();
  assert.equal(since.chats.length, limits.chats);
  assert.deepEqual(
    since.chats.map((chat) => chat.lines.length).sort((a, b) => a - b),
    [3, 3, ...Array(limits.chats - 2).fill(limits.lines)],
    "a chat's newest lines up to its limit: the two of 3 whole, the others' 12 cut to it"
  );
  assert.equal(full, few, `${few} statements for 2 chats, ${full} for ${limits.chats}`);
  assert.deepEqual(since.rest, { chats: 0, lines: 0 });

  // Past its chats, the rest are counted, in a bounded number of statements however many there are.
  const rest = () => ({ chats: made.chats - limits.chats, lines: made.lines - since.chats.reduce((sum, chat) => sum + chat.total, 0) });
  await addChats(2, 2);
  const past = await counted();
  assert.deepEqual(since.rest, rest());
  assert.equal(since.rest.chats, 2);
  await addChats(20, 2);
  const farPast = await counted();
  assert.deepEqual(since.rest, rest());
  assert.equal(since.rest.chats, 22);
  assert.equal(farPast, past, `${past} statements with 2 more chats, ${farPast} with 22`);
});

test("\"since then\" reads as many rows for a chat of 1,500 new lines as for one of 4,500: its counts stop at 1,001", async (context) => {
  const { kit, homeId, anna, ben, chef, kitchen, reader, limits } = await kitchenOf(context);
  // Its chats in full, each with a line, and two more past them, each with many: one counted in a chat's total, the
  // other in the rest's.
  for (let index = 0; index < limits.chats; index += 1) {
    const chat = await seedChat(kit.knex, { homeId, title: `Chat ${index}`, people: [anna, ben], bots: [chef] });
    await seedMessage(kit.knex, { homeId, chatId: chat.id, userId: ben, body: { text: `A line of chat ${index}`, authorName: "Ben" } });
  }
  const busy = await seedChat(kit.knex, { homeId, title: "Busy", people: [anna, ben], bots: [chef] });
  const lines = async (count) => {
    for (let at = 0; at < count; at += 500) {
      await seedMessages(kit.knex, { homeId, chatId: busy.id, rows: Array.from({ length: 500 }, (_, line) => ({ userId: ben, body: { text: `Busy line ${at + line}`, authorName: "Ben" } })) });
    }
    // The statistics of every table it reads, not only messages': the planner's choice for the chats and seats follows
    // theirs too, and an autovacuum refreshing those between the two counts changed the rows read on a busy machine.
    await kit.knex.raw("ANALYZE messages, conversations, chat_bots");
  };
  let since = null;
  const rowsRead = async () => {
    const plans = await plansDuring(kit.knex, async () => { since = await kit.records.roomsMemory.sinceThen(chef, kitchen.id, { covers: {} }, limits, reader); });
    return plans.reduce((sum, plan) => sum + plan.rowsRead, 0);
  };

  await lines(1500);
  const fewer = await rowsRead();
  // Busy is the newest, so among its chats, counted up to 1,001; the first chat made is the rest's one line.
  assert.equal(since.chats.find((chat) => chat.id === String(busy.id)).total, 1001);
  assert.deepEqual(since.rest, { chats: 1, lines: 1 });
  await lines(3000);
  const more = await rowsRead();
  assert.equal(more, fewer, `${fewer} rows read with 1,500 lines in a chat, ${more} with 4,500`);
});
