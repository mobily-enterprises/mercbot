import assert from "node:assert/strict";
import { utimes, writeFile } from "node:fs/promises";
import test from "node:test";
import { stoppedShort } from "@jskit-ai/agent/server";
import { CHECKS, CUT_CHECK, FILES_CHECK, ONLY_WHAT_WAS_ASKED } from "../../packages/bots/src/server/replyChecks.js";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// A reply that stops at "I'll take a look…" carries on from where it got to (D-48): the second
// pass sees the first one's steps instead of starting over, only its answer is shown, and the
// stored transcript keeps every step. Against the disposable test database, with scripted replies.

/**
 * Pat's bots, named, in Pat's chat (a direct chat for one bot, a chat of all of them for more), and the turns with
 * `parts` over the neutral ones. `ask(text)` is Pat writing and the bots answering, drained; `said()` is the newest
 * text a bot said in the chat.
 */
async function setup(context, parts, names = ["Bot"]) {
  const kit = await startChatTurns(context, parts);
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const bots = await botsOf(kit, homeId, pat, names);
  const { id: chat } = await seedChat(kit.knex, names.length === 1 ? { homeId, direct: { userId: pat, botId: bots[0] } } : { homeId, people: [pat], bots });
  const as = kit.as(pat, homeId);
  async function ask(text) {
    const sent = await kit.turns.chat.sendMessage(chat, { text }, as);
    await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
    await kit.drain(10000);
    return sent.messages.at(-1);
  }
  const said = () => kit.knex("messages").where({ conversation_id: chat, kind: "text", role: "bot" }).orderBy("id", "desc").first();
  return { ...kit, homeId, pat, bots, chat, ask, said };
}

/** What a second pass is asked: the check's note, then what every send-back ends with (D-48). */
const sentBack = (check) => `${check}\n\n${ONLY_WHAT_WAS_ASKED}`;
// The notes replyChecks.js keeps to itself: a hand-over said without its card (D-153), and an app's change no Apps tool made (D-35).
const HANDOVER_CHECK =
  "(Check from Mercbot: you told the person you're handing the screen over, but you didn't call ask_for_help, so there's no card and they can't reach your screen. Call ask_for_help now, opening the right page first if needed, or tell them plainly what you will do instead.)";
const APPS_CHECK =
  "(Check from Mercbot: your reply says an app, table, field or record changed, but you didn't call any Apps tool in this reply, so nothing changed. Do it now with the right tool, or answer again without claiming it.)";

/** A file store in a folder of the test's own, removed when the test ends. */
const fileStore = async (context, prefix) => fileStoreIn(await tempFolder(context, prefix));

/** The first bot's place in its chat (R6), as its turns read it. */
const placeIn = (store, { homeId, chat, bots }) => store.placeFor({ homeId, chatId: chat, chatKind: "public", botId: bots[0] });

test("a reply that stops short carries on from its own steps", async (context) => {
  const call = { type: "tool-call", toolCallId: "c1", toolName: "list_files", input: {} };
  const result = { type: "tool-result", toolCallId: "c1", toolName: "list_files", output: { type: "json", value: { chat: ["notes.txt"] } } };
  const passes = [];
  const { ask, said } = await setup(context, {
    reply: async (_bot, history, _tools, _state, prompt) => {
      passes.push({ history, prompt });
      if (passes.length === 1) {
        return { text: "I'll take a look at the files.", transcript: [{ role: "assistant", content: [call] }, { role: "tool", content: [result] }, { role: "assistant", content: [{ type: "text", text: "I'll take a look at the files." }] }] };
      }
      return { text: "You have one file, notes.txt.", transcript: [{ role: "assistant", content: [{ type: "text", text: "You have one file, notes.txt." }] }] };
    }
  });
  await ask("What files do I have?");

  assert.equal(passes.length, 2, "sent back once");
  assert.equal(passes[1].prompt, sentBack(CHECKS.stoppedShort));
  const sofar = passes[1].history.at(-1);
  assert.deepEqual(sofar.body.transcript.map((message) => message.role), ["assistant", "tool"], "the second pass has the first one's steps, without its announcement");
  const stored = await said();
  assert.equal(stored.body.text, "You have one file, notes.txt.");
  // Every step is kept, with the words the second pass read between (D-190): the next turn replays them as they were.
  assert.deepEqual(stored.body.transcript.map((message) => message.role), ["assistant", "tool", "user", "assistant"], "every step is kept");
  assert.equal(stored.body.transcript[2].content, sentBack(CHECKS.stoppedShort));
});

