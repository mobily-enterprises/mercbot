import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createConnectorAccounts } from "../../packages/integrations/src/server/connectorAccounts.js";

// A connected account of an app that hosts its own connection point (D-34, D-265), once signed in: a renewal the app
// fails for now leaves the account connected, an app with tools of its own is never run as a connection point, its
// actions are asked for at most every 10 minutes, and an app whose actions can't be read right after a sign-in still
// connects. The account, its app and the app's sign-in server are stand-ins kept in memory, with no network and no
// database; the catalogue entries are the plugins' own plugin.json.
const plugin = (id) => JSON.parse(readFileSync(new URL(`../../plugins/${id}/plugin.json`, import.meta.url), "utf8"));
const CATALOGUE = [plugin("vibe64"), plugin("gmail")];
const HOUR = 3600000;

/**
 * The account `fields` describe (a Vibe64 one, connected, by default), as its records keep it, with its app, the app's
 * sign-in server (`refresh`) and the app's own answers (`app`): how often its actions were asked for in `asked`.
 */
function connected({ fields = {}, refresh = async () => assert.fail("nothing is renewed"), app = {} } = {}) {
  const account = {
    id: "7", pluginId: "vibe64", name: "Work", label: "pat@example.com", status: "connected", address: "https://vibe64.example/mcp",
    tokens: { access: "key-1", refresh: "refresh-1", expiresAt: Date.now() + HOUR },
    ...fields
  };
  const asked = { tools: 0 };
  const accounts = {
    whenRemoved: () => () => {},
    reachableAccount: async () => ({ ...account }),
    withLockedAccount: async (_account, _options, work) => work({ ...account }, {}),
    patchAccount: async (_account, changes) => { Object.assign(account, changes); }
  };
  const connector = {
    provider: async () => ({ name: "Vibe64" }),
    tools: async () => {
      asked.tools += 1;
      return [{ name: "list_projects", title: "", description: "", inputSchema: { type: "object" }, annotations: {} }];
    },
    storeTools: async () => {},
    ...app
  };
  const keys = createConnectorAccounts({
    connector,
    accounts,
    oauthClient: { refresh },
    pluginOf: (pluginId) => CATALOGUE.find((entry) => entry.id === pluginId) || null,
    tokens: { seal: async (_accountId, value) => value, open: async (_accountId, value) => value },
    paced: () => async () => assert.fail("nothing reaches the app here")
  });
  return { keys, account, asked };
}

test("a renewal the app fails for now is a 502 to try again, and the account stays connected with its keys", async () => {
  const tokens = { access: "key-1", refresh: "refresh-1", expiresAt: Date.now() - 1000 };
  const { keys, account } = connected({
    fields: { tokens },
    refresh: async () => { throw Object.assign(new Error("temporarily_unavailable"), { error: "temporarily_unavailable" }); }
  });
  await assert.rejects(keys.tools("7", {}), {
    statusCode: 502,
    code: "integrations_connector_renewal_failed",
    message: "Vibe64 didn't renew the sign-in. Try again in a few minutes.",
    params: { app: "Vibe64" }
  });
  assert.deepEqual([account.status, account.tokens], ["connected", tokens]);
});

test("an account of an app with tools of its own is never run as a connection point", async () => {
  for (const [pluginId, message, app] of [
    ["gmail", "Gmail has its own tools, not a connection point.", "Gmail"],
    ["gone-app", "That app has its own tools, not a connection point.", "gone-app"]
  ]) {
    const { keys, asked } = connected({ fields: { pluginId } });
    await assert.rejects(keys.tools("7", {}), { statusCode: 400, code: "integrations_connector_not_connector", message, params: { app } }, pluginId);
    assert.equal(asked.tools, 0, pluginId);
  }
});

test("an account's actions are kept 10 minutes, then asked of the app again", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 6, 9) });
  const { keys, asked } = connected();
  assert.deepEqual((await keys.tools("7", {})).map((tool) => tool.name), ["list_projects"]);
  context.mock.timers.tick(10 * 60000 - 1);
  await keys.tools("7", {});
  assert.equal(asked.tools, 1, "kept until 10 minutes have passed");
  context.mock.timers.tick(1);
  await keys.tools("7", {});
  assert.equal(asked.tools, 2, "asked again at 10 minutes");
});

test("an app whose actions can't be read right after a sign-in gives no label, and the sign-in goes on", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const stored = [];
  const { keys } = connected({
    app: {
      signedIn: async () => { throw new Error("Vibe64 took too long to answer."); },
      storeTools: async (_plugin, tools) => { stored.push(tools); }
    }
  });
  assert.equal(await keys.signedIn(CATALOGUE[0], "key-1", {}), null);
  assert.deepEqual(stored, [], "no actions are stored");
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [
    ["Reading Vibe64's actions after a sign-in failed; it's connected anyway.", "Vibe64 took too long to answer."]
  ]);
});
