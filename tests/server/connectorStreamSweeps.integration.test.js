import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople, newStamp } from "../support/homes.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createConnectorStreams } from "../../packages/integrations/src/server/connectorStreams.js";
import { createConnectorWatches } from "../../packages/integrations/src/server/connectorWatches.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";

// The event streams one server holds (D-265, connectorStreams.js), against the disposable test database: how many a
// sweep takes and a server holds, at the product's own bounds, and a stream an app ends by offering none (405) or by
// forgetting its session (404), opened again after its pause. Each stream is the connections' connectorStream as a
// stand-in answering as it does ("none", "gone", or held until its server lets it go); its own beats and pauses wait on
// a clock the test moves. The catalogue entry is plugins/vibe64/plugin.json itself.
const VIBE64 = JSON.parse(readFileSync(new URL("../../plugins/vibe64/plugin.json", import.meta.url), "utf8"));
const CLOCKED = "integrations/src/server/connectorStreams.js";

/** A held stream: open until its server lets it go, as a workspace's is. */
const heldOpen = (_id, _as, { signal }) => new Promise((resolve) => signal.addEventListener("abort", () => resolve("stopped"), { once: true }));

/**
 * A person and a home of the test's own, `connected(count)` adding that many connected Vibe64 accounts there, and
 * `serve(connectorStream)` one server's streams, started, drained when the test ends.
 */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = newStamp();
  const [userId] = await newPeople({ knex, cleanup }, ["Pat"], { stamp });
  const { homeId } = await newHome({ knex, cleanup }, userId, { name: "Streams", slug: "streams", stamp });
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const notices = { publish: async () => {}, subscribeAll: () => () => {} };
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const watches = createConnectorWatches({ watches: resources.connectorWatches, notices, systemContext, accounts });
  let added = 0;
  async function connected(count) {
    const rows = await knex("plugin_accounts").insert(Array.from({ length: count }, () => {
      added += 1;
      return { workspace_id: homeId, user_id: userId, plugin_id: "vibe64", name: `Workspace ${added}`, status: "connected", address: `https://w${added}-${stamp}.example/mcp` };
    })).returning("id");
    return rows.map((row) => String(row.id));
  }
  async function serve(connectorStream) {
    const streams = createConnectorStreams({ accounts, watches, notices, catalogue: [VIBE64], connectorStream, systemContext });
    await streams.start(async () => true);
    cleanup.after(() => streams.drain(5000));
    return streams;
  }
  return { connected, serve };
}

test("a sweep takes at most fifty streams no server holds, and the next sweep the rest", async (context) => {
  moduleClock(context, CLOCKED);
  const { connected, serve } = await setup(context);
  await connected(60);
  // Starting takes its first sweep.
  const streams = await serve(heldOpen);
  assert.equal(streams.held().length, 50);
  assert.deepEqual([await streams.sweep(), streams.held().length], [10, 60]);
  assert.deepEqual([await streams.sweep(), streams.held().length], [0, 60]);
});

test("a server holds at most a thousand streams: past them its sweeps take none", async (context) => {
  moduleClock(context, CLOCKED);
  const { connected, serve } = await setup(context);
  await connected(1010);
  const streams = await serve(heldOpen);
  const taken = [streams.held().length];
  for (let sweep = 0; sweep < 25; sweep += 1) taken.push(await streams.sweep());
  assert.deepEqual(taken, [...Array(20).fill(50), ...Array(6).fill(0)], "fifty a sweep, until a thousand are held");
  assert.equal(streams.held().length, 1000);
});

test("a stream an app offers none of is said to be asked again later, and opened again after five seconds", async (context) => {
  const clock = moduleClock(context, CLOCKED);
  const warned = [];
  context.mock.method(console, "warn", (line) => warned.push(String(line)));
  const { connected, serve } = await setup(context);
  const [accountId] = await connected(1);
  // The app answers its first stream 405, as an app with no stream does, and holds the next one open.
  const opened = [];
  await serve((id, as, handlers) => {
    opened.push(id);
    return opened.length === 1 ? Promise.resolve("none") : heldOpen(id, as, handlers);
  });
  assert.equal((await clock.passTimeout(4999)).length, 1, "a pause begins");
  assert.deepEqual(opened, [accountId], "not opened again before five seconds");
  await clock.advance(1);
  assert.deepEqual(opened, [accountId, accountId]);
  assert.deepEqual(warned, [`Vibe64 offers no event stream for account ${accountId}; asked again later.`]);
});

test("a stream whose session the app forgot is opened again after five seconds, without a warning", async (context) => {
  const clock = moduleClock(context, CLOCKED);
  const warned = [];
  context.mock.method(console, "warn", (line) => warned.push(String(line)));
  const { connected, serve } = await setup(context);
  const [accountId] = await connected(1);
  // The app answers its first stream 404, its session gone, and holds the next one open.
  const opened = [];
  await serve((id, as, handlers) => {
    opened.push(id);
    return opened.length === 1 ? Promise.resolve("gone") : heldOpen(id, as, handlers);
  });
  assert.equal((await clock.passTimeout(4999)).length, 1, "a pause begins");
  assert.deepEqual(opened, [accountId], "not opened again before five seconds");
  await clock.advance(1);
  assert.deepEqual(opened, [accountId, accountId]);
  assert.deepEqual(warned, []);
});
