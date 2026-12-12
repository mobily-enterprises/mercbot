import assert from "node:assert/strict";
import test from "node:test";
import { startBotRecordsForChecks } from "../support/botRecords.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Whether a person's welcome is over (records.makers.welcomeOver), which the apps tour waits for (D-278): their direct
// chat with a home's main bot, in any home, has said all its script says (its step null, or only the Gmail nudge left).
// One statement, read with a system context across homes.

test("whether a person's welcome is over", async (context) => {
  const knex = await connectTestDatabase();
  const homes = [];
  const people = [];
  context.after(async () => {
    for (const table of ["conversations", "bots", "workspace_memberships"]) await knex(table).whereIn("workspace_id", homes).del();
    await knex("workspaces").whereIn("id", homes).del();
    await knex("users").whereIn("id", people).del();
    await knex.destroy();
  });

  // Made without their own cleanup: the test's rows go in the order above.
  /** A new person, with no chat yet. */
  async function person(name) {
    const [id] = await newPeople({ knex }, [name]);
    people.push(id);
    return id;
  }

  /** The person's direct chat with a new home's bot (its main bot unless `main` is false), at `step`. */
  async function chatWith(userId, step, { main = true } = {}) {
    const { homeId } = await newHome({ knex }, userId, { name: "Home", slug: "welcome-over" });
    homes.push(homeId);
    const [bot] = await knex("bots").insert({ workspace_id: homeId, made_by: userId, name: "Mercbot", color: "#1E86FC", is_main: main }).returning("id");
    await knex("conversations").insert({ workspace_id: homeId, kind: "private", direct_user_id: userId, direct_bot_id: bot.id, onboarding_step: step });
  }

  const { records, systemContext } = await startBotRecordsForChecks(knex, context);
  const everyHome = { context: systemContext("see whether a person's welcome is over, in any home") };
  const over = (userId) => records.makers.welcomeOver(userId, everyHome);

  await context.test("a person with no welcome chat yet isn't over", async () => {
    assert.equal(await over(await person("nochat")), false);
  });

  await context.test("a welcome chat at a step before its end isn't over", async () => {
    const userId = await person("midway");
    for (const step of ["start", "ask-name", "home-tone", "about", "connect", "settle", "intro-greet"]) await chatWith(userId, step);
    assert.equal(await over(userId), false);
  });

  await context.test("a welcome chat whose script has ended is over", async () => {
    const userId = await person("ended");
    await chatWith(userId, null);
    assert.equal(await over(userId), true);
  });

  await context.test("a welcome chat with only the Gmail nudge left is over", async () => {
    const userId = await person("nudge");
    await chatWith(userId, "await-nudge");
    assert.equal(await over(userId), true);
  });

  await context.test("another person's ended welcome doesn't count", async () => {
    const userId = await person("waiting");
    await chatWith(userId, "start");
    await chatWith(await person("other"), null);
    assert.equal(await over(userId), false);
  });

  await context.test("a direct chat with a bot that isn't its home's main bot doesn't count", async () => {
    const userId = await person("notmain");
    await chatWith(userId, null, { main: false });
    assert.equal(await over(userId), false);
  });

  await context.test("it's one statement, whatever homes the person is in", async () => {
    const userId = await person("many");
    for (let index = 0; index < 5; index += 1) await chatWith(userId, "start");
    await chatWith(userId, null);
    assert.deepEqual(await queriesAndAnswer(knex, () => over(userId)), { answer: true, queries: 1 });
  });
});
