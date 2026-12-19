import assert from "node:assert/strict";
import test from "node:test";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// A person's reply is for them alone (R4): once they can no longer open its chat (they left a private room), it is
// dropped, as it may hold what was theirs, and Mercbot says so in one line: "Stopped answering Kim, who left." That
// holds for a reply carried on after its server stopped (replyHandover.js resumeRun) and for one that was still running
// when they left (botReplies.js). A chat or bot archived meanwhile drops it with nothing said, as before. Against the
// disposable test database, with a scripted reply standing in for the model.

/**
 * A home of Pat (its owner) and Kim, Pat's bot Ada, and a private room, Plans, of the two of them and Ada. `script`
 * answers each reply of Ada's; `replies` counts them.
 */
async function setup(context) {
  const state = { replies: 0, script: async () => ({ text: "Kim, your locker code is 4417.", transcript: [] }) };
  const kit = await startChatTurns(context, {
    reply: async (...args) => {
      state.replies += 1;
      return state.script(...args);
    }
  });
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const as = (person) => memberOptions({ userId: person, homeId, ...(person === pat ? { role: "owner", permissions: ["workspace.settings.update"] } : {}) });
  const { chat: plans } = await kit.chats.create({ kind: "private", title: "Plans", people: [kim], bots: [ada] }, as(pat));
  const seat = await kit.knex("chat_bots").where({ conversation_id: plans.id, bot_id: ada }).first("id");
  return { kit, state, homeId, pat, kim, ada, as, plans, seatId: String(seat.id) };
}

/** A reply Kim asked for whose server stopped part-way: Kim's message, and the run it left with its heartbeat gone quiet. */
async function leftPartWay({ kit, homeId, kim, ada, plans, seatId }) {
  const [asked] = await kit.knex("messages").insert({
    workspace_id: homeId, author_user_id: kim, conversation_id: plans.id, kind: "text", role: "user", body: { text: "What's my locker code?" }
  }).returning("id");
  await kit.knex("agent_runs").insert({
    conversation_id: seatId, bot_id: ada, user_id: kim, heartbeat_at: kit.knex.raw("now() - interval '5 minutes'"),
    steps: JSON.stringify([]), input: JSON.stringify({ prompt: "", human: true, timeZone: "UTC", language: "", answers: Number(asked.id) })
  });
}

/** The room's lines after its start line: each event's role, author and words, and each bot's text. */
const linesAfterStart = async (kit, chatId) => (await kit.knex("messages").where({ conversation_id: chatId }).orderBy("id"))
  .slice(1)
  .filter((row) => row.kind === "event" || row.role === "bot")
  .map((row) => ({ role: row.role, author: row.author_user_id == null ? null : String(row.author_user_id), text: row.body.text }));

test("a reply carried on after its server stopped, for someone who has since left the private room, is dropped with one line from Mercbot saying so", async (context) => {
  const parts = await setup(context);
  const { kit, state, kim, as, plans, seatId } = parts;
  await kit.chats.leave(plans.id, as(kim));
  await leftPartWay(parts);

  await kit.turns.resumeStalled();
  await kit.drain(10000);

  assert.equal(state.replies, 0, "no model call is made for them");
  assert.deepEqual(await linesAfterStart(kit, plans.id), [
    { role: "user", author: kim, text: "Kim left." },
    { role: "system", author: null, text: "Stopped answering Kim, who left." }
  ]);
  assert.equal(await kit.knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "its run is freed");
});

/** Kim leaves the home, as its members' change takes them out of its chats (chatMembers.js homeChanged). */
async function kimLeavesHome({ kit, homeId, kim }) {
  await kit.knex("workspace_memberships").where({ workspace_id: homeId, user_id: kim }).del();
  await kit.chats.homeChanged(homeId);
}

