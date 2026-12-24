import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectionsWith } from "../support/sealedValues.mjs";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createOAuth } from "../../packages/integrations/src/server/oauth.js";

// Signing a connected account in again (D-111) is changing it: only the person who added it and the home's owners and
// admins may start it. A member who starts it for someone else's account could put their own login, and its tokens, in
// that account's place, so the start itself is refused, before any sign-in is kept or the account is touched; the
// screen hiding Sign in again from them is not the protection.

const CATALOGUE = [{ id: "testdrive", name: "Testdrive", oauth: { provider: "test", scopes: ["files"] } }];
const ENV = {
  APP_PUBLIC_URL: "http://localhost:4000",
  TESTDRIVE_TEST_CLIENT_ID: "client",
  TESTDRIVE_TEST_CLIENT_SECRET: "secret",
  MERCBOT_VAULT_KEY: randomBytes(32).toString("base64")
};
// The provider's consent screen is only an address here: starting a sign-in reaches no server.
const PROVIDERS = {
  test: {
    name: "Testdrive",
    env: "TESTDRIVE",
    server: { issuer: "https://sign-in.example.test", authorization_endpoint: "https://sign-in.example.test/authorize", token_endpoint: "https://sign-in.example.test/token" },
    scopes: ["profile"],
    params: {}
  }
};

// One pool for the file, closed after every test's own rows are gone.
const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A person's call options in the home, as their request's would be: an owner or admin manages it, a member doesn't. */
const inHome = (userId, homeId, role) => requestContextOptions({
  user: { id: userId },
  workspace: { id: homeId },
  membership: { roleSid: role },
  permissions: role === "member" ? [] : ["workspace.settings.update"]
});

/** Pat's home, with Kim a member and Ali an admin, Pat's account in it needing a sign-in again, and its connections. */
async function setup(context) {
  const [pat, kim, ali] = await newPeople({ knex, cleanup: context }, ["Pat", "Kim", "Ali"]);
  const { homeId } = await newHome({ knex, cleanup: context }, pat, { members: [kim, [ali, "admin"]] });
  const { features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const connections = connectionsWith({
    resources,
    accounts: createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext }),
    systemContext,
    catalogue: CATALOGUE,
    env: ENV,
    providers: PROVIDERS,
    oauthClient: createOAuth({ env: ENV }),
    isMember: async () => true,
    recordActivity: async () => {},
    bridgedSignIns: null
  });
  const [account] = await knex("plugin_accounts").insert({
    user_id: pat, workspace_id: homeId, plugin_id: "testdrive", name: "family", label: "pat@example.com", status: "needs-auth", tokens: null
  }).returning("id");
  const accountId = String(account.id);
  const signInsFor = async () => (await knex("oauth_states").where({ account_id: accountId }).count({ count: "*" }).first()).count;
  const row = () => knex("plugin_accounts").where({ id: accountId }).first();
  return { connections, accountId, signInsFor, row, as: { pat: inHome(pat, homeId, "owner"), kim: inHome(kim, homeId, "member"), ali: inHome(ali, homeId, "admin") } };
}

test("a member can't start signing in again an account someone else added: refused, no sign-in kept, the account untouched", async (context) => {
  const { connections, accountId, signInsFor, row, as } = await setup(context);
  const before = await row();
  await assert.rejects(connections.connect(accountId, as.kim), {
    statusCode: 403,
    code: "integrations_account_manage_forbidden",
    message: "Only the person who added this account and the home's owners and admins can change it."
  });
  assert.equal(Number(await signInsFor()), 0, "no sign-in was kept for the member to finish");
  assert.deepEqual(await row(), before, "the account still needs its sign-in again, as it was");
});

test("the person who added the account, and the home's admin, each start its sign-in again", async (context) => {
  const { connections, accountId, signInsFor, row, as } = await setup(context);
  for (const [who, options] of [["Pat, who added it", as.pat], ["Ali, an admin", as.ali]]) {
    const { url, cookie } = await connections.connect(accountId, options);
    assert.equal(new URL(url).origin + new URL(url).pathname, "https://sign-in.example.test/authorize", who);
    assert.ok(cookie, `${who}: the sign-in belongs to their browser`);
  }
  assert.equal(Number(await signInsFor()), 2);
  assert.equal((await row()).sign_in_state, "started");
});
