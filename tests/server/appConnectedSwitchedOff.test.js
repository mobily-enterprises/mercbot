import assert from "node:assert/strict";
import test from "node:test";
import { createAppConnected } from "../../packages/bots/src/server/appConnected.js";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { accessOf } from "../support/appKey.mjs";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import gmail from "../../plugins/gmail/plugin.json" with { type: "json" };

// An app's script calling an action whose tool the person switched off in Connect apps (D-136): every action of a grouped
// tool removed for them (toolSwitches' `removed`) leaves no tool to run, and the script is told so, with nothing reaching
// the app.

test("a script's action whose tool the person switched off in Connect accounts is refused as switched off, reaching no app", async (context) => {
  const calls = routeFetch(context, {}, { record: ({ url }) => url, otherwise: (url) => { throw new Error(`No stand-in answers ${url}`); } });
  const integrations = {
    app: (id) => (id === "gmail" ? gmail : null),
    appName: (id) => (id === "gmail" ? "Gmail" : id),
    toolSwitches: async () => ({
      skip: {},
      removed: ["mail_account.whoami", "mail_account.labels", "mail_account.filters", "mail_account.arrived"],
      turnedOff: [],
      connected: ["gmail"]
    }),
    reachableAccounts: async () => [{ id: "1", pluginId: "gmail", name: "", label: "pat@example.com", status: "connected", userId: "7" }],
    connections: { accessToken: async (id) => accessOf(`key-${id}`) },
    connectors: { apps: () => [] }
  };
  const connected = createAppConnected({
    integrations,
    profiles: { findById: async () => ({ email: "pat@example.com" }) },
    env: { APP_ENV: "test" },
    records: { work: null, bots: null, turns: null },
    apps: null,
    approvals: { decide: async () => "allow" },
    meter: createMeter({ recorder: FREE_RECORDER })
  });
  await assert.rejects(connected.run({ context: { actor: { id: "7" } } }, { app: "gmail", action: "mail_account.whoami" }, "read"), {
    code: "apps_connected_switched_off",
    message: "Gmail's mail_account.whoami is switched off for this person in Connect accounts."
  });
  assert.deepEqual(calls, []);
});
