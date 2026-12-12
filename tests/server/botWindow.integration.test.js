import assert from "node:assert/strict";
import test, { after } from "node:test";
import { HISTORY_LIMITS as LIMITS } from "../../packages/bots/src/server/botHistory.js";
import { seedMessages } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns, startChatTurnsOnce } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { summaryModel } from "../support/summaryModel.mjs";

// A bot's history window, against the disposable test database, each test in a home of its own: a bot invited into a
// room with more than 30 messages reads only the last 30 and what is said after it joined, with a line of Mercbot's
// own saying so (none when there were 30 or fewer); its turns read from there, with a state note saying how much it
// doesn't see (counted up to 1,001, said as 1,000+ past 1,000); read_further_back moves its start back 100 at a time (200 at most), until it reads the whole chat; a bot
// invited again starts afresh; its memory's digest starts from the same point; and joining a long room makes no model
// call over the history before its start (the stand-in model's calls, at 30 messages and at 2,000, are the same).

// The connection and the bots' parts, started once for the file (startChatTurnsOnce); each test's own turns, stand-ins
// and home are made on them.
const shared = await startChatTurnsOnce();
after(() => shared.stop());

// A long room's lines: 2,000 of them, read from its beginning, are past the summaries' summariseNowAt (Mercbot's
// HISTORY_LIMITS, D-275, four characters a token), so a reply reading them would need a summary first.
const LONG_LINE = ` ${"About the garden and the week ahead. ".repeat(Math.ceil((LIMITS.summariseNowAt * 4) / 2000 / 37))}`;
const JOINED = "Ada joined. It reads the last 30 messages; ask it to read further back.";
/** What read_further_back answers when it moved a bot's start back `moved` messages, then what's left. */
const readMore = (moved, more) => `From your next turn on, you read ${moved} earlier messages of this chat too (read_chat with this chat shows them now).${more}`;

/**
 * Pat's home with the bot Ada; the turns, whose replies keep what each was handed (its history, state note and tools),
 * stand-ins for the summary and the digest that count their calls, and a room of Pat's with `earlier` messages before
 * Ada is invited (its start line among them).
 */
