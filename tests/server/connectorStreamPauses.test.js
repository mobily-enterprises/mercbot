import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { STREAMS, createConnectorStreams } from "../../packages/integrations/src/server/connectorStreams.js";

// An app's event stream opened again after each pause (D-265, connectorStreams.js): stand-ins for the accounts, the
// watches and the connection; the pauses pass on a clock the test moves. connectorStreamSweeps.integration.test.js has
// the leases on the database.
const plugin = { id: "projects", name: "Projects", mcp: { url: "https://projects.example/mcp", stream: { watch: "watch", unwatch: "unwatch" } } };
const found = { id: "1", pluginId: "projects", userId: "7", workspaceId: "5", address: null };

test("a stream opened again after many pauses keeps one wait on its stop at a time, never one a pause", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  context.mock.method(console, "warn", () => {});
  let signal = null;
  let opened = 0;
  const streams = createConnectorStreams({
    accounts: {
      claimStreams: async () => [found],
      renewStreams: async (ids) => new Set(ids),
      handOverStream: async () => {},
      anyAccount: async () => null
    },
    watches: { ofAccounts: async () => [] },
    notices: { subscribeAll: () => () => {} },
    catalogue: [plugin],
    // The app offers no stream: each try ends at once, and the stream is opened again after its pause.
    connectorStream: async (_accountId, _options, handlers) => {
      signal = handlers.signal;
      opened += 1;
      return "none";
    },
    systemContext: () => ({ forWorkspace: () => ({}) })
  });
  const settled = async () => {
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  await streams.start(async () => {});
  for (let pause = 0; pause < 12; pause += 1) {
    await settled();
    context.mock.timers.tick(STREAMS.pausesMs.at(-1));
  }
  await settled();

  assert.deepEqual({ opened, waits: getEventListeners(signal, "abort").length }, { opened: 13, waits: 1 });
  await streams.drain(0);
});
