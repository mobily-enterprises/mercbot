import assert from "node:assert/strict";
import test from "node:test";
import { createScriptLayers } from "../../packages/apps/src/server/scriptLayers.js";

// An app's nudge of the home's layers (D-254), `layers.refresh`, as a script's run calls it: a member's run brings the
// linked calendars' turn forward; a public app's visitor's run is refused in words, as every other layer call is (the
// layers never act for a visitor), and the schedule is never asked.

/** The run's parts the layers take, standing in: no connected app is ever called, and each nudge of the schedule kept. */
function layersFor() {
  const nudged = [];
  const connectedApps = { forRun: () => async () => assert.fail("no connected account is called") };
  const schedule = { forHome: () => ({}), address: () => "", nudge: async (...args) => { nudged.push(args); } };
  const layers = createScriptLayers({ connectedApps, webhooks: { seal: () => "seal" }, schedule, homeZone: { zoneOf: async () => "UTC" } });
  const run = (reach = {}) => layers.forRun({
    ctx: { options: { context: { workspace: { id: "5" } } }, ...reach },
    limits: { data: 50 },
    row: { kind: "action" },
    hostWith: () => async () => assert.fail("no record is read"),
    personOfRun: async () => null
  });
  return { nudged, run };
}

test("a member's run brings the linked calendars' turn forward", async () => {
  const { nudged, run } = layersFor();
  assert.deepEqual(await run()("layers", "refresh", ["calendars"]), { refreshing: true });
  assert.deepEqual(nudged, [["5", "calendars", ""]]);
});

test("a public app's visitor's run is refused in words, and the schedule is never asked", async () => {
  const { nudged, run } = layersFor();
  await assert.rejects(run({ visitor: { id: "v1" }, access: {} })("layers", "refresh", ["calendars"]), {
    message: "the home's calendars and address books are for the home's people: a public app's visitors can't use them"
  });
  assert.deepEqual(nudged, []);
});