async function setup(context, { writeMemory } = {}) {
  const seen = [];
  const calls = { summaries: 0, replies: 0 };
  const kit = await startChatTurns(context, {
    shared,
    model: summaryModel(() => {
      calls.summaries += 1;
      return "SUMMARY";
    }),
    writeMemory,
    reply: async (bot, timeline, tools, state) => {
      calls.replies += 1;
      seen.push({ timeline, tools, state });
      return { text: `${bot.name} here.`, transcript: [] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const as = memberOptions({ userId: pat, homeId, role: "owner", permissions: ["workspace.settings.update"] });
  /** A room with `earlier` messages in all, its start line first, the rest Pat's "line-N" (from 1), each followed by `more`. */
  const room = async (title, earlier, more = "") => {
    const { chat } = await kit.chats.create({ title }, as);
    const rows = Array.from({ length: earlier - 1 }, (_, index) => ({ userId: pat, body: { text: `line-${String(index + 1).padStart(4, "0")} of ${title}${more}`, authorName: "Pat" } }));
    for (let start = 0; start < rows.length; start += 500) await seedMessages(kit.knex, { homeId, chatId: chat.id, rows: rows.slice(start, start + 500) });
    return chat.id;
  };
  const ids = async (chatId) => (await kit.knex("messages").where({ conversation_id: chatId }).orderBy("id").pluck("id")).map(String);
  const seat = (chatId) => kit.knex("chat_bots").where({ conversation_id: chatId, bot_id: ada }).first();
  const startOf = async (chatId) => {
    const row = await seat(chatId);
    return row.reads_from_message_id == null ? null : String(row.reads_from_message_id);
  };
  /** Pat writes in the room and asks for Ada's reply; what Ada was handed. */
  const ask = async (chatId, text = "Ada, where were we?") => {
    const sent = await kit.turns.chat.sendMessage(chatId, { text }, as);
    await kit.turns.chat.reply(chatId, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
    await kit.drain();
    return seen.at(-1);
  };
  return { kit, seen, calls, homeId, pat, ada, as, room, ids, seat, startOf, ask };
}

test("a bot invited into a room reads its last 30 messages and what's said after, and a line says so only when there was more", async (context) => {
  const { kit, ada, as, room, ids, startOf, ask } = await setup(context);

  // 30 messages: Ada reads them all, and only Pat's line saying Ada was added is written.
  const thirty = await room("Thirty", 30);
  await kit.chats.addBot(thirty, ada, as);
  assert.equal(await startOf(thirty), null);
  const added = await kit.knex("messages").where({ conversation_id: thirty }).orderBy("id", "desc").first();
  assert.deepEqual([(await ids(thirty)).length, added.body.event], [31, "members_added"], "no joined line");

  // 31: Ada reads from the 30th newest, and Mercbot's own line says so, marking nothing unread.
  const longer = await room("Longer", 31);
  const before = await ids(longer);
  await kit.chats.markRead(longer, before.at(-1), as);
  await kit.chats.addBot(longer, ada, as);
  assert.equal(await startOf(longer), before.at(-30));
  const [line, addedLine] = await kit.knex("messages").where({ conversation_id: longer }).orderBy("id", "desc").limit(2);
  assert.deepEqual(
    { kind: line.kind, role: line.role, author: [line.author_user_id, line.author_bot_id], body: line.body },
    { kind: "event", role: "system", author: [null, null], body: { event: "bot_window", text: JOINED } }
  );
  assert.equal((await kit.chats.get(longer, as)).chat.place.unread, false, "Mercbot's line is no one's news");

  // Its turn reads from there: the added and joined lines and what follows, never the first message; its state note says so.
  const turn = await ask(longer);
  const read = turn.timeline.map((message) => message.id);
  assert.equal(read[0], before.at(-30), "from its start");
  assert.deepEqual(read, [...before.slice(-30), addedLine.id, line.id, read.at(-1)].map(String),
    "the 30 newest, the added and joined lines and Pat's message, never the room's first");
  assert.match(turn.state, /- You read this chat from \w+ \d+ \w+ at \d{2}:\d{2} UTC: 1 earlier message isn't in your view\. If someone asks you to read further back, call read_further_back\./u);
  assert.equal(typeof turn.tools.readFurtherBack?.execute, "function", "its person's turn has read_further_back");

  // A room it reads whole says nothing of it.
  const whole = await ask(thirty);
  assert.doesNotMatch(whole.state, /You read this chat from/u);
  assert.equal(whole.timeline.length, 32, "all 30, the added line and Pat's message");
});

test("read_further_back counts what's still before the start up to 1,001, saying 1,000+ past 1,000, however long the room", async (context) => {
  const { kit, ada, as, room, startOf, ids, ask } = await setup(context);
  const chat = await room("Very long", 1300);
  const all = await ids(chat);
  await kit.chats.addBot(chat, ada, as);
  const { tools } = await ask(chat, "Ada, read further back please");
  const further = (input) => tools.readFurtherBack.execute(input);
  // 1,270 were before its start: 1,170 are left after 100, said as 1,000+.
  assert.deepEqual(await further({}), { read: readMore(100, " 1,000+ earlier messages are still before them: call read_further_back again to read those.") });
  assert.equal(await startOf(chat), all.at(-130));
  assert.deepEqual(await further({ messages: 200 }), { read: readMore(200, " 970 earlier messages are still before them: call read_further_back again to read those.") });
});

test("read_further_back moves the start back 100 at a time, 200 at most, until the whole chat; invited again, a bot starts afresh", async (context) => {
  const { kit, ada, as, room, ids, startOf, ask } = await setup(context);
  const chat = await room("Long", 451);
  const all = await ids(chat);
  await kit.chats.addBot(chat, ada, as);
  assert.equal(await startOf(chat), all.at(-30));
  const { tools } = await ask(chat, "Ada, read further back please");
  const further = (input) => tools.readFurtherBack.execute(input);

  // 100 when not told: 421 were before its start.
  assert.deepEqual(await further({}), { read: readMore(100, " 321 earlier messages are still before them: call read_further_back again to read those.") });
  assert.equal(await startOf(chat), all.at(-130));
  // Never more than 200 in one call.
  assert.deepEqual(await further({ messages: 500 }), { read: readMore(200, " 121 earlier messages are still before them: call read_further_back again to read those.") });
  assert.equal(await startOf(chat), all.at(-330));
  await further({ messages: 100 });
  assert.equal(await startOf(chat), all.at(-430));
  // The last 21: the whole chat now, and then nothing more to read.
  assert.deepEqual(await further({ messages: 200 }), { read: readMore(21, " That's the whole chat now.") });
  assert.equal(await startOf(chat), null);
  assert.deepEqual(await further({}), { read: "You already read this whole chat." });

  // Its next turn reads the whole chat, with no note.
  const next = await ask(chat);
  assert.equal(next.timeline[0].id, all[0]);
  assert.doesNotMatch(next.state, /You read this chat from/u);

  // Taken out and invited again: a fresh window, the room's last 30 messages then.
  await kit.chats.removeBot(chat, ada, as);
  await kit.chats.addBot(chat, ada, as);
  const now = await ids(chat);
  assert.equal(await startOf(chat), now.at(-32), "the 30 newest before it joined, then its added and joined lines");
  assert.equal((await kit.knex("messages").where({ conversation_id: chat }).orderBy("id", "desc").first()).body.text, JOINED);
});

test("a bot's memory of a room it joined late starts from its start, not the room's beginning", async (context) => {
  const written = [];
  const { kit, homeId, ada, as, room, ids } = await setup(context, {
    writeMemory: async (_rules, content) => {
      written.push(content);
      return "## Garden\n- remembered";
    }
  });
  const garden = await room("Garden", 61);
  const all = await ids(garden);
  await kit.chats.addBot(garden, ada, as);
  const home = { context: kit.systemContext("the bot window's memory").forWorkspace(homeId) };
  await kit.records.roomsMemory.ask([{ botId: ada, minutes: 0 }], {}, home);
  assert.equal(await kit.roomsMemory.runner.runOne(), true, "a refresh was due and ran");
  const content = written.at(-1);
  assert.equal(all.length, 61);
  assert.match(content, /line-0031 of Garden/u, "the 30th newest, its first line");
  assert.match(content, /line-0060 of Garden/u);
  assert.doesNotMatch(content, /line-0030 of Garden/u, "nothing before its start");
  assert.doesNotMatch(content, /line-0001 of Garden/u);
});

test("joining a long room makes no model call over the history before its start: the same calls at 30 messages and at 2,000", async (context) => {
  const { kit, calls, ada, as, room, startOf, ask } = await setup(context);
  const measured = async (title, earlier, more) => {
    const chat = await room(title, earlier, more);
    await kit.chats.addBot(chat, ada, as);
    const before = { ...calls };
    await ask(chat);
    // The background check for whether it now needs a summary, as after every reply.
    await kit.turns.compaction.consider(chat);
    await kit.drain();
    const queued = Boolean(await kit.knex("agent_summary_queue").where({ conversation_id: chat }).first());
    return { replies: calls.replies - before.replies, summaries: calls.summaries - before.summaries, queued, start: await startOf(chat) };
  };
  const short = await measured("Short", 30);
  const long = await measured("Long", 2000, LONG_LINE);
  assert.equal(short.start, null);
  assert.notEqual(long.start, null);
  assert.deepEqual({ ...long, start: null }, { ...short, start: null }, "the same model calls at 2,000 earlier messages as at 30");
  assert.deepEqual(long, { replies: 1, summaries: 0, queued: false, start: long.start }, "one reply, and no summary of what it doesn't read, nor one queued");
});

test("the state note counts the messages before a bot's start up to 1,000 and says 1,000+ past that, counting no further", async (context) => {
  const { kit, ada, as, room, ids, startOf, ask } = await setup(context);
  const seatOf = async (chatId) => ({ conversation_id: chatId, reads_from_message_id: await startOf(chatId) });

  // 1,030 messages: Ada reads the last 30, and the 1,000 before them are counted exactly.
  const exact = await room("Exact", 1030);
  const said = await ids(exact);
  await kit.chats.addBot(exact, ada, as);
  assert.equal(await startOf(exact), said.at(-30));
  assert.equal((await kit.records.chats.windowOf(await seatOf(exact), as)).earlier, 1000);
  assert.match((await ask(exact)).state, /: 1,000 earlier messages aren't in your view\./u);

  // 1,530: the count stops at 1,001, which the note says as 1,000+. Ada leaves Exact first, so this turn's "since then"
  // has no long chat of hers to read besides.
  await kit.chats.removeBot(exact, ada, as);
  const past = await room("Past", 1530);
  await kit.chats.addBot(past, ada, as);
  assert.equal((await kit.records.chats.windowOf(await seatOf(past), as)).earlier, 1001, "counted no further than 1,001");
  assert.match((await ask(past)).state, /: 1,000\+ earlier messages aren't in your view\./u);
});

// Joining a room where it already worked on hand-offs (O22): a bot added there reads from its first hand-off's card
// (the lowest bot_requests.message_id of this chat and this bot) when that's earlier than its last 30 messages.
/**
 * Hand-offs to bots from a room, as the request rows botRequests.js keeps: the room's bot Pantry hands `brief` to `toBot`
 * in `chatId`, its card at `messageId`, and it's done.
 */
function handOffsIn(kit, { homeId, pat }) {
  const seats = new Map();
  let pantry = null;
  return async function handOff(chatId, toBot, messageId) {
    pantry ??= (await botsOf(kit, homeId, pat, ["Pantry"]))[0];
    if (!seats.has(chatId)) {
      const [seat] = await kit.knex("chat_bots").insert({ conversation_id: chatId, workspace_id: homeId, bot_id: pantry, position: 0 }).returning("id");
      seats.set(chatId, String(seat.id));
    }
    await kit.knex("bot_requests").insert({
      workspace_id: homeId, user_id: pat, kind: "pass", conversation_id: chatId, from_chat_bot_id: seats.get(chatId), to_bot_id: toBot,
      brief: "Plan the week's meals.", answer: "Here's the plan.", status: "done", message_id: messageId
    });
  };
}

test("a bot added to a room where it worked on hand-offs reads from its first hand-off's card, though that's older than the last 30 messages", async (context) => {
  const { kit, homeId, pat, ada, as, room, ids, startOf, ask } = await setup(context);
  const chat = await room("Kitchen", 61);
  const all = await ids(chat);
  const handOff = handOffsIn(kit, { homeId, pat });
  await handOff(chat, ada, all[40]);
  await handOff(chat, ada, all[10]);
  await handOff(chat, ada, all[45]);
  await kit.chats.addBot(chat, ada, as);

  assert.equal(await startOf(chat), all[10], "its first card, before the 30th newest");
  const line = await kit.knex("messages").where({ conversation_id: chat }).orderBy("id", "desc").first();
  assert.deepEqual(line.body, { event: "bot_window", text: "Ada joined. It reads from its first hand-off here. Ask it to read further back." });
  assert.equal((await ask(chat, `<@bot:${ada}> where were we?`)).timeline[0].id, all[10], "its turn reads from there");
});

test("a bot without hand-offs in a room keeps the 30-message window, though one added with it has some and it has one elsewhere", async (context) => {
  const { kit, homeId, pat, ada, as, room, ids } = await setup(context);
  const [bo] = await botsOf(kit, homeId, pat, ["Bo"]);
  const elsewhere = await room("Elsewhere", 5);
  const chat = await room("Kitchen", 61);
  const all = await ids(chat);
  const handOff = handOffsIn(kit, { homeId, pat });
  await handOff(elsewhere, bo, (await ids(elsewhere))[1]);
  await handOff(chat, ada, all[10]);
  await kit.chats.addMembers(chat, { bots: [ada, bo] }, as);

  const seats = await kit.knex("chat_bots").where({ conversation_id: chat }).whereIn("bot_id", [ada, bo]).select("bot_id", "reads_from_message_id");
  const startOf = new Map(seats.map((seat) => [String(seat.bot_id), String(seat.reads_from_message_id)]));
  assert.deepEqual([startOf.get(bo), startOf.get(ada)], [all.at(-30), all[10]]);
  const lines = await kit.knex("messages").where({ conversation_id: chat, kind: "event" }).whereRaw("body->>'event' = 'bot_window'").orderBy("id").pluck("body");
  assert.deepEqual(lines.map((body) => body.text).sort(), [
    "Ada joined. It reads from its first hand-off here. Ask it to read further back.",
    "Bo joined. It reads the last 30 messages; ask it to read further back."
  ]);
});

test("adding several bots with hand-offs in a room costs the same statements as adding one: their first cards are read in one query", async (context) => {
  const { kit, homeId, pat, ada, as, room, ids } = await setup(context);
  const others = await botsOf(kit, homeId, pat, ["Bo", "Cy", "Di", "Ed"]);
  const handOff = handOffsIn(kit, { homeId, pat });
  const addAll = async (bots) => {
    const chat = await room(`Room of ${bots.length}`, 61);
    const all = await ids(chat);
    for (const [index, bot] of bots.entries()) await handOff(chat, bot, all[10 + index]);
    return queriesDuring(kit.knex, () => kit.chats.addMembers(chat, { bots }, as));
  };
  // A first add reads the database's index names once per server (its columns' unique keys); the two counted adds don't.
  await addAll([ada]);
  const one = await addAll([ada]);
  const five = await addAll([ada, ...others]);
  assert.equal(five, one, "the same statements for five bots as for one");
});