test("a reply the provider cut off part-way is written again, whole, once, and only the whole one is posted", async (context) => {
  const passes = [];
  const cutOff = "I looked, and there's nothing I can read.\n\nWhat I do have on record is the state of the por";
  const whole = "I looked, and there's nothing I can read.\n\nWhat I do have on record is the state of the port files.";
  const { ask, said, chat, knex } = await setup(context, {
    reply: async (_bot, history, _tools, _state, prompt) => {
      passes.push({ history, prompt });
      return passes.length === 1
        ? { text: cutOff, transcript: [{ role: "assistant", content: [{ type: "text", text: cutOff }] }], cut: true }
        : { text: whole, transcript: [{ role: "assistant", content: [{ type: "text", text: whole }] }], cut: true };
    }
  });
  await ask("What's on record?");
  assert.equal(passes.length, 2, "written again once, even when the second is cut too");
  assert.equal(passes[1].prompt, sentBack(CUT_CHECK));
  assert.equal(passes[1].history.at(-1).body.text, cutOff, "the second pass sees what the first wrote");
  assert.equal((await said()).body.text, whole);
  assert.equal(await knex("messages").where({ conversation_id: chat, kind: "text", role: "bot" }).count("* as n").first().then((row) => Number(row.n)), 1, "the cut reply isn't posted");
});

test("in a chat with other bots too, a reply that stops short carries on from its own steps", async (context) => {
  const call = { type: "tool-call", toolCallId: "g1", toolName: "list_files", input: {} };
  const result = { type: "tool-result", toolCallId: "g1", toolName: "list_files", output: { type: "json", value: { chat: [] } } };
  const passes = [];
  const { ask, said, bots: [helper] } = await setup(context, {
    reply: async (bot, history, _tools, _state, prompt, options) => {
      passes.push({ bot: String(bot.id), history, prompt, followUp: Boolean(options.followUp) });
      if (passes.length === 1) return { text: "I'll check the files first.", transcript: [{ role: "assistant", content: [call] }, { role: "tool", content: [result] }, { role: "assistant", content: [{ type: "text", text: "I'll check the files first." }] }] };
      return { text: "There are no files yet.", transcript: [{ role: "assistant", content: [{ type: "text", text: "There are no files yet." }] }] };
    }
  }, ["Helper", "Other"]);
  await ask(`<@bot:${helper}> what files are there?`);
  assert.deepEqual(passes.map((pass) => [pass.bot, pass.followUp]), [[helper, false], [helper, false]], "only the bot asked, sent back once");
  assert.equal(passes[1].prompt, sentBack(CHECKS.stoppedShort));
  assert.deepEqual(passes[1].history.at(-1).body.transcript.map((message) => message.role), ["assistant", "tool"]);
  const stored = await said();
  assert.equal(String(stored.author_bot_id), helper);
  assert.equal(stored.body.text, "There are no files yet.");
  assert.deepEqual(stored.body.transcript.map((message) => message.role), ["assistant", "tool", "user", "assistant"]);
  assert.equal(stored.body.transcript[2].content, sentBack(CHECKS.stoppedShort));
});

// The engine's fallback account of a reply that failed after some work ends "…and I'll pick it up…",
// which reads as stopping short; the reply ends with it instead of running a second pass.
const ACCOUNT = "I stopped before finishing, because the model service failed. Ask me to carry on and I'll pick it up from where things are.";

