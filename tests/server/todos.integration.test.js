import assert from "node:assert/strict";
import test from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { previewOf } from "../../packages/bots/src/server/botRows.js";
import { startChatTurns } from "../support/botDoubles.mjs";
import { testBot } from "../support/homes.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// A bot's to-do list (D-48): one card in the chat, updated in place as items are ticked off, the
// open list in the state note at the next turn, and a new card for the next job. Against the
// disposable test database, with scripted replies standing in for the model.

/**
 * A bot (named from `name`) in the test person's chat with it, whose turns `reply` answers, and `ask`: the person says
 * `text` and the bot's reply runs to its end.
 */
async function setup(context, name, reply, { notices } = {}) {
  const knex = await connectTestDatabase();
  const userId = (await knex("users").orderBy("id").first())?.id;
  const bot = await testBot(knex, userId, { name: `${name} ${Date.now().toString(36)}` });
  context.after(async () => {
    await knex("bots").where({ id: bot.id }).del();
    await knex.destroy();
  });
  const as = (person) => memberOptions({ userId: person, homeId: bot.workspace_id });
  const { turns: service, drain } = await startChatTurns(context, { reply, ...(notices ? { notices } : {}) });
  const ask = async (text) => {
    const sent = await service.chat.sendMessage(bot.conversation_id, { text, clientId: `t-${Date.now()}-${Math.random()}` }, as(userId));
    await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
    await drain(10000);
  };
  return { knex, bot, ask };
}

test("the to-do card is made, ticked off in place, remembered, and replaced for the next job", async (context) => {
  const turns = [];
  const { knex, bot, ask } = await setup(context, "Todo", async (_bot, _history, tools, state) => {
    turns.push({ state, tools });
    const n = turns.length;
    if (n === 1) {
      const made = await tools.updateTodos.execute({ items: [{ text: "Read the CRM", status: "doing" }, { text: "Add the field", status: "todo" }, { text: "Test it", status: "todo" }] });
      assert.equal(made.status, "saved");
      const refused = await tools.updateTodos.execute({ items: [{ text: "A", status: "doing" }, { text: "B", status: "doing" }] });
      assert.match(refused.error, /Only one item can be doing/u);
      await tools.updateTodos.execute({ items: [{ text: "Read the CRM", status: "done" }, { text: "Add the field", status: "doing" }, { text: "Test it", status: "todo" }] });
      return { text: "Working on it.", transcript: [] };
    }
    if (n === 2) {
      const last = await tools.updateTodos.execute({ items: [{ text: "Read the CRM", status: "done" }, { text: "Add the field", status: "done" }, { text: "Test it", status: "done" }] });
      assert.match(last.note, /Everything on the list is done/u);
      return { text: "All done.", transcript: [] };
    }
    await tools.updateTodos.execute({ items: [{ text: "Plan the trip", status: "doing" }] });
    return { text: "Started.", transcript: [] };
  });
  const cards = () => knex("messages").where({ conversation_id: bot.conversation_id, kind: "todos" }).orderBy("id");

  await ask("Add a Due date field to the CRM");
  let list = await cards();
  assert.equal(list.length, 1, "one card, updated in place");
  assert.deepEqual(list[0].body.items.map((item) => item.status), ["done", "doing", "todo"]);

  await ask("Carry on");
  assert.match(turns[1].state, /Your to-do list for this job[\s\S]*\[x\] Read the CRM[\s\S]*\[doing\] Add the field[\s\S]*\[ \] Test it/u, "the open list is in the next turn's state note");
  list = await cards();
  assert.equal(list.length, 1);
  assert.ok(list[0].body.items.every((item) => item.status === "done"));

  await ask("Now plan my trip");
  assert.doesNotMatch(turns[2].state, /Your to-do list/u, "a finished list isn't carried");
  list = await cards();
  assert.equal(list.length, 2, "the next job gets its own card");
  assert.equal(list[1].body.items[0].text, "Plan the trip");
  assert.equal(previewOf(list[0]), "To-do: 3 of 3 done", "the chat list's line for a card");
});

test("ticking an item off tells the chat's open pages at once, so its card moves while the bot still works", async (context) => {
  const told = [];
  const notices = { publishEach: async (_topic, _people, event) => told.push(event) };
  const heard = [];
  const { bot, ask } = await setup(context, "Ticks", async (_bot, _history, tools) => {
    const news = () => told.filter((event) => event.type === "messages" && event.chatId === String(bot.conversation_id)).length;
    const before = news();
    await tools.updateTodos.execute({ items: [{ text: "Make the table", status: "doing" }, { text: "Save the draft", status: "todo" }] });
    const made = news();
    await tools.updateTodos.execute({ items: [{ text: "Make the table", status: "done" }, { text: "Save the draft", status: "doing" }] });
    heard.push(made - before, news() - made);
    return { text: "Done.", transcript: [] };
  }, { notices });
  await ask("Build me a lessons app");
  assert.deepEqual(heard, [1, 1], "the card's making and its tick each told the chat before the reply");
});

test("job notes are kept for the bot, shown at the next turn, and cleared", async (context) => {
  const states = [];
  const { knex, bot, ask } = await setup(context, "Notes", async (_bot, _history, tools, state) => {
    states.push(state);
    if (states.length === 1) assert.equal((await tools.keepNotes.execute({ notes: ["The CRM table is contacts", "Due date goes after Stage"] })).status, "saved");
    if (states.length === 2) assert.equal((await tools.keepNotes.execute({ notes: [] })).status, "cleared");
    return { text: "OK.", transcript: [] };
  });
  for (const text of ["Start the CRM change", "Carry on", "Anything else?"]) await ask(text);
  assert.doesNotMatch(states[0], /Your notes/u);
  assert.match(states[1], /Your notes for the job in hand[\s\S]*- The CRM table is contacts\n- Due date goes after Stage/u, "shown at the next turn");
  assert.doesNotMatch(states[2], /Your notes/u, "and gone once cleared");
  assert.equal(await knex("messages").where({ conversation_id: bot.conversation_id }).whereNotIn("kind", ["text"]).count("* as n").first().then((row) => Number(row.n)), 0, "nothing shows in the chat");
});
