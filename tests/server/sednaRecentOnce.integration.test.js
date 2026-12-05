import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { z } from "zod";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { startFakeSedna } from "../support/fakeSedna.mjs";
import { buildSednaTools } from "../../packages/bots/src/server/sednaTools.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { loadCatalogue } from "../../packages/integrations/src/server/catalogue.js";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { createFeedPositions } from "../../packages/integrations/src/server/feedPositions.js";
import { INTEGRATIONS_OWNS, homeDirectory } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createSednaCredentials } from "../../packages/integrations/src/server/sednaCredentials.js";

// A person's place in Sedna's feed for "recent" mail (D-225) is a claim (D-15): two of their asks at once, as on two
// servers, both read from the same place, and only the one that keeps its new place hands the mail; the other reads on
// from there. So no mail is handed twice. Against the disposable test database and the stand-in Sedna (fakeSedna.mjs).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");
const VAULT = randomBytes(32).toString("base64");

/** A home whose owner, Pat, is Sedna's user 201 by email, and its Sedna account, connected. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const sedna = await startFakeSedna();
  cleanup.after(() => sedna.close());
  const stamp = `${process.pid}${randomBytes(3).toString("hex")}`;
  const [user] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `pat-${stamp}`, email: "pat@acme.example", username: `pat${stamp}`, display_name: "pat"
  }).returning("id");
  const pat = String(user.id);
  const [home] = await knex("workspaces").insert({ slug: `recent-${stamp}`, name: "Shipping", owner_user_id: pat, is_personal: false }).returning("id");
  const homeId = String(home.id);
  cleanup.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").where({ id: pat }).del();
  });
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: pat, role_sid: "owner", status: "active" });
  const [account] = await knex("plugin_accounts").insert({ user_id: pat, workspace_id: homeId, plugin_id: "sedna", name: "" }).returning("*");

  const { profiles, memberships, features } = await ownedHandles(knex, cleanup, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const catalogue = (await loadCatalogue()).filter((entry) => entry.id === "sedna");
  const connections = {
    ...createConnections({
      resources,
      accounts,
      catalogue,
      systemContext,
      env: { APP_ENV: "test", APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT },
      providers: {},
      isMember: async () => true,
      recordActivity: async () => {},
      credentialKinds: { sedna: createSednaCredentials({ standIn: sedna.url }) },
      ...homeDirectory({ memberships, profiles })
    }),
    ...createFeedPositions({ accounts, feeds: resources.pluginAccountFeeds })
  };
  const as = (manage = false) => requestContextOptions({ user: { id: pat }, workspace: { id: homeId }, permissions: manage ? ["workspace.settings.update"] : [] });
  await connections.saveCredentials(account.id, { tenant: "acme", clientId: sedna.clientId, clientSecret: sedna.clientSecret }, as(true));
  return { knex, sedna, connections, accounts, account, pat, as };
}

/** Pat's bot's Sedna tools for one reply, with `connections` as the reply's server has them. */
function patBot({ accounts, pat, as }, connections) {
  const integrations = {
    reachableAccounts: async (call) => (await accounts.reachable(call)).filter((entry) => entry.pluginId === "sedna" && entry.status === "connected"),
    connections
  };
  return buildSednaTools({
    appFor: () => ({ integrations, reach: { userId: pat, personal: true }, call: as() }),
    attempt: async () => ({ error: "No changes in this test." }),
    attempted: [],
    files: { store: {} },
    place: {},
    keep: async () => {
      throw new Error("No files are kept in this test.");
    },
    after: [],
    removed: [],
    failed: (error) => ({ error: error.message }),
    statusLine: z.string().optional(),
    inTime: (work) => work,
    untrustedMail: (text) => text
  });
}

/**
 * Connections whose first `readers` reads of the person's place wait for one another, as two servers' asks at the same
 * moment do: each has read the same place before either keeps its new one.
 */
function together(connections, readers) {
  let waiting = readers;
  let release;
  const all = new Promise((resolve) => { release = resolve; });
  return {
    ...connections,
    async feedPosition(...args) {
      const place = await connections.feedPosition(...args);
      if (waiting > 0) {
        waiting -= 1;
        if (waiting === 0) release();
        await all;
      }
      return place;
    }
  };
}

test("two asks for recent mail at once, as on two servers, hand each new message once", async (context) => {
  const setUp = await setup(context);
  const { sedna, connections } = setUp;
  // Pat has looked before (D-225), so their place is kept; then three messages come in.
  await patBot(setUp, connections).sednaMessages.execute({ action: "recent" });
  for (const subject of ["Fixture A", "Fixture B", "Fixture C"]) sedna.receive({ subject });

  const both = together(connections, 2);
  const answers = await Promise.all([patBot(setUp, both), patBot(setUp, both)].map((bot) => bot.sednaMessages.execute({ action: "recent" })));
  const handed = answers.flatMap((answer) => answer.result.messages.map((message) => message.subject)).sort();
  assert.deepEqual(handed, ["Fixture A", "Fixture B", "Fixture C"], "each message handed once, by one of the two");
  assert.deepEqual(answers.map((answer) => answer.result.messages.length).sort(), [0, 3]);

  // The place kept is the one that handed them: the next ask has nothing new.
  const next = await patBot(setUp, connections).sednaMessages.execute({ action: "recent" });
  assert.deepEqual(next.result.messages, []);
});

test("two first asks at once make the person's place once, and the second reads on from it", async (context) => {
  const setUp = await setup(context);
  const { knex, connections, account } = setUp;
  const both = together(connections, 2);
  const answers = await Promise.all([patBot(setUp, both), patBot(setUp, both)].map((bot) => bot.sednaMessages.execute({ action: "recent" })));
  // A first ask starts at the newest page of the feed, whose newest message (1003) it hands; the second, made at the same
  // moment, reads on from the place the first made and hands it no more.
  assert.deepEqual(answers.flatMap((answer) => answer.result.messages.map((message) => message.id)), ["1003"]);
  assert.equal((await knex("plugin_account_feeds").where({ account_id: account.id })).length, 1);
});
