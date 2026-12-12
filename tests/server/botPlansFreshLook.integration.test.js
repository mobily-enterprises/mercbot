import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { BOT_PALETTE } from "../../packages/bots/src/server/botPalette.js";
import { CLOUD_SHAPES } from "../../packages/bots/src/server/botRows.js";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// Add bots' suggestions (D-109, botPlans.js): a suggested bot that isn't a library one gets a fresh look, unlike the
// home's bots' and each other's while any is left. Each test's home has bots in every look but the ones it leaves free,
// so the look a new bot gets is known. Against the disposable test database; the planning call is a fake answering the
// plan the test gives.

const knex = await connectTestDatabase();
after(() => knex.destroy());

// The colours a fresh look is picked from: the palette's, but black.
const COLOURS = BOT_PALETTE.filter((colour) => colour !== "#000000");
const newBot = (name) => ({ new: { name, tag: `r${randomBytes(3).toString("hex")}`, description: "Plans the staff rota each week." }, why: "No library bot does it." });

/**
 * Anna's home with a bot in every cloud shape but `freeShapes`, between them in every colour but `freeColours`, and the
 * suggestions for it, whose planning call answers `bots`.
 */
async function homeLeaving(context, { freeShapes, freeColours, bots }) {
  // Each pick takes the first look still free (Math.random's edge, moved as a clock is), so a look that ignored the
  // home's bots, or two new bots taking the same one, would show.
  context.mock.method(Math, "random", () => 0);
  const kit = await startSurfaces(knex, context, { write: async () => JSON.stringify({ name: "Rota", summary: "A rota", bots }) });
  const { homeId, anna, as } = await seedHome(knex, context);
  const shapes = CLOUD_SHAPES.filter((shape) => !freeShapes.includes(shape));
  const colours = COLOURS.filter((colour) => !freeColours.includes(colour));
  await knex("bots").insert(shapes.map((shape, index) => ({
    workspace_id: homeId, made_by: anna, name: `Bot ${index}`, shape, color: colours[index % colours.length], library_template: "general"
  })));
  return { propose: async () => (await kit.plans.propose({ describe: "Plan the staff rota" }, as("anna"))).plan };
}

test("a new bot's look is the one shape and colour the home's bots haven't got", async (context) => {
  const { propose } = await homeLeaving(context, { freeShapes: ["rainbow"], freeColours: ["#8F59F9"], bots: [newBot("Rota")] });
  const plan = await propose();
  assert.deepEqual(plan.bots.map((bot) => [bot.name, bot.shape, bot.color]), [["Rota", "rainbow", "#8F59F9"]]);
});

test("two new bots get looks unlike each other's as well as the home's", async (context) => {
  const { propose } = await homeLeaving(context, {
    freeShapes: ["rainbow", "night"],
    freeColours: ["#13B7A2", "#8F59F9"],
    bots: [newBot("Rota"), newBot("Pantry Count")]
  });
  const plan = await propose();
  assert.deepEqual(plan.bots.map((bot) => [bot.name, bot.shape, bot.color]), [
    ["Rota", "rainbow", "#13B7A2"],
    ["Pantry Count", "night", "#8F59F9"]
  ]);
});
