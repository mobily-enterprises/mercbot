import assert from "node:assert/strict";
import test, { after } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// The home's main bot (botSettings.js updateBot): making another bot the main bot leaves the home with that one main bot
// and tells everyone in the home it changed; making the main bot main again changes nothing and tells no one.

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** Each bot of the home by name, with whether it's the main bot, by name. */
const mains = async (homeId) => (await knex("bots").where({ workspace_id: homeId }).orderBy("name").select("name", "is_main"))
  .map((row) => [row.name, row.is_main]);

test("making another bot the main bot leaves it the home's one main bot, and everyone in the home hears it changed", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, ben, as, bot } = await seedHome(knex, context);
  await bot("Mercbot", { is_main: true });
  const chef = await bot("Chef");
  const listed = await kit.settings.updateBot(chef, { main: true }, as("anna"));
  assert.equal(listed.isMain, true);
  assert.deepEqual(await mains(homeId), [["Chef", true], ["Mercbot", false]]);
  const heard = kit.calls.told.filter((notice) => notice.event.type === "bot");
  assert.deepEqual(heard.map((notice) => [notice.event, notice.keys.sort()]), [[{ type: "bot", botId: chef, change: "changed" }, [anna, ben].sort()]]);
});

test("making the main bot main again changes nothing and tells no one", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, as, bot } = await seedHome(knex, context);
  const main = await bot("Mercbot", { is_main: true });
  await bot("Chef");
  assert.equal((await kit.settings.updateBot(main, { main: true }, as("anna"))).isMain, true);
  assert.deepEqual(await mains(homeId), [["Chef", false], ["Mercbot", true]]);
  assert.deepEqual(kit.calls.told.filter((notice) => notice.event.type === "bot"), []);
});
