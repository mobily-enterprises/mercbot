import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { testCredentials } from "../../packages/integrations/src/server/credentials.js";
import { INTEGRATIONS_OWNS, homeDirectory } from "../../packages/integrations/src/server/IntegrationsFeature.js";

// Typed credentials (D-93, D-257), on the disposable test database: the Test button's limit, five tests an account in ten
// minutes, is counted in PostgreSQL, so every server keeps to the same five and no server's memory grows with it, and
// the tests older than the window go as the next one is made; and a label a kind finds (a feed's name, a DAV "user at
// host") is kept to the 200 characters an account's label holds. The kinds are stand-ins: what's under test is Mercbot's.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const FIELDS = [{ id: "address", label: "Email address" }, { id: "password", label: "App password" }];
const PLUGINS = {
  email: { id: "email", name: "Email", credentials: { kind: "email", home: false, fields: FIELDS } },
  "ics-feed": { id: "ics-feed", name: "Calendar feed", credentials: { kind: "ics", home: false, fields: [{ id: "link", label: "Calendar link" }] } }
};
const LONG_NAME = `Club calendar ${"x".repeat(300)}`;

/** A home of its own with its owner and an account of each app, and what a server builds on them; all gone after. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const stamp = `${process.pid}${randomBytes(3).toString("hex")}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `tc-${stamp}`, email: `tc-${stamp}@example.com`, username: `tc${stamp}`, display_name: "Tess" })
    .returning("id");
  const ownerId = String(owner.id);
  const [home] = await knex("workspaces").insert({ slug: `tc-${stamp}`, name: "Typed", owner_user_id: ownerId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: ownerId, role_sid: "owner", status: "active" });
  const [email, feed] = await knex("plugin_accounts").insert([
    { user_id: ownerId, workspace_id: homeId, plugin_id: "email", name: "" },
    { user_id: ownerId, workspace_id: homeId, plugin_id: "ics-feed", name: "" }
  ]).returning("id");
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").where({ id: ownerId }).del();
    await knex.destroy();
  });
  const { profiles, memberships, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const tested = [];
  const kinds = {
    email: { name: "Email", normalize: (values) => values, test: async (values) => tested.push(values.address) && { ok: true, steps: [] } },
    ics: {
      name: "Calendar feed",
      normalize: (values) => values,
      api: (values) => values.link,
      mint: async () => ({ access: "feed", expiresAt: new Date(Date.now() + 3600000).toISOString() }),
      check: async () => ({ label: LONG_NAME, matched: [], unmatched: [], more: false })
    }
  };
  /** One server's way to the Test button, on its own accounts service, as each server builds it. */
  const server = () => {
    const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
    return (accountId, options) => testCredentials(
      { accounts, pluginOf: (id) => PLUGINS[id], credentialKinds: kinds, tests: resources.credentialTests },
      accountId,
      { address: "pat@shop.example", password: "x" },
      options
    );
  };
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const connections = createConnections({
    resources,
    accounts,
    systemContext,
    catalogue: Object.values(PLUGINS),
    env: { APP_ENV: "test", APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") },
    providers: {},
    isMember: async () => true,
    recordActivity: async () => {},
    credentialKinds: kinds,
    ...homeDirectory({ memberships, profiles })
  });
  const as = requestContextOptions({ user: { id: ownerId }, workspace: { id: homeId }, permissions: [] });
  const rows = (accountId) => knex("credential_tests").where({ account_id: accountId }).count("* as n").first().then((row) => Number(row.n));
  return { knex, homeId, server, connections, as, tested, rows, emailId: String(email.id), feedId: String(feed.id) };
}

test("an account's five tests in ten minutes are counted for every server alike: a sixth on either is refused, nothing sent", async (context) => {
  const { server, as, tested, rows, emailId } = await setup(context);
  const [one, two] = [server(), server()];
  for (const test of [one, two, one, two, one]) assert.equal((await test(emailId, as)).ok, true);
  for (const test of [one, two]) {
    await assert.rejects(test(emailId, as), {
      statusCode: 429,
      code: "integrations_credentials_tests_limit",
      message: "That's 5 tests in 10 minutes: wait a few minutes before testing again."
    });
  }
  assert.equal(tested.length, 5, "a refused test signs in nowhere");
  assert.equal(await rows(emailId), 5, "each test made is one row, a refused one none");
});

test("tests older than ten minutes no longer count, and go as the next test is made", async (context) => {
  const { knex, homeId, server, as, rows, emailId } = await setup(context);
  await knex("credential_tests").insert(Array.from({ length: 5 }, () => ({
    workspace_id: homeId, account_id: emailId, tested_at: knex.raw("now() - interval '11 minutes'")
  })));
  assert.equal((await server()(emailId, as)).ok, true);
  assert.equal(await rows(emailId), 1, "the five old ones went");
});

test("two tests at once when an account has four keep it to five", async (context) => {
  const { knex, homeId, server, as, rows, emailId } = await setup(context);
  await knex("credential_tests").insert(Array.from({ length: 4 }, () => ({ workspace_id: homeId, account_id: emailId })));
  const answers = await Promise.allSettled([server()(emailId, as), server()(emailId, as)]);
  assert.deepEqual(answers.map((answer) => answer.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(answers.find((answer) => answer.status === "rejected").reason.code, "integrations_credentials_tests_limit");
  assert.equal(await rows(emailId), 5);
});

test("a label a kind finds is kept to the 200 characters an account's label holds", async (context) => {
  const { knex, connections, as, feedId } = await setup(context);
  const saved = await connections.saveCredentials(feedId, { link: "https://calendar.example/club.ics" }, as);
  assert.equal(saved.label, LONG_NAME.slice(0, 200));
  const row = await knex("plugin_accounts").where({ id: feedId }).first("label", "status");
  assert.deepEqual([row.label, row.status], [LONG_NAME.slice(0, 200), "connected"]);
});
