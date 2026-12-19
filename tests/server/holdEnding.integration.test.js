import assert from "node:assert/strict";
import test from "node:test";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// D-153: five minutes before a hand-over's hold ends, its bot gets a turn of its own in its chat, for the person the
// hand-over waits on, to keep what's on its screen before the computer sleeps: with no hand-over to make again, so the
// hold can't start over, and only while that hand-over is still unanswered. Against the disposable test database, with
// a scripted reply.

const TASK = "Check and send the 7 post drafts";
const KEPT = "My screen goes to sleep in 5 minutes, so here are your 7 drafts to copy: …";

/** Pat's bot in Pat's chat, its hand-over waiting on Pat (its card and its seat's waiting task), and the turns. */
async function setup(context) {
  const passes = [];
  const holds = [];
  const kit = await startChatTurns(context, {
    computer: { hold: async (computerId, held) => holds.push([computerId, held]) },
    reply: async (_bot, _history, tools, _state, prompt) => {
      passes.push({ prompt, tools: Object.keys(tools) });
      return { text: KEPT, transcript: [] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [bot] = await botsOf(kit, homeId, pat, ["Poster"]);
  const { id: chat, chatBotIds } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: bot } });
  const seat = chatBotIds.get(bot);
  const card = await seedMessage(kit.knex, {
    homeId,
    chatId: chat,
    botId: bot,
    kind: "handover",
    body: { task: TASK, status: "pending", for: { id: pat, name: "Pat" } }
  });
  await kit.knex("chat_bots").where({ id: seat }).update({ waiting_task: TASK });
  const place = { chatBotId: seat, chatId: chat, botId: bot, botName: "Poster", chatKind: "private", workspaceId: homeId };
  const said = () => kit.knex("messages").where({ conversation_id: chat, kind: "text", role: "bot" }).orderBy("id");
  return { ...kit, homeId, pat, bot, chat, seat, card, place, passes, holds, said };
}

test("a held computer's bot gets a turn of its own to keep what's on its screen, with no hand-over to make again", async (context) => {
  const { turns, place, seat, passes, said, drain } = await setup(context);
  assert.equal(await turns.holdEnding({ computerId: seat, place }), true);
  await drain();
  assert.equal(passes.length, 1, "one turn");
  // What goes when it sleeps, where it keeps what it needs (its reply or its notes), and what it tells the person.
  assert.equal(passes[0].prompt,
    `(Your computer goes to sleep in 5 minutes. You left your screen for the person an hour ago ("${TASK}"), and they ` +
    "haven't answered yet. When it sleeps, everything open on it is gone: its tabs, what's typed into forms, that page. " +
    "Read what you'll need from your screen now (open_web_page on the page that's open), then keep it: write it into your " +
    "reply, such as a draft's words, or keep it with keep_notes. Tell the person briefly that your screen goes to sleep in " +
    "5 minutes, what you kept, and that you'll set it up again whenever they ask.)");
  assert.ok(passes[0].tools.includes("openWebPage"), "it can still read its screen");
  // Nor open a file on the screen for the person (open_on_screen), whose answer says to hand the screen over again.
  assert.deepEqual(["askForHelp", "openOnScreen"].filter((tool) => passes[0].tools.includes(tool)), [],
    "and can't hold its computer for another hour, nor set up a hand-over");
  assert.deepEqual((await said()).map((message) => message.body.text), [KEPT], "what it says is what the person sees");
});

test("a held computer's bot gets no turn once its hand-over is answered", async (context) => {
  const { turns, place, seat, chat, card, pat, homeId, as, passes, holds, said, drain } = await setup(context);
  await turns.chat.settleHandover(chat, card, "done", as(pat, homeId));
  assert.deepEqual(holds, [[chat, false]], "answering it let the chat's computer sleep when idle (D-197)");
  assert.equal(await turns.holdEnding({ computerId: seat, place }), true);
  await drain();
  assert.deepEqual(passes, []);
  assert.deepEqual(await said(), []);
});
