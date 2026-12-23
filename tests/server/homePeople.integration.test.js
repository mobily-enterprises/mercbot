import assert from "node:assert/strict";
import test from "node:test";
import { firstMembers } from "../../packages/integrations/src/server/homePeopleRepository.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The home's people as Connect apps reads them (D-93, homePeopleRepository.js firstMembers): the first `limit` of a
// home's active members by user id, and how many it has, on JSKIT's own workspaces.memberships over this file's test
// database copy. A removed member and another home's members are never among them.

/**
 * A home of four active members (its owner first) and a removed one, beside another home of two: the people's ids in
 * the order made (so by id), and firstMembers of the first home.
 */
async function homes(context) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const kit = { knex, cleanup };
  const people = await newPeople(kit, ["Ann", "Ben", "Cal", "Dee", "Eve", "Fay", "Gus"]);
  const [ann, ben, cal, dee, eve, fay, gus] = people;
  const { homeId } = await newHome(kit, ann, { members: [ben, [cal, "member", "removed"], [dee, "admin"], eve] });
  await newHome(kit, fay, { members: [gus, ben] });
  const { memberships } = await ownedHandles(knex, cleanup, {});
  const options = requestContextOptions({ user: { id: ann }, workspace: { id: homeId } });
  return { people: { ann, ben, cal, dee, eve }, first: (limit) => firstMembers(memberships, homeId, limit, options) };
}

test("below the limit: every active member of the home by id, and their number", async (context) => {
  const { people: { ann, ben, dee, eve }, first } = await homes(context);
  assert.deepEqual(await first(10), { ids: [ann, ben, dee, eve], total: 4 });
});

test("at the limit: the page is every active member, and the count says so", async (context) => {
  const { people: { ann, ben, dee, eve }, first } = await homes(context);
  assert.deepEqual(await first(4), { ids: [ann, ben, dee, eve], total: 4 });
});

test("above the limit: the first active members by id, and how many the home has", async (context) => {
  const { people: { ann, ben }, first } = await homes(context);
  assert.deepEqual(await first(2), { ids: [ann, ben], total: 4 });
});
