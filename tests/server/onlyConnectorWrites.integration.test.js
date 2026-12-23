import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/integrations/src/server/registerRoutes.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { homeOfPeople } from "../support/homes.mjs";
import { startIntegrations } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Every connected account is its home's (D-111, D-319), and the person who connected one may switch on "Only I can send
// or change things with this account" (plugin_accounts.only_connector_writes, off by default): everyone else in the
// home, and their bots, still read it. Only that person may turn it on or off, not the home's owners and admins, and
// the accounts the bots are given carry it. Kim connects the Rossi family's Gmail; Max is a member, Pat the owner and
// Lee an admin. Against the disposable test database, each route called as JSKIT calls it.

const SWITCH = "PUT /api/w/:workspaceSlug/plugin-accounts/:accountId/only-connector-writes";
const CATALOGUE = [{ id: "gmail", name: "Gmail", oauth: { provider: "google", scopes: [] } }];
const CONNECTIONS = { lacksAccess: () => false, keyKindOf: () => null, github: { shown: () => null } };
const ONLY_THE_CONNECTOR = {
  status: 403,
  code: "integrations_account_connector_only",
  error: "Only the person who connected this account can turn this on or off."
};

async function setup(context) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const { homeId, people: [pat, kim, max, lee] } = await homeOfPeople(
    { knex, cleanup },
    ["Pat", "Kim", "Max", { name: "Lee", role: "admin" }],
    { name: "Rossi family", slug: "rossi" }
  );
  const { slug } = await knex("workspaces").where({ id: homeId }).first("slug");
  const roles = new Map([[pat, "owner"], [lee, "admin"]]);
  /** A person's call options in the home, as their request's are: its owners and admins manage it. */
  const as = (userId) => requestContextOptions({
    user: { id: userId },
    workspace: { id: homeId, slug },
    membership: { roleSid: roles.get(userId) ?? "member" },
    permissions: roles.has(userId) ? ["workspace.settings.update"] : []
  });
  const { integrations, accounts } = await startIntegrations(knex, cleanup, { catalogue: CATALOGUE, connections: CONNECTIONS });
  const routes = registeredRoutes((http) => registerRoutes(http, { integrations, accounts, catalogue: CATALOGUE, env: {} }));
  const { accountId } = await integrations.addAccount("gmail", "family", as(kim));
  await knex("plugin_accounts").where({ id: accountId }).update({ status: "connected", label: "kim@example.com" });

  /** The switch's route, called by `userId` with `body`: its status and answer. */
  async function turn(userId, body) {
    const route = routes.get(SWITCH);
    assert.ok(route, `${SWITCH} is a route`);
    assert.equal(route.meta.visibility, "workspace_user", "it is the home's");
    return callRoute(route.handler, { params: { workspaceSlug: slug, accountId }, body, query: {}, callOptions: async () => as(userId) });
  }
  /** What the database holds. */
  const stored = async () => (await knex("plugin_accounts").where({ id: accountId }).first("only_connector_writes")).only_connector_writes;
  /** The Gmail account's switch in a list answer's apps. */
  const switchIn = (plugins) => plugins.find((plugin) => plugin.id === "gmail").accounts.find((account) => account.id === accountId).onlyConnectorWrites;
  return { integrations, accountId, as, turn, stored, switchIn, pat, kim, max, lee };
}

test("an account starts with everyone in the home free to send and change things through it", async (context) => {
  const { integrations, as, stored, switchIn, kim, max } = await setup(context);
  assert.deepEqual(
    [await stored(), switchIn((await integrations.list(as(kim))).plugins), switchIn((await integrations.list(as(max))).plugins)],
    [false, false, false]
  );
});

test("the person who connected it turns it on, then off, each answered with the list as it then stands", async (context) => {
  const { turn, stored, switchIn, kim } = await setup(context);
  const on = await turn(kim, { onlyConnectorWrites: true });
  assert.deepEqual([on.status, switchIn(on.body.plugins), await stored()], [200, true, true]);
  const off = await turn(kim, { onlyConnectorWrites: false });
  assert.deepEqual([off.status, switchIn(off.body.plugins), await stored()], [200, false, false]);
});

test("another member, the home's owner and its admin may not turn it on, and it stays off", async (context) => {
  const { turn, stored, pat, max, lee } = await setup(context);
  for (const person of [max, pat, lee]) {
    const { status, body } = await turn(person, { onlyConnectorWrites: true });
    assert.deepEqual({ status, code: body.code, error: body.error }, ONLY_THE_CONNECTOR);
  }
  assert.equal(await stored(), false);
});

test("another member, the home's owner and its admin may not turn it off, and it stays on", async (context) => {
  const { turn, stored, kim, pat, max, lee } = await setup(context);
  await turn(kim, { onlyConnectorWrites: true });
  for (const person of [max, pat, lee]) {
    const { status, body } = await turn(person, { onlyConnectorWrites: false });
    assert.deepEqual({ status, code: body.code, error: body.error }, ONLY_THE_CONNECTOR);
  }
  assert.equal(await stored(), true);
});

test("someone who may not change it is refused before what they sent is read", async (context) => {
  const { turn, pat } = await setup(context);
  const { status, body } = await turn(pat, { onlyConnectorWrites: "yes" });
  assert.deepEqual({ status, code: body.code, error: body.error }, ONLY_THE_CONNECTOR);
});

test("anything but on or off is refused, and nothing changes", async (context) => {
  const { turn, stored, kim } = await setup(context);
  for (const body of [{ onlyConnectorWrites: "true" }, { onlyConnectorWrites: 1 }, { onlyConnectorWrites: null }, {}]) {
    const answer = await turn(kim, body);
    assert.deepEqual(
      { status: answer.status, code: answer.body.code, error: answer.body.error },
      { status: 400, code: "integrations_account_connector_only_invalid", error: "Choose on or off." }
    );
  }
  assert.equal(await stored(), false);
});

test("everyone else in the home sees it on in Connect accounts' list", async (context) => {
  const { integrations, turn, switchIn, as, kim, max, pat } = await setup(context);
  await turn(kim, { onlyConnectorWrites: true });
  assert.deepEqual([switchIn((await integrations.list(as(max))).plugins), switchIn((await integrations.list(as(pat))).plugins)], [true, true]);
});

test("the accounts the bots are given carry it, for everyone in the home", async (context) => {
  const { integrations, turn, accountId, as, kim, max } = await setup(context);
  const given = async (person) => (await integrations.reachableAccounts(as(person), { status: "connected", pluginIds: ["gmail"] }))
    .map((account) => [account.id, account.userId, account.onlyConnectorWrites]);
  assert.deepEqual(await given(max), [[accountId, kim, false]]);
  await turn(kim, { onlyConnectorWrites: true });
  assert.deepEqual([await given(max), await given(kim)], [[[accountId, kim, true]], [[accountId, kim, true]]]);
});
