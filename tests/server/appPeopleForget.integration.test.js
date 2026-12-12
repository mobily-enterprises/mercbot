import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { newHome, newPeople, newStamp } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { startFakeSedna } from "../support/fakeSedna.mjs";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { loadCatalogue } from "../../packages/integrations/src/server/catalogue.js";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { INTEGRATIONS_OWNS, homeDirectory } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createSednaCredentials } from "../../packages/integrations/src/server/sednaCredentials.js";

// Forgetting who a person picked as themselves at an app connected with the home's API credentials (D-93,
// appPeople.js forgetAppPerson): a person's own pick by them, anyone's by an owner or admin, and a person named by
// something other than an id is no one. Against the disposable test database and the stand-in Sedna (fakeSedna.mjs);
// sednaCredentials.integration.test.js has a person forgetting their own pick, and a member refused someone else's.
const VAULT = randomBytes(32).toString("base64");
const MANAGE = ["workspace.settings.update"];

/**
 * A home of the test's own: Pat owns it and Lee is an admin, both Sedna users by address; Sam, a member, signs in with
 * an address Sedna doesn't know and has picked Sedna's Sam Poe (203) as himself, waiting for an owner or admin.
 */
async function setup(context) {
  const knex = await connectTestDatabase();
  const sedna = await startFakeSedna();
  const kit = { knex, cleanup: context };
  const [pat, lee, sam] = await newPeople(kit, [
    { name: "Pat", email: "pat@acme.example" },
    { name: "Lee", email: "lee@acme.example" },
    { name: "Sam", email: `sam-${newStamp()}@home.example` }
  ]);
  const { homeId } = await newHome(kit, pat, { members: [[lee, "admin"], sam], name: "Shipping", slug: "forget" });
  const [account] = await knex("plugin_accounts").insert({ user_id: pat, workspace_id: homeId, plugin_id: "sedna", name: "", pace: "fast" }).returning("id");
  context.after(async () => {
    await knex.destroy();
    await sedna.close();
  });
  const { profiles, memberships, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const connections = createConnections({
    resources,
    accounts: createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext }),
    systemContext,
    catalogue: (await loadCatalogue()).filter((entry) => entry.id === "sedna"),
    env: { APP_ENV: "test", APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT },
    providers: {},
    isMember: async () => true,
    recordActivity: async () => {},
    credentialKinds: { sedna: createSednaCredentials({ standIn: sedna.url }) },
    ...homeDirectory({ memberships, profiles })
  });
  const as = (id, manage = false) => requestContextOptions({ user: { id }, workspace: { id: homeId }, permissions: manage ? MANAGE : [] });
  const accountId = String(account.id);
  await connections.saveCredentials(accountId, { tenant: "acme", clientId: sedna.clientId, clientSecret: sedna.clientSecret }, as(pat, true));
  await connections.pickAppUser(accountId, "203", as(sam));
  return { knex, connections, accountId, people: { pat, lee, sam }, as };
}

/** Sam's row in the home's list of who its people are at Sedna, as an owner or admin reads it. */
const samListed = async ({ connections, accountId, people, as }) =>
  (await connections.appPeople(accountId, as(people.lee, true))).people.find((entry) => entry.id === people.sam);

test("an admin forgets the pick a person of the home made, which then waits for no one", async (context) => {
  const fixture = await setup(context);
  const { knex, connections, accountId, people, as } = fixture;
  assert.deepEqual((await samListed(fixture)).asked, { id: "203", name: "Sam Poe" });
  assert.deepEqual(await connections.forgetAppPerson(accountId, people.sam, as(people.lee, true)), { forgotten: true });
  assert.equal((await samListed(fixture)).asked, null);
  assert.equal((await knex("plugin_account_people").where({ user_id: people.sam }).count("* as n").first()).n, "0");
});

test("forgetting the pick of a person named by anything but an id is refused: no such person", async (context) => {
  const fixture = await setup(context);
  const { knex, connections, accountId, people, as } = fixture;
  await assert.rejects(connections.forgetAppPerson(accountId, "x", as(people.lee, true)), {
    statusCode: 404,
    code: "integrations_app_person_not_found",
    message: "No such person."
  });
  assert.equal((await knex("plugin_account_people").where({ user_id: people.sam }).count("* as n").first()).n, "1", "Sam's pick stays");
});
