import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createWatches } from "../../packages/apps/src/server/watches.js";

// A bot's watch in a chat (D-35, D-112): one without a name, without instructions, or with a condition that isn't a
// yes-or-no formula is refused in words, and nothing is made. Where watches are listed, they're read in the same few
// statements however many there are, across however many chats.

/**
 * A home of the test's own with a deals table and its bot Wendy in `chats` public chats of the home's person: the
 * watches on the home's handles, as the server makes them, and Wendy's seat in each chat.
 */
async function watchesHome(context, slug, chats = 1) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const home = await appsHome(cleanup, { slug, knex, records });
  const { resources, repository, registry, gate, apps, systemContext } = appsParts(home, { context, records });
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records });
  const person = { type: "person", id: home.userId, name: "Pat" };
  await registry.createTable(person, { key: "deals", fields: [{ key: "title", type: "text" }, { key: "stage", type: "choice", choices: ["New", "Won"] }] }, home.options);
  const [bot] = await knex("bots").insert({ made_by: home.userId, workspace_id: home.workspaceId, name: "Wendy", color: "#1E86FC" }).returning("id");
  const seats = [];
  for (let chat = 0; chat < chats; chat += 1) {
    const made = await seedChat(knex, { homeId: home.workspaceId, people: [home.userId], bots: [String(bot.id)] });
    seats.push({ chatBotId: made.chatBotIds.get(String(bot.id)), createdBy: Number(home.userId) });
  }
  const made = async () => (await knex("app_watches").where({ workspace_id: home.workspaceId }).count({ count: "*" }))[0].count;
  return { knex, home, watches, seats, made };
}

const WATCH = Object.freeze({ name: "Won deals", table: "deals", on: "update", instructions: "Say which deal was won." });

test("a watch without a name is refused, and nothing is made", async (context) => {
  const { home, watches, seats, made } = await watchesHome(context, "watch-no-name");
  await assert.rejects(watches.create(seats[0], { ...WATCH, name: "  " }, home.options), {
    statusCode: 400, code: "apps_watch_name_missing", message: "A watch needs a short name."
  });
  assert.equal(Number(await made()), 0);
});

test("a watch without instructions is refused, and nothing is made", async (context) => {
  const { home, watches, seats, made } = await watchesHome(context, "watch-no-instructions");
  await assert.rejects(watches.create(seats[0], { ...WATCH, instructions: "" }, home.options), {
    statusCode: 400, code: "apps_watch_instructions_missing", message: "A watch needs instructions: what to do when it fires."
  });
  assert.equal(Number(await made()), 0);
});

test("a watch whose condition isn't a formula is refused, saying how one is written, and nothing is made", async (context) => {
  const { home, watches, seats, made } = await watchesHome(context, "watch-not-formula");
  await assert.rejects(watches.create(seats[0], { ...WATCH, condition: 'stage == "Won"' }, home.options), {
    statusCode: 400, code: "apps_watch_condition_not_formula", message: 'A condition is a formula starting with "=", like =row.stage == "Won".'
  });
  assert.equal(Number(await made()), 0);
});

test("a watch whose condition isn't true or false is refused, and nothing is made", async (context) => {
  const { home, watches, seats, made } = await watchesHome(context, "watch-not-boolean");
  await assert.rejects(watches.create(seats[0], { ...WATCH, condition: "=row.title" }, home.options), {
    statusCode: 400, code: "apps_watch_condition_not_boolean", message: "The condition must be true or false."
  });
  assert.equal(Number(await made()), 0);
});

test("listing watches sends the same statements for 1 watch as for 30 across 3 chats", async (context) => {
  const { knex, home, watches, seats } = await watchesHome(context, "watch-list-reads", 3);
  await watches.create(seats[0], { ...WATCH, name: "Watch 1" }, home.options);
  await watches.list({}, home.options);
  const one = await queriesDuring(knex, () => watches.list({}, home.options));
  for (let number = 2; number <= 30; number += 1) await watches.create(seats[number % 3], { ...WATCH, name: `Watch ${number}` }, home.options);
  await watches.list({}, home.options);
  let listed = [];
  const thirty = await queriesDuring(knex, async () => (listed = await watches.list({}, home.options)));
  assert.deepEqual(listed.map((watch) => watch.name), Array.from({ length: 30 }, (_, index) => `Watch ${index + 1}`));
  assert.equal(thirty, one);
});
