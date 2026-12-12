import assert from "node:assert/strict";
import { text } from "node:stream/consumers";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createReports } from "../../packages/account/src/server/reports.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The names a spending report and its CSV give what the totals no longer name (D-76): a bot deleted since its work, work
// for no bot, a person who has left, and a person with no display name.

const NANO = 1e9;
const HEADER = "Day,Bot,Person,Kind,Uses,Pictures,Seconds,Spent (USD),Uses of unknown cost";

/** A home of its own with its owner Olive and her bot Scout, today standing still at noon (UTC), and its reports. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`) });
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const person = async (name, fields) => {
    const [made] = await knex("users")
      .insert({ auth_provider: "test", auth_provider_user_sid: `${name}-${stamp}`, email: `${name}-${stamp}@example.com`, username: `${name}${stamp}`, display_name: name, ...fields })
      .returning("id");
    cleanup.after(() => knex("users").where({ id: made.id }).del());
    return String(made.id);
  };
  const ownerId = await person("Olive");
  const [home] = await knex("workspaces").insert({ slug: `names-${stamp}`, name: `Names ${stamp}`, owner_user_id: ownerId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: ownerId, role_sid: "owner", status: "active" });
  const [bot] = await knex("bots").insert({ made_by: ownerId, workspace_id: homeId, name: "Scout", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  cleanup.after(() => knex("usage_daily").where({ workspace_id: homeId }).del());
  const { features, profiles } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const reports = createReports({ resources, systemContext, profiles });
  const today = new Date().toISOString().slice(0, 10);
  /** One of today's totals rows: an AI call of $1 by `userId` with `botId`, called `botName` then. */
  const used = (fields) => knex("usage_daily").insert({
    workspace_id: homeId, day: today, bot_id: botId, user_id: ownerId, kind: "premium", bot_name: "Scout", calls: 1, cost_nano: NANO, ...fields
  });
  const owner = { userId: ownerId, manages: true, from: today, to: today };
  const csv = async () => (await text(reports.exportCsv(homeId, owner).stream)).split("\r\n");
  return { knex, stamp, person, homeId, botId, ownerId, reports, today, used, owner, csv };
}

test("a CSV line of a bot deleted since its work says \"A deleted bot\"", async (context) => {
  const { botId, today, used, csv } = await setup(context);
  await used({ bot_id: Number(botId) + 1_000_000, bot_name: null });
  assert.deepEqual(await csv(), [HEADER, `${today},A deleted bot,Olive,AI,1,0,0,1,0`, ""]);
});

test("a CSV line of work for no bot says \"Not for a bot\"", async (context) => {
  const { today, used, csv } = await setup(context);
  await used({ bot_id: 0, bot_name: null });
  assert.deepEqual(await csv(), [HEADER, `${today},Not for a bot,Olive,AI,1,0,0,1,0`, ""]);
});

test("a CSV line of a person who has left says \"Someone who left\"", async (context) => {
  const { knex, person, today, used, csv } = await setup(context);
  const gone = await person("Gone");
  await knex("users").where({ id: gone }).del();
  await used({ user_id: gone });
  assert.deepEqual(await csv(), [HEADER, `${today},Scout,Someone who left,AI,1,0,0,1,0`, ""]);
});

test("a person with no display name is named in a report and its CSV by their email's first part", async (context) => {
  const { stamp, person, homeId, reports, owner, today, used, csv } = await setup(context);
  const max = await person("max", { display_name: "" });
  await used({ user_id: max });
  assert.deepEqual((await reports.report(homeId, owner)).byPerson.map((line) => [line.userId, line.name]), [[max, `max-${stamp}`]]);
  assert.deepEqual(await csv(), [HEADER, `${today},Scout,max-${stamp},AI,1,0,0,1,0`, ""]);
});

test("a person with neither a display name nor anything before their email's @ is named \"Someone\"", async (context) => {
  const { stamp, person, homeId, reports, owner, today, used, csv } = await setup(context);
  const nameless = await person("nameless", { display_name: "", email: `@${stamp}.example` });
  await used({ user_id: nameless });
  assert.deepEqual((await reports.report(homeId, owner)).byPerson.map((line) => [line.userId, line.name]), [[nameless, "Someone"]]);
  assert.deepEqual(await csv(), [HEADER, `${today},Scout,Someone,AI,1,0,0,1,0`, ""]);
});

test("a report names a person who has left with no name", async (context) => {
  const { knex, person, homeId, reports, owner, used } = await setup(context);
  const gone = await person("Gone");
  await knex("users").where({ id: gone }).del();
  await used({ user_id: gone });
  assert.deepEqual((await reports.report(homeId, owner)).byPerson.map((line) => [line.userId, line.name, line.spentNano]), [[gone, "", NANO]]);
});
