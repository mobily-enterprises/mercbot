import assert from "node:assert/strict";
import test from "node:test";
import { createAuditReads } from "../../packages/apps/src/server/auditReads.js";

// The Activity filter's people, bots and scripts (auditReads.js actorsListed): the first 1,000 who changed something
// are listed, and past them it says there are more.

/**
 * The audit reads over a home whose trail has `count` actors: their ids a page at a time, as the handle's
 * distinctValues lists them, and each listed one's latest entry.
 */
function trailOf(count) {
  const ids = Array.from({ length: count }, (_, index) => String(index + 1).padStart(5, "0"));
  const auditEvents = {
    distinctValues: async ({ field, limit }) => {
      assert.equal(field, "actorId");
      return { values: ids.slice(0, limit), more: ids.length > limit };
    }
  };
  const repository = { latestActors: async (listed) => listed.map((id) => ({ id, type: "person", name: `Person ${Number(id)}` })).reverse() };
  return createAuditReads({ auditEvents, repository, people: {}, registry: {} });
}
const member = { options: { context: {} }, actor: { type: "person", id: "1" } };

test("a trail of 1,001 actors lists the first 1,000 and says there are more", async () => {
  const { actors, more } = await trailOf(1001).actorsListed(member);
  assert.deepEqual([actors.length, actors[0], actors.at(-1), more], [1000, { id: "00001", type: "person", name: "Person 1" }, { id: "01000", type: "person", name: "Person 1000" }, true]);
});

test("a trail of 1,000 actors lists them all and says there are no more", async () => {
  const { actors, more } = await trailOf(1000).actorsListed(member);
  assert.deepEqual([actors.length, actors.at(-1).id, more], [1000, "01000", false]);
});
