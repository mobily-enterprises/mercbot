import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createPushSweep } from "../../packages/bots/src/server/pushSweep.js";
import { startChatRecords } from "../support/botRecords.mjs";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A sweep of people's notifications (D-133) takes at most 20 batches of 100: past 2,000 due, the rest are left in the
// queue, due, for the next sweep, which the sweep's loop runs at once (its next due time has come), so one sweep never
// holds a server for the whole of a very long queue.

const knex = await connectTestDatabase();
after(() => knex.destroy());

const PEOPLE = 2100;

test("a sweep sends 2,000 due notifications and leaves the rest due for the next sweep, which sends them", async (context) => {
  // Made without their own cleanup: the test's rows go in the order below.
  const people = await newPeople({ knex }, Array.from({ length: PEOPLE }, (_, index) => `P${index}`));
  const { homeId, slug } = await newHome({ knex }, people[0], { members: people.slice(1), name: "Sweep", slug: "sweep" });
  context.after(async () => {
    await knex("push_queue").where({ workspace_id: homeId }).del();
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").whereIn("id", people).del();
  });
  const [bot] = await knex("bots").insert({ workspace_id: homeId, made_by: people[0], name: "Chef", color: "#1E86FC" }).returning("id");
  const chat = await seedChat(knex, { homeId, kind: "private", title: "Everyone", people, bots: [String(bot.id)] });
  const [message] = await seedMessages(knex, { homeId, chatId: chat.id, rows: [{ botId: String(bot.id), body: { text: "Results" } }] });
  await knex("chat_people").where({ conversation_id: chat.id }).update({ unread: true });
  await knex("push_queue").insert(people.map((userId) => ({
    workspace_id: homeId, user_id: userId, chat_id: chat.id, kind: "results", message_id: message, send_after: knex.raw("now() - interval '1 second'")
  })));

  const { records, systemContext } = await startChatRecords(knex, context);
  const sent = [];
  const sweep = createPushSweep({
    records,
    workspaces: { listByIds: async (ids) => ids.map((id) => ({ id: String(id), slug })) },
    // push-core's stand-in: one device for each notification it is handed, sent to.
    push: {
      sendEach: async (notifications) => {
        sent.push(...notifications.map((note) => note.userIds[0]));
        return { devices: notifications.length, sent: notifications.length, gone: 0, failed: 0, skipped: 0, logged: 0 };
      }
    },
    systemContext
  });
  const waiting = async () => Number((await knex("push_queue").where({ workspace_id: homeId }).count("* as n").first()).n);

  assert.deepEqual(await sweep.sweepOnce(), { sent: 2000, gone: 0, skipped: 0 });
  assert.equal(new Set(sent).size, 2000);
  assert.equal(await waiting(), 100, "the rest wait in the queue");
  // The loop's next look is the first of the rest's due times, which has come: it sweeps again at once.
  const { first, now } = await knex("push_queue").where({ workspace_id: homeId }).first(knex.raw("min(send_after) as first"), knex.raw("now() as now"));
  assert.deepEqual(await records.pushQueue.nextDue(), first);
  assert.equal(first < now, true, `due at ${first.toISOString()}, before ${now.toISOString()}`);

  assert.deepEqual(await sweep.sweepOnce(), { sent: 100, gone: 0, skipped: 0 });
  assert.deepEqual([...new Set(sent)].sort(), [...people].sort(), "every person, once");
  assert.equal(sent.length, PEOPLE);
  assert.equal(await waiting(), 0);
});