/** A public room of Pat and Kim with Ada, and Ada's seat there. */
async function gardenOf({ kit, pat, kim, ada, as }) {
  const { chat } = await kit.chats.create({ title: "Garden", people: [kim], bots: [ada] }, as(pat));
  const seatId = String((await kit.knex("chat_bots").where({ conversation_id: chat.id, bot_id: ada }).first("id")).id);
  return { chat, seatId };
}

test("a reply carried on after its server stopped, for someone who has since left the home, is dropped with one line from Mercbot saying so", async (context) => {
  const parts = await setup(context);
  const { kit, state } = parts;
  const { chat, seatId } = await gardenOf(parts);
  await kimLeavesHome(parts);
  const before = await linesAfterStart(kit, chat.id);
  await leftPartWay({ ...parts, plans: chat, seatId });

  await kit.turns.resumeStalled();
  await kit.drain(10000);

  assert.equal(state.replies, 0, "no model call is made for them");
  assert.deepEqual(await linesAfterStart(kit, chat.id), [...before, { role: "system", author: null, text: "Stopped answering Kim, who left." }]);
  assert.equal(await kit.knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "its run is freed");
});

test("a reply carried on after its server stopped, in a room archived since, is dropped with nothing said", async (context) => {
  const parts = await setup(context);
  const { kit, state, pat, as } = parts;
  // A public room, as only those are archived, which Kim has since left with the home: nothing is said all the same.
  const { chat: garden, seatId } = await gardenOf(parts);
  await kit.chats.archive(garden.id, as(pat));
  await kimLeavesHome(parts);
  const before = await linesAfterStart(kit, garden.id);
  await leftPartWay({ ...parts, plans: garden, seatId });

  await kit.turns.resumeStalled();
  await kit.drain(10000);

  assert.equal(state.replies, 0);
  assert.deepEqual(await linesAfterStart(kit, garden.id), before, "nothing new is said");
  assert.equal(await kit.knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "its run is freed");
});

test("a reply still running when its person leaves the private room is dropped as it ends, with one line from Mercbot saying so", async (context) => {
  const { kit, state, kim, ada, as, plans, seatId } = await setup(context);
  state.script = async () => {
    await kit.chats.leave(plans.id, as(kim));
    return { text: "Kim, your locker code is 4417.", transcript: [] };
  };
  const sent = await kit.turns.chat.sendMessage(plans.id, { text: `<@bot:${ada}> What's my locker code?`, clientId: `l-${Date.now()}` }, as(kim));
  // Kim's page, asking for the reply, no longer opens the room.
  await assert.rejects(kit.turns.chat.reply(plans.id, { afterMessageId: sent.messages[0].id }, undefined, as(kim)), { statusCode: 404 });
  await kit.drain(10000);

  assert.equal(state.replies, 1);
  assert.deepEqual(await linesAfterStart(kit, plans.id), [
    { role: "user", author: kim, text: "Kim left." },
    { role: "system", author: null, text: "Stopped answering Kim, who left." }
  ], "the reply isn't posted");
  assert.equal(await kit.knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "its run is freed");
});

test("a reply still running when its person leaves the home is dropped as it ends, with one line from Mercbot saying so", async (context) => {
  const parts = await setup(context);
  const { kit, state, kim, ada, as } = parts;
  const { chat, seatId } = await gardenOf(parts);
  state.script = async () => {
    await kimLeavesHome(parts);
    return { text: "Kim, your locker code is 4417.", transcript: [] };
  };
  const sent = await kit.turns.chat.sendMessage(chat.id, { text: `<@bot:${ada}> What's my locker code?`, clientId: `h-${Date.now()}` }, as(kim));
  const before = await linesAfterStart(kit, chat.id);
  await kit.turns.chat.reply(chat.id, { afterMessageId: sent.messages[0].id }, undefined, as(kim));
  await kit.drain(10000);

  assert.equal(state.replies, 1);
  assert.deepEqual(await linesAfterStart(kit, chat.id), [...before, { role: "system", author: null, text: "Stopped answering Kim, who left." }], "the reply isn't posted");
  assert.equal(await kit.knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "its run is freed");
});