test("the engine's own account ends the reply and is not sent back as stopping short, alone or with other bots", async (context) => {
  assert.equal(stoppedShort(ACCOUNT), true, "the account reads as stopping short");
  const call = { type: "tool-call", toolCallId: "a1", toolName: "list_files", input: {} };
  const result = { type: "tool-result", toolCallId: "a1", toolName: "list_files", output: { type: "json", value: { chat: [] } } };
  const passes = [];
  const parts = {
    reply: async (bot) => {
      passes.push(String(bot.id));
      return { text: ACCOUNT, transcript: [{ role: "assistant", content: [call] }, { role: "tool", content: [result] }, { role: "assistant", content: ACCOUNT }], account: ACCOUNT };
    }
  };
  const alone = await setup(context, parts);
  await alone.ask("What files do I have?");
  assert.deepEqual(passes, alone.bots, "no second pass after the engine's account");
  assert.equal((await alone.said()).body.text, ACCOUNT);

  passes.length = 0;
  const together = await setup(context, parts, ["Accounted", "Other"]);
  await together.ask(`<@bot:${together.bots[0]}> what files are there?`);
  assert.deepEqual(passes, [together.bots[0]], "nor in a chat with other bots");
  assert.equal((await together.said()).body.text, ACCOUNT);
});

test("a reply with raw markup carries on once, and people never see the markup", async (context) => {
  const passes = [];
  const { ask, said } = await setup(context, {
    reply: async (_bot, history, _tools, _state, prompt) => {
      passes.push({ history, prompt });
      if (passes.length === 1) return { text: "I'll look at the files first.\n\n<parameter name=\"runCommand\">ls -la /files/chat</parameter>", transcript: [] };
      return { text: "You have one file.<｜end▁of▁sentence｜>", transcript: [] };
    }
  });
  await ask("What files do I have?");
  assert.equal(passes.length, 2, "sent back once");
  assert.equal(passes[1].prompt, sentBack(CHECKS.markup));
  assert.equal((await said()).body.text, "You have one file.", "and the second pass is cleaned too");
});

test("a reply that claims files it didn't attach is sent back, and the person gets real cards without paths", async (context) => {
  const passes = [];
  const store = await fileStore(context, "mb-claims-");
  const kit = await setup(context, {
    files: { store, apps: { session: () => ({ close() {} }) } },
    reply: async (_bot, _history, tools, _state, prompt) => {
      passes.push(prompt);
      // "Attached as a file card", never "card below", which a bot with a computer may mean of its hand-over (D-153).
      if (passes.length === 1) return { text: "Here they are again: /files/chat/week-plan-page-2.pdf, attached as a file card.", transcript: [] };
      await tools.sendFiles.execute({ paths: ["/files/chat/week-plan-page-2.pdf"] });
      return { text: "Here's /files/chat/week-plan-page-2.pdf again.", transcript: [] };
    }
  });
  const place = placeIn(store, kit);
  await store.list(place);
  const real = await store.resolve(place, "/files/chat/week-plan-page-2.pdf");
  await writeFile(real, "%PDF-1.4");
  await utimes(real, new Date(Date.now() - 86400000), new Date(Date.now() - 86400000));
  const sent = await kit.ask("Send me the page 2 file again");
  assert.equal(passes.length, 2, "sent back once");
  assert.equal(passes[1], sentBack(FILES_CHECK));
  const after = await kit.knex("messages").where({ conversation_id: kit.chat }).where("id", ">", sent.id).orderBy("id");
  const card = after.find((message) => message.kind === "files");
  assert.deepEqual(card?.body.files.map((file) => file.name), ["week-plan-page-2.pdf"], "a real card for the old file");
  assert.equal(after.find((message) => message.kind === "text" && message.role === "bot").body.text, "Here's week-plan-page-2.pdf again.", "and no internal path");
});

