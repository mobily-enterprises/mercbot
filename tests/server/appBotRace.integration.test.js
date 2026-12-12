import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createBotTeams } from "../../packages/bots/src/server/botTeams.js";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// A ready-made app's bot (D-144) asked for by two people at the same moment (botTeams.js appBot): both find none, both
// try to make it, the home's lock lets one make it, and the other, refused as every bot being there already, answers the
// bot the first made. So the home gets one bot on the template, and both get it.

const knex = await connectTestDatabase();
after(() => knex.destroy());

test("two people asking for an app's bot at the same moment get the same one bot", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, as } = await seedHome(knex, context);
  // The home's bots on the template, read as the records read them; the first two reads (one for each person) both
  // answer before either goes on to make the bot, as when both ask at the same moment.
  const { newBots } = kit.records;
  let arrived = 0;
  let bothRead;
  const together = new Promise((resolve) => { bothRead = resolve; });
  const onTemplate = async (slug, options) => {
    const found = await newBots.onTemplate(slug, options);
    arrived += 1;
    if (arrived > 2) return found;
    if (arrived === 2) bothRead();
    await together;
    return found;
  };
  const teams = createBotTeams({
    records: { ...kit.records, newBots: { ...newBots, onTemplate } },
    botList: kit.botList,
    templates: kit.templates,
    onboarding: kit.onboarding,
    notices: { publishEach: async () => {} }
  });
  const [anna, ben] = await Promise.all([teams.appBot("learner", as("anna")), teams.appBot("learner", as("ben"))]);
  const made = await knex("bots").where({ workspace_id: homeId, library_template: "learner" }).select("id", "name");
  assert.deepEqual(made.map((row) => [String(row.id), row.name]), [[anna.id, "Learner"]]);
  // Both answers are that one bot; the one who made it is told so (`made`, D-297), the other found it.
  assert.deepEqual([anna, ben].map(({ id, name }) => ({ id, name })), [{ id: anna.id, name: "Learner" }, { id: anna.id, name: "Learner" }]);
  assert.deepEqual([anna, ben].map((answer) => answer.made ?? null).sort(), [null, true], "one made it now, one found it");
  assert.equal(arrived, 3, "both found none, and the one refused read the bot the other made");
});
