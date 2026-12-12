import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";

// A home's time zone is kept a minute on each server (homeZone.js, D-140, D-15): the server that chose a new one answers
// it at once, another answers the zone it kept until its minute has passed, on a clock the test moves.

/** Two servers' zones over one home, each having read it once (UTC, none chosen), on the test's clock from then on. */
async function twoServers(context, slug) {
  const home = await appsHome(context, { slug });
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const one = createHomeZone({ resources: home.handles });
  const other = createHomeZone({ resources: home.handles });
  assert.deepEqual([await one.zoneOf(home.options), await other.zoneOf(home.options)], ["UTC", "UTC"]);
  return { home, one, other };
}

test("the server that chose a home's time zone answers it at once", async (context) => {
  const { home, one } = await twoServers(context, "zone-chosen");
  await one.chooseZone({ type: "person", id: home.userId, name: "Pat" }, "Pacific/Auckland", home.options);
  assert.equal(await one.zoneOf(home.options), "Pacific/Auckland");
});

test("another server answers a home's old time zone until its minute has passed", async (context) => {
  const { home, one, other } = await twoServers(context, "zone-kept");
  await one.chooseZone({ type: "person", id: home.userId, name: "Pat" }, "Pacific/Auckland", home.options);
  context.mock.timers.tick(59_999);
  assert.equal(await other.zoneOf(home.options), "UTC");
  context.mock.timers.tick(1);
  assert.equal(await other.zoneOf(home.options), "Pacific/Auckland");
});