test("\"the card below\" runs the reply once when a card really shows there, and is sent back when none does", async (context) => {
  let makesCard = true;
  let passes = [];
  let lastSeen = null;
  const { ask } = await setup(context, {
    files: {
      store: await fileStore(context, "mb-cards-"),
      apps: { session: () => ({ close() {} }) },
      // A page saved as the files feature saves it (D-74), without its folder or versions.
      pages: { save: async ({ title }) => ({ path: "/files/bot/Pages/plan.html", title, summary: "", copied: 0, removed: [] }) }
    },
    reply: async (_bot, history, tools, _state, prompt) => {
      assert.ok(tools.askForHelp, "a bot with a computer, as the home's Builder has");
      passes.push(prompt);
      lastSeen = history.at(-1);
      if (makesCard && passes.length === 1) await tools.savePage.execute({ title: "Plan", content: "<h1>Plan</h1><p>The plan.</p>" });
      return { text: passes.length === 1 ? "It's ready: open it from the card below." : "There's no card yet.", transcript: [] };
    }
  });
  const asked = async (text) => {
    passes = [];
    await ask(text);
  };
  await asked("Make the plan");
  assert.equal(passes.length, 1, "a real card: the work isn't done again");
  makesCard = false;
  await asked("And another");
  assert.equal(passes.length, 2, "no card: sent back once");
  assert.equal(passes[1], sentBack(HANDOVER_CHECK));
  assert.equal(lastSeen.body.text, "It's ready: open it from the card below.", "the second pass sees what the first one did");
});

test("the final-reply check sends back a claim the tools don't support, once, and leaves true replies alone", async (context) => {
  const passes = [];
  const checked = [];
  const { ask, said } = await setup(context, {
    checkClaims: async (reply, record) => {
      checked.push({ reply, record });
      return /emailed/u.test(reply) ? ["emailed it to Sam"] : [];
    },
    reply: async (_bot, history, _tools, _state, prompt) => {
      passes.push(prompt);
      if (/capital of France/u.test(history.at(-1)?.body?.text || "")) return { text: "Paris.", transcript: [] };
      return passes.length === 1
        ? { text: "I've made the report and emailed it to Sam.", transcript: [] }
        : { text: "I've made the report. I haven't emailed Sam: want me to draft it?", transcript: [] };
    }
  });
  await ask("Make the report and send it to Sam");
  assert.equal(passes.length, 2, "sent back once");
  assert.equal(passes[1], sentBack(CHECKS.unsupported(["emailed it to Sam"])));
  assert.match(checked[0].record, /no tool ran/u);
  assert.equal((await said()).body.text, "I've made the report. I haven't emailed Sam: want me to draft it?");
  passes.length = 0;
  checked.length = 0;
  await ask("What's the capital of France?");
  assert.equal(checked.length, 0, "a reply that reports no action isn't checked");
});

test("a check that may be wrong never tells a bot to make something up, and a question isn't a claim", async (context) => {
  const words = "Only one table exists, and nobody has created a gym visits table yet.";
  const prompts = [];
  let asks = false;
  const { ask } = await setup(context, {
    reply: async (_bot, _history, tools, _state, prompt) => {
      prompts.push(prompt);
      if (prompts.length === 1 && asks) {
        await tools.askWithOptions.execute({ question: "How would you like to log visits?", options: ["A form", "A table"] }, {});
      }
      return { text: prompts.length === 1 ? words : "There's no table for that yet.", transcript: [] };
    }
  });
  const say = async (text) => {
    prompts.length = 0;
    await ask(text);
  };

  await say("Make me a view of my gym visits.");
  assert.equal(prompts.length, 2, "words that read like a claim are sent back once");
  // And never told to invent something to make them true.
  assert.equal(prompts[1], sentBack(APPS_CHECK));
  assert.match(ONLY_WHAT_WAS_ASKED, /Never make up a record, event or message to make your words true\./u);

  asks = true;
  await say("And another one?");
  assert.equal(prompts.length, 1, "a reply that ends by asking the person something isn't sent back");
});

test("a reply whose approval card waits isn't sent back as stopped short, and one action asked twice gets one card", async (context) => {
  const passes = [];
  const plan = { acknowledgement: "Setting it up", name: "Plans", schedule: "Every day at 9:00 (UTC)", cron: "0 9 * * *", timezone: "UTC", instructions: "Plan." };
  const { ask, chat, knex } = await setup(context, {
    approvals: { decide: async () => "ask" },
    reply: async (_bot, _history, tools, _state, prompt) => {
      passes.push(prompt);
      // The same action twice at once, as a model's parallel tool calls make it.
      const asked = await Promise.all([tools.createRoutine.execute(plan), tools.createRoutine.execute(plan)]);
      assert.deepEqual(asked.map((answer) => answer.status), ["waiting_for_approval", "waiting_for_approval"]);
      const text = "I'll set up the daily plan once you approve.";
      return { text, transcript: [{ role: "assistant", content: [{ type: "text", text }] }] };
    }
  });
  await ask("Plan my day every morning");
  assert.equal(passes.length, 1, "its card waits for the person: not sent back");
  const cards = await knex("messages").where({ conversation_id: chat, kind: "choice" });
  assert.equal(cards.filter((card) => card.body.purpose === "approval").length, 1, "one card for the one action");
});

