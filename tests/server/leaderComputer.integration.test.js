import assert from "node:assert/strict";
import test from "node:test";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// Only a chat's leader uses the chat's computer (D-197). A turn of the leader has the computer's tools (the web, sign-in
// codes, coding) and its Current state note says it leads and how the chat's computer is, read from the chat's id;
// a turn of any other bot in the chat has none of those tools, and its note names the leader to mention for anything on
// the computer. Only the leader runs routines there, so only it has the routines' tools. Choosing another leader moves
// the tools with it. Against the disposable test database, with a stand-in
// for the model that keeps each turn's tools and note.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const LEADER_TOOLS = ["openWebPage", "useWebPage", "browserTabs", "askForHelp", "startSignIn", "startCoding", "createRoutine"];

test("only the chat's leader has the chat's computer, and the others are told to ask it", async (context) => {
  const turnsSeen = [];
  const statusAsked = [];
  const kit = await startChatTurns(context, {
    computer: { status: async (computerId) => { statusAsked.push(computerId); return { state: "asleep" }; } },
    reply: async (bot, _history, tools, state) => {
      turnsSeen.push({ botId: String(bot.id), tools: Object.keys(tools), state: JSON.stringify(state) });
      return { text: "Noted.", transcript: [] };
    }
  });
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const [chef, pulse] = await botsOf(kit, homeId, anna, ["Chef", "Pulse"]);
  // Two people, so a message naming a bot is for that bot alone (addressedBots.js).
  const kitchen = await seedChat(kit.knex, { homeId, kind: "private", title: "Kitchen", people: [anna, ben], bots: [chef, pulse] });
  const asAnna = kit.as(anna, homeId);
  const ask = async (text) => {
    turnsSeen.length = 0;
    statusAsked.length = 0;
    const sent = await kit.turns.chat.sendMessage(kitchen.id, { text }, asAnna);
    await kit.turns.chat.reply(kitchen.id, { afterMessageId: sent.messages.at(-1).id }, undefined, asAnna);
    await kit.drain();
    // Only the bot named answered (a reply's checks may ask it again).
    assert.equal(new Set(turnsSeen.map((turn) => turn.botId)).size, 1, `one bot answered "${text}"`);
    return turnsSeen[0];
  };
  const computerTools = (turn) => LEADER_TOOLS.filter((name) => turn.tools.includes(name));

  // Chef, the first bot in the chat, leads.
  const chefs = await ask("Chef, open the supplier's site");
  assert.equal(chefs.botId, chef);
  assert.deepEqual(computerTools(chefs), LEADER_TOOLS, "the leader has the computer's tools");
  assert.match(chefs.state, /This chat's computer: you lead this chat, so you alone use it\. It's asleep/u);
  assert.deepEqual(statusAsked, [kitchen.id], "the note reads the chat's computer");

  const pulses = await ask("Pulse, open the supplier's site");
  assert.equal(pulses.botId, pulse);
  assert.deepEqual(computerTools(pulses), [], "a bot that doesn't lead has none of them");
  assert.match(pulses.state, /This chat's computer: Chef leads this chat and alone uses it\. For anything on it .* mention @Chef/u);
  assert.doesNotMatch(pulses.state, /Hand-over:/u, "and no hand-over of its own");
  assert.match(pulses.state, /- Routines: only the chat's leader runs routines here; ask @Chef to set one up\./u);
  assert.deepEqual(statusAsked, [], "nor does its note read the computer");

  // Pulse chosen: the computer's tools move to it.
  await kit.chats.chooseLeader(kitchen.id, pulse, memberOptions({ userId: anna, homeId, role: "owner", permissions: ["workspace.settings.update"] }));
  assert.deepEqual(computerTools(await ask("Pulse, open the supplier's site")), LEADER_TOOLS);
  const after = await ask("Chef, open the supplier's site");
  assert.deepEqual(computerTools(after), []);
  assert.match(after.state, /Pulse leads this chat and alone uses it/u);
});

test("a bot that doesn't lead asks the leader with a mention, and the leader does the step on the chat's computer", async (context) => {
  const browsed = [];
  const turnsSeen = [];
  const ids = {};
  const kit = await startChatTurns(context, {
    computer: {
      status: async () => ({ state: "asleep" }),
      browse: async (computerId, url) => {
        browsed.push(String(computerId));
        return { url, status: 200, title: "Supplier", text: "Prices", screenshot: "supplier.jpg" };
      }
    },
    reply: async (bot, _history, tools) => {
      turnsSeen.push({ botId: String(bot.id), tools: Object.keys(tools) });
      if (String(bot.id) === ids.pulse) return { text: "@Chef please open the supplier's price list.", transcript: [] };
      await tools.openWebPage.execute({ url: "https://supplier.example/prices" });
      return { text: "Opened the supplier's price list.", transcript: [] };
    }
  });
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  [ids.chef, ids.pulse] = await botsOf(kit, homeId, anna, ["Chef", "Pulse"]);
  const kitchen = await seedChat(kit.knex, { homeId, kind: "private", title: "Kitchen", people: [anna, ben], bots: [ids.chef, ids.pulse] });
  const asAnna = kit.as(anna, homeId);

  const sent = await kit.turns.chat.sendMessage(kitchen.id, { text: "Pulse, check the supplier's prices" }, asAnna);
  await kit.turns.chat.reply(kitchen.id, { afterMessageId: sent.messages.at(-1).id }, undefined, asAnna);
  await kit.drain();

  // Pulse, without the computer, asked Chef in the chat; Chef, the leader, did it on the chat's computer.
  assert.deepEqual([...new Set(turnsSeen.map((turn) => turn.botId))], [ids.pulse, ids.chef]);
  assert.ok(!turnsSeen[0].tools.includes("openWebPage"));
  assert.deepEqual(browsed, [kitchen.id]);
  const said = await kit.knex("messages").where({ conversation_id: kitchen.id, kind: "text", role: "bot" }).orderBy("id").pluck("body");
  assert.deepEqual(said.map((body) => body.text), [`<@bot:${ids.chef}> please open the supplier's price list.`, "Opened the supplier's price list."]);
});
