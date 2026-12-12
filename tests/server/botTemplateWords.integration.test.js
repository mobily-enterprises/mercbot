import assert from "node:assert/strict";
import test, { after } from "node:test";
import { NO_TEMPLATE_LINKS, createBotTemplates } from "../../packages/bots/src/server/botTemplates.js";
import { memberOptions } from "../support/botRecords.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testFeatureEnv } from "../support/testEnv.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// Bot templates (D-98) on real records: a template's greeting greets by no name a person whose name is only their
// email's handle; a bot's Instructions show the library template's newest change made since the bot started to use it;
// and a home template a bot was pointed at after Delete counted its bots is refused as in use.

const knex = await connectTestDatabase();
after(() => knex.destroy());

// What Pantry's template says it does, after its greeting's "Hi {firstName}, I'm Pantry.".
const PANTRY_DOES = "I plan the week's dinners and write the shopping list, grouped by aisle. Tell me what you need, for example \"plan dinners for this week\", \"what can I make with chicken and rice?\" or \"we're vegetarian on Mondays\".";
// The coach template's newest change (bot-templates/coach.json).
const COACH_CHANGE = Object.freeze({
  date: "2026-12-02",
  text: "Introduces itself and gets to work on what you ask: no setup questions first. It asks only what it must know, when it needs it."
});

test("a person whose name is only their email's handle is greeted by no name", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId } = await seedHome(knex, context);
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const [sam] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `samrivera-${stamp}`, email: `samrivera@example.com`, username: `samrivera${stamp}`, display_name: "samrivera"
  }).returning("id");
  const samId = String(sam.id);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: samId, role_sid: "member", status: "active" });
  const bot = await kit.templates.addFromTemplate("weekly-meal-planner", "samrivera", memberOptions({ userId: samId, homeId }));
  const chat = await knex("conversations").where({ direct_user_id: samId, direct_bot_id: bot.id }).first();
  const said = await knex("messages").where({ conversation_id: chat.id, kind: "text" }).pluck("body");
  assert.deepEqual(said.map((body) => body.text), [`Hi, I'm Pantry. ${PANTRY_DOES}`]);
});

test("a bot's Instructions show its library template's newest change made after it started on it", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { as, bot } = await seedHome(knex, context);
  const coach = await bot("Coach", { library_template: "coach", template_since: "2026-12-01T09:00:00Z" });
  assert.deepEqual((await kit.templates.instructionsOf(coach, as("anna"))).template.changed, COACH_CHANGE);
});

test("a bot's Instructions show its library template's change made the day it started on it", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { as, bot } = await seedHome(knex, context);
  const coach = await bot("Coach", { library_template: "coach", template_since: "2026-12-02T18:00:00Z" });
  assert.deepEqual((await kit.templates.instructionsOf(coach, as("anna"))).template.changed, COACH_CHANGE);
});

test("a bot's Instructions show no change of its library template made before it started on it", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { as, bot } = await seedHome(knex, context);
  const coach = await bot("Coach", { library_template: "coach", template_since: "2026-12-03T09:00:00Z" });
  assert.equal((await kit.templates.instructionsOf(coach, as("anna"))).template.changed, null);
});

/**
 * The home's templates (botTemplates.js) over the kit's records, with `remove` standing in for records.homeTemplates.remove:
 * given the real one, in Delete's transaction.
 */
function templatesRemovingWith(kit, remove) {
  const { homeTemplates } = kit.records;
  return createBotTemplates({
    records: { ...kit.records, homeTemplates: { ...homeTemplates, remove: (id, options) => remove(homeTemplates.remove, id, options) } },
    profiles: kit.profiles,
    integrations: { app: () => null },
    env: testFeatureEnv,
    templateLinks: NO_TEMPLATE_LINKS,
    botList: kit.botList,
    apps: { catalog: { ensureTable: async () => {}, ensureOwnTable: async () => {} } }
  });
}

/** One of the home's templates, tagged `tag`, made by Anna. */
async function homeTemplate(homeId, anna, tag) {
  const [row] = await knex("home_templates").insert({
    workspace_id: homeId, tag, description: "Plans the kitchen.", instructions: "Plan the kitchen.", created_by: anna
  }).returning("id");
  return String(row.id);
}

test("a home template a bot was pointed at after Delete counted its bots is refused as in use, and kept", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, as, bot } = await seedHome(knex, context);
  const template = await homeTemplate(homeId, anna, "kitchen");
  const late = await bot("Late");
  // Another request points Late at the template just after Delete counted none, in the same moment's order: in Delete's
  // own transaction here, so the database's foreign key refuses the delete as it would the other request's.
  const templates = templatesRemovingWith(kit, async (remove, id, txOptions) => {
    await kit.records.bots.update(late, { library_template: null, home_template_id: id }, txOptions);
    return remove(id, txOptions);
  });
  await assert.rejects(templates.deleteHomeTemplate(template, as("anna")), (error) => {
    assert.deepEqual([error.statusCode, error.code, error.params, error.message], [409, "bots_template_in_use", { usedBy: 1 }, "A bot uses kitchen. Change their template first."]);
    return true;
  });
  assert.equal((await knex("home_templates").where({ id: template })).length, 1, "the template is kept");
});

test("a home template whose delete fails for another reason passes that failure on", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, as } = await seedHome(knex, context);
  const template = await homeTemplate(homeId, anna, "garden");
  const templates = templatesRemovingWith(kit, async () => {
    throw new Error("The database went away.");
  });
  await assert.rejects(templates.deleteHomeTemplate(template, as("anna")), { message: "The database went away." });
  assert.equal((await knex("home_templates").where({ id: template })).length, 1, "the template is kept");
});