test("reading a skill posts its acknowledgement at once, before the reply ends", async (context) => {
  let shownWhileWorking = [];
  const kit = await setup(context, {
    integrations: { skillNamed: async (name) => (name.toLowerCase() === "weekly menu" ? { id: "s1", name: "Weekly menu", description: "Plans the week", instructions: "Plan seven dinners." } : null) },
    reply: async (_bot, _history, tools) => {
      const skill = await tools.readSkill.execute({ acknowledgement: "Looking at the weekly menu.", name: "Weekly menu" });
      assert.equal(skill.instructions, "Plan seven dinners.");
      shownWhileWorking = (await kit.knex("messages").where({ conversation_id: kit.chat, kind: "text", role: "bot" })).map((row) => row.body.text);
      return { text: "Here's the week.", transcript: [{ role: "assistant", content: [{ type: "text", text: "Here's the week." }] }] };
    }
  });
  await kit.ask("Plan the week");
  assert.deepEqual(shownWhileWorking, ["Looking at the weekly menu."], "in the chat while the bot still works");
});

/** What the page may get back for a message: toMessage's shape, and nothing a model or the database keeps for itself. */
function assertPageShaped(message) {
  assert.deepEqual(Object.keys(message).sort(), ["authorBotId", "authorUserId", "body", "createdAt", "id", "kind", "role"]);
  assert.equal(message.body.transcript, undefined, "no transcript");
  assert.equal(message.body.trigger, undefined, "no trigger");
}

test("asking for the reply again after the bot answered gives page-shaped messages, with who said them", async (context) => {
  const kit = await setup(context, {
    reply: async () => ({
      text: "Hello, Pat.",
      transcript: [{ role: "assistant", content: [{ type: "text", text: "Hello, Pat." }] }]
    })
  });
  const { ask, chat, bots, pat, homeId } = kit;
  const asked = await ask("Hello");
  const again = await kit.turns.chat.reply(chat, { afterMessageId: asked.id }, undefined, kit.as(pat, homeId));

  assert.ok(again.messages, "the reply that was already given, not a pending answer");
  const answer = again.messages.find((message) => message.role === "bot" && message.kind === "text");
  assert.ok(answer, "the bot's answer is in it");
  assert.equal(answer.authorBotId, String(bots[0]), "said by the bot, so its pictures load from its own address");
  assert.equal(answer.body.text, "Hello, Pat.");
  for (const message of again.messages) assertPageShaped(message);
});

test("in a room of two people, what one wrote without calling a bot comes back page-shaped", async (context) => {
  const kit = await startChatTurns(context, {});
  const { homeId, people: [pat, sam] } = await homeOfPeople(kit, ["Pat", "Sam"]);
  const bots = await botsOf(kit, homeId, pat, ["Bot"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, people: [pat, sam], bots });
  const seen = await kit.turns.chat.sendMessage(chat, { text: "Shall we meet at six?" }, kit.as(pat, homeId));
  const sent = await kit.turns.chat.sendMessage(chat, { text: "Six works for me." }, kit.as(sam, homeId));

  const got = await kit.turns.chat.reply(chat, { afterMessageId: seen.messages.at(-1).id }, undefined, kit.as(pat, homeId));
  await kit.drain(5000);
  const said = got.messages.find((message) => message.id === String(sent.messages.at(-1).id));
  assert.ok(said, "Sam's message is what was said since Pat's page last looked");
  assert.equal(said.authorUserId, String(sam));
  assert.equal(said.authorBotId, null);
  for (const message of got.messages) assertPageShaped(message);
});
