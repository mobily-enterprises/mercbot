import assert from "node:assert/strict";
import test from "node:test";
import { createMeter, createMeteredFetch, currentWork } from "../../packages/account/src/server/meter.js";
import { estimateAtProvider } from "../../packages/account/src/server/cost.js";
import { botsOf, FREE_RECORDER, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";

// Which AI path a bot's call was on (D-73, amended 7 Dec 2026), as the bots' turns name it: each call a person's message
// causes is recorded with that message as its turn, its chat and the chat's kind, the reply's own model calls, the steps
// of its tool loop and the work nested inside it (a browser step) alike. Against the disposable test database, with a
// meter whose recorder keeps what each call was opened with, and a stand-in reply that makes its calls through it.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

// The provider's stand-in: every call answers with its figures.
const answer = async () => new Response(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2 } }), { headers: { "content-type": "application/json" } });
/** One call through the meter, as a client of `purpose`'s work records it (the reply's model: its work's own name). */
const call = (purpose) => createMeteredFetch({}, "together", { kind: "premium", purpose }, answer)("https://stand-in.invalid/v1/chat/completions", { method: "POST", body: "{}" });

async function setup(context) {
  const opened = [];
  const meter = {
    ...createMeter({ recorder: { ...FREE_RECORDER, open: async (what) => (opened.push(what), { id: String(opened.length) }) } }),
    pausedMessage: async () => null,
    estimateNano: estimateAtProvider,
    countTaskRun: async () => true,
    taskCosts: async () => []
  };
  const kit = await startChatTurns(context, {
    meter,
    checkClaims: null,
    apps: { appBots: { forTurn: async () => null } },
    // A reply whose first step and its tool loop's next step call the model, with a browser step between them.
    reply: async () => {
      await call(currentWork());
      await meter.track({}, () => call("browser"));
      await call(currentWork());
      return { text: "Done.", transcript: [{ role: "assistant", content: "Done." }] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [scout] = await botsOf(kit, homeId, pat, ["Scout"]);
  const as = memberOptions({ userId: pat, homeId });
  /** Pat writes in the chat and Scout replies: the calls it made, as [purpose, chat, kind, app, turn], and the message's id. */
  const ask = async (chatId) => {
    opened.length = 0;
    const sent = await kit.turns.chat.sendMessage(chatId, { text: "Find the train times" }, as);
    await kit.turns.chat.reply(chatId, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
    await kit.drain();
    return { turn: String(sent.messages.at(-1).id), calls: opened.map((what) => [what.work, what.chatId, what.chatKind, what.appId, what.turnId]) };
  };
  return { kit, homeId, pat, scout, ask };
}

test("a person's message's reply, its tool loop and a browser step inside it record the same turn, chat and kind", async (context) => {
  const { kit, homeId, pat, scout, ask } = await setup(context);
  const direct = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: scout } });
  const { turn, calls } = await ask(direct.id);
  assert.deepEqual(calls, [
    ["reply", direct.id, "direct", null, turn],
    ["browser", direct.id, "direct", null, turn],
    ["reply", direct.id, "direct", null, turn]
  ]);
});

test("a room's reply records its chat as a room, and an app's chat as the app's", async (context) => {
  const { kit, homeId, pat, scout, ask } = await setup(context);
  const room = await seedChat(kit.knex, { homeId, kind: "public", title: "Trips", people: [pat], bots: [scout] });
  const inApp = await seedChat(kit.knex, { homeId, kind: "private", people: [pat], bots: [scout], madeBy: pat });
  await kit.knex("conversations").where({ id: inApp.id }).update({ bot_app_id: "a_trips", title: "Trips" });
  const inRoom = await ask(room.id);
  assert.deepEqual(inRoom.calls[0], ["room_reply", room.id, "room", null, inRoom.turn]);
  const app = await ask(inApp.id);
  assert.deepEqual(app.calls[0], ["app_chat", inApp.id, "app", "a_trips", app.turn]);
});
