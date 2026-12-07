import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { TOURS_OWNS } from "../../packages/account/src/server/ToursFeature.js";
import { createTours } from "../../packages/account/src/server/tours.js";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// What asking for the apps tour costs (D-278), as the tours feature builds it: a person with a row (from before the
// tour, or who has seen it) is answered in one statement; only a newer person who hasn't seen it yet is read twice,
// their row and then whether their welcome is over. And what person_tours itself refuses.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("the statements asking for the apps tour takes", async (context) => {
  const knex = await connectTestDatabase();
  const stamp = randomBytes(5).toString("hex");
  const people = [];
  context.after(async () => {
    await knex("users").whereIn("id", people).del();
    await knex.destroy();
  });
  async function person(name) {
    const [row] = await knex("users").insert({
      auth_provider: "test", auth_provider_user_sid: `tours-reads-${name}-${stamp}`,
      email: `tours-reads-${name}-${stamp}@example.test`, username: `tr${name}${stamp}`, display_name: name
    }).returning("id");
    people.push(String(row.id));
    return String(row.id);
  }
  const { records, features } = await ownedHandles(knex, context, { "mercbot.account.tours": TOURS_OWNS });
  const { resources, systemContext } = features["mercbot.account.tours"];
  const tours = createTours({ personTours: resources.personTours, welcomeOver: records.makers.welcomeOver, systemContext });
  const asPerson = (userId) => requestContextOptions({ user: { id: userId } });

  await context.test("a person from before the tour is answered in one statement", async () => {
    const userId = await person("before");
    await knex("person_tours").insert({ user_id: userId, apps_due: "whats_new" });
    assert.deepEqual(await queriesAndAnswer(knex, () => tours.appsTour(asPerson(userId))), { answer: { show: "whats_new" }, queries: 1 });
  });

  await context.test("a person who has seen the tour is answered in one statement", async () => {
    const userId = await person("seen");
    await tours.appsTourSeen(asPerson(userId));
    assert.deepEqual(await queriesAndAnswer(knex, () => tours.appsTour(asPerson(userId))), { answer: { show: null }, queries: 1 });
  });

  await context.test("a newer person who hasn't seen it is answered in two: their row, then their welcome", async () => {
    const userId = await person("newer");
    assert.deepEqual(await queriesAndAnswer(knex, () => tours.appsTour(asPerson(userId))), { answer: { show: null }, queries: 2 });
  });

  await context.test("a tour due is the welcome one or what's new, nothing else", async () => {
    const userId = await person("other");
    await assert.rejects(knex("person_tours").insert({ user_id: userId, apps_due: "settings" }), { constraint: "person_tours_apps_due_check" });
  });

  await context.test("a person has one row of tours", async () => {
    const userId = await person("twice");
    await knex("person_tours").insert({ user_id: userId, apps_due: "whats_new" });
    await assert.rejects(knex("person_tours").insert({ user_id: userId, apps_due: "welcome" }), { constraint: "ux_person_tours_key" });
  });

  await context.test("a person's tours go with them", async () => {
    const userId = await person("leaving");
    await knex("person_tours").insert({ user_id: userId, apps_due: "whats_new" });
    await knex("users").where({ id: userId }).del();
    assert.deepEqual(await knex("person_tours").where({ user_id: userId }).pluck("apps_due"), []);
  });
});
