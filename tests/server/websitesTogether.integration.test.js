import assert from "node:assert/strict";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A home's own website (D-84) against the disposable test database: what the database keeps of it. A website's kind is
// a folder or S3-compatible storage, which the database refuses any other of as the code does (websites_kind_unknown,
// websites.test.js). Two publishes of one page at the same moment are websitesPublishFailure's: one is refused while the
// other holds the website.

/** A person and a home of the test's own with a bot, gone when the test ends. */
async function homeOfOwn(knex, cleanup) {
  const [person] = await newPeople({ knex, cleanup }, ["Pat"]);
  const { homeId } = await newHome({ knex, cleanup }, person, { ownerMember: false, name: "Website", slug: "site" });
  const [bot] = await knex("bots").insert({ made_by: person, workspace_id: homeId, name: "Paige", color: "#1E86FC" }).returning("id");
  return { homeId, botId: String(bot.id) };
}

test("the database refuses a website of a kind other than a folder or S3-compatible storage", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const { homeId } = await homeOfOwn(knex, cleanup);
  const row = (kind) => ({ workspace_id: homeId, kind, base_url: "https://pages.example/", settings: {} });
  const refusedBy = async (kind) => (await knex("home_websites").insert(row(kind)).then(() => null, (refusal) => refusal))?.constraint ?? null;
  assert.equal(await refusedBy("ftp"), "home_websites_kind_check");
  assert.equal(await refusedBy("s3"), null, "S3-compatible storage is kept");
  await knex("home_websites").where({ workspace_id: homeId }).del();
  assert.equal(await refusedBy("folder"), null, "a folder is kept");
});
