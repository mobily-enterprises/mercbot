import assert from "node:assert/strict";
import test from "node:test";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// A home whose Builder is its main bot (the owner, 19 Dec 2026): in the person's main chat with it, the bot is the main
// bot, and an app asked for there goes to the person's Making apps chat with it (make_app_in_making_apps), made then, as
// its brief, which it answers there by itself, making the app with the building tools a Builder of its own makes apps
// with in its own chat (botTurns.js buildsApps). Against the disposable test database, with a scripted reply standing in
// for the model.

const BRIEF = "A recipes app: each recipe's name, ingredients and steps, for the whole family.";

/**
 * Mercbot, the home's main bot and its Builder, in Pat's home; what each of its turns was given goes in `turns`, and
 * each notice its people's pages are told, `{ topic, keys, event }`, in `told`.
 */
async function mainBuilderHome(context, turns, told = []) {
  const home = { builder: null };
  const kit = await startChatTurns(context, {
    notices: { publishEach: async (topic, keys, event) => { told.push({ topic, keys, event }); } },
    apps: { apps: { builder: async () => ({ id: home.builder, name: "Mercbot" }) } },
    reply: async (bot, _history, tools, _state, prompt) => {
      turns.push({
        prompt,
        note: Boolean(bot.isBuilder),
        mail: "searchEmail" in tools,
        computer: "openWebPage" in tools,
        building: "appCreate" in tools,
        handOff: "makeAppInMakingApps" in tools
      });
      if (!("makeAppInMakingApps" in tools)) return { text: "I'm on it.", transcript: [] };
      const handed = await tools.makeAppInMakingApps.execute({ brief: BRIEF });
      turns.at(-1).handed = handed.status;
      return { text: "I've started it in Making apps.", transcript: [] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [mercbot] = await botsOf(kit, homeId, pat, ["Mercbot"]);
  await kit.knex("bots").where({ id: mercbot }).update({ is_main: true });
  home.builder = mercbot;
  return { kit, homeId, pat, mercbot, as: memberOptions({ userId: pat, homeId }) };
}

test("an app asked of a main bot that is the Builder in its main chat is made in the person's Making apps chat, with the building tools", async (context) => {
  const turns = [];
  const { kit, pat, mercbot, as } = await mainBuilderHome(context, turns);
  const { chat } = await kit.chats.direct(mercbot, as);
  await kit.knex("conversations").where({ id: chat.id }).update({ onboarding_step: null });
  const sent = await kit.turns.chat.sendMessage(chat.id, { text: "Make me a recipes app.", clientId: `m-${Date.now()}` }, as);
  await kit.turns.chat.reply(chat.id, { afterMessageId: sent.messages[0].id }, undefined, as);
  await kit.drain(10000);

  const making = await kit.knex("conversations").where({ making_apps_bot_id: mercbot }).select("id", "kind", "title", "made_by");
  assert.deepEqual(making.map((row) => [row.kind, row.title, String(row.made_by)]), [["private", "Making apps", pat]], "Pat's Making apps chat, made then");
  const madeId = String(making[0].id);
  assert.deepEqual(turns, [
    { prompt: "", note: false, mail: true, computer: true, building: false, handOff: true, handed: "started" },
    {
      prompt: `(The person asked you for an app in another chat, and you brought it here, to their Making apps chat with you, with this brief: "${BRIEF}". ` +
        "Make it here now, by yourself, as their request: start on it, or ask the one thing you need to know first.)",
      note: true, mail: false, computer: false, building: true, handOff: false
    }
  ], "the main chat's turn is the main bot's and hands the app over; the Making apps chat's turn builds, with the building tools alone");

  const posted = await kit.knex("messages").where({ conversation_id: madeId }).orderBy("id").select("kind", "role", "author_bot_id", "body");
  assert.deepEqual(posted.map((row) => [row.kind, row.role, String(row.author_bot_id), row.body.text, row.body.brief ?? null]), [
    ["text", "bot", mercbot, BRIEF, true],
    ["text", "bot", mercbot, "I'm on it.", null]
  ], "the brief, from the bot, then its answer there");
  const line = await kit.knex("messages").where({ conversation_id: chat.id, kind: "event" }).first("body");
  assert.deepEqual([line.body.text, line.body.name, line.body.chatId], ["Started it in", "Making apps", madeId], "the main chat's line opens Making apps");
  assert.deepEqual((await kit.knex("chat_people").where({ conversation_id: madeId }).pluck("user_id")).map(String), [pat]);
});

test("a person's Making apps chat with a bot is made once, then found again", async (context) => {
  const { kit, mercbot, as } = await mainBuilderHome(context, []);
  const [first, second] = [await kit.turns.makingApps(mercbot, as), await kit.turns.makingApps(mercbot, as)];
  assert.equal(second.id, first.id);
  assert.deepEqual((await kit.knex("chat_bots").where({ conversation_id: first.id }).pluck("bot_id")).map(String), [mercbot]);
});

test("a person's pages hear of their new Making apps chat once, its home named", async (context) => {
  const told = [];
  const { kit, homeId, pat, mercbot, as } = await mainBuilderHome(context, [], told);
  const made = await kit.turns.makingApps(mercbot, as);
  await kit.turns.makingApps(mercbot, as);
  // A page of another home of Pat's leaves the news alone: its routes read only its own home's chats.
  assert.deepEqual(told, [{ topic: "bots", keys: [pat], event: { type: "chat", chatId: String(made.id), change: "created", homeId } }]);
});

test("two first uses of a person's Making apps chat at once make one, the second finding the first's", async (context) => {
  const { kit, mercbot, as } = await mainBuilderHome(context, []);
  const both = await Promise.all([kit.records.chats.makingApps(mercbot, as), kit.records.chats.makingApps(mercbot, as)]);
  assert.equal(both[1].chat.id, both[0].chat.id, "the same chat");
  assert.deepEqual(both.map((one) => one.made).sort(), [false, true], "made by exactly one of them");
  assert.equal((await kit.knex("conversations").where({ making_apps_bot_id: mercbot }).count({ n: "*" }).first()).n, "1");
});
