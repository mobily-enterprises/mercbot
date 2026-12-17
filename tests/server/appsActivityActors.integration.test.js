import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { appsHome, appsParts, startAppsOnce } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";

// The Activity filter's people, bots and scripts (auditReads.js actorsListed): the same statements for ten actors or a
// thousand, each with the type and name of their latest entry, and only the home's own.

const fileCleanup = cleanupStack({ after });
let shared = null;
before(async () => {
  shared = await startAppsOnce();
  fileCleanup.after(() => shared.stop());
});

/** `count` actors' entries in the home, each twice: first under an older name, then as they are now. */
async function seedActors(home, count, prefix) {
  const actor = (index, name) => ({ type: index % 3 ? "person" : "bot", id: `${prefix}${String(index).padStart(4, "0")}`, name });
  const entry = (value, index) => ({ workspace_id: home.workspaceId, actor: value, via: {}, table_id: "t-1", record_id: String(index), action: "update", changes: {} });
  const indexes = Array.from({ length: count }, (_, index) => index);
  await home.knex.batchInsert("audit_events", [
    ...indexes.map((index) => entry(actor(index, `Before ${index}`), index)),
    ...indexes.map((index) => entry(actor(index, `Now ${index}`), index))
  ], 500);
  return indexes.map((index) => actor(index, `Now ${index}`));
}

/** The statements the home's Activity filter list takes, and what it lists. */
async function listed(context, count) {
  const home = await appsHome(context, { slug: `activity-actors-${count}`, shared });
  const expected = await seedActors(home, count, "a-");
  const { gate } = appsParts(home);
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  const { answer, queries } = await queriesAndAnswer(home.knex, () => gate.actorsListed(ctx));
  assert.deepEqual(answer, { actors: expected, more: false }, `${count} actors, each with their latest name`);
  return queries;
}

test("the Activity filter lists ten actors or a thousand in the same statements", async (context) => {
  const ten = await listed(context, 10);
  const thousand = await listed(context, 1000);
  assert.equal(thousand, ten, `1,000 actors took ${thousand} statements, 10 took ${ten}`);
});

test("the Activity filter lists only the home's own actors, never another home's", async (context) => {
  const home = await appsHome(context, { slug: "activity-actors-own", shared });
  const other = await appsHome(context, { slug: "activity-actors-other", shared });
  // The other home's actors sort before, between and after this home's.
  await seedActors(other, 6, "a-");
  const own = await seedActors(home, 3, "a-00");
  await seedActors(other, 2, "b-");
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  assert.deepEqual(await appsParts(home).gate.actorsListed(ctx), { actors: own, more: false });
});
