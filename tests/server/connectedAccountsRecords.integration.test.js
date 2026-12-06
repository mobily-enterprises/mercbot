import assert from "node:assert/strict";
import test from "node:test";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { separateHome } from "./testHome.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";

// The records of homes' connected accounts (D-111), on the disposable test database: a cancelled sign-in never marks an
// account that is connected, every read is a home's and never a system one's, and what waits for an account to connect
// failing once it's saved leaves it connected.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

// The provider's callback, which no one is signed in to.
const NO_ONE = requestContextOptions({});

/** The accounts' records, and a home of the test's own with the test person's accounts `rows` in it, by name. */
async function setup(context, rows) {
  const knex = await connectTestDatabase();
  const userId = String((await knex("users").first()).id);
  const homeId = await separateHome(knex, userId);
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex.destroy();
  });
  const { features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const made = await knex("plugin_accounts")
    .insert(rows.map(({ name, ...fields }) => ({ user_id: userId, workspace_id: homeId, plugin_id: "gmail", name, ...fields })))
    .returning(["id", "name"]);
  const ids = Object.fromEntries(made.map((row) => [row.name, String(row.id)]));
  const row = (name) => knex("plugin_accounts").where({ id: ids[name] }).first();
  return { knex, accounts, systemContext, ids, row, userId, homeId };
}

test("a cancelled sign-in marks an account that isn't connected, and leaves a connected one as it was", async (context) => {
  const { accounts, ids, row } = await setup(context, [
    { name: "home", status: "connected", label: "pat@example.com" },
    { name: "work", status: "needs-auth" }
  ]);
  await accounts.signInFailed(ids.home, NO_ONE);
  await accounts.signInFailed(ids.work, NO_ONE);
  const [home, work] = [await row("home"), await row("work")];
  assert.deepEqual([home.status, home.sign_in_state, home.label], ["connected", null, "pat@example.com"]);
  assert.deepEqual([work.status, work.sign_in_state], ["needs-auth", "failed"]);
});

test("a home's accounts are never read in a system context, which would reach every home's", async (context) => {
  const { accounts, systemContext } = await setup(context, [{ name: "home", status: "connected" }]);
  await assert.rejects(accounts.reachable({ context: systemContext("a read that names no home") }), {
    message: "integrations: accounts are read in a request's or a job's context in a home, not a system one."
  });
});

test("what waits for an account to connect, failing once it's saved, is told in the log and leaves it connected", async (context) => {
  const { accounts, ids, row } = await setup(context, [{ name: "home", status: "needs-auth" }]);
  const warned = context.mock.method(console, "warn", () => {});
  const stop = accounts.whenConnected(() => async () => { throw new Error("the follow-up couldn't post"); });
  context.after(stop);
  await accounts.signedIn(ids.home, { status: "connected", label: "pat@example.com", signInState: null }, NO_ONE);
  const home = await row("home");
  assert.deepEqual([home.status, home.label], ["connected", "pat@example.com"]);
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [["What waited for a connection failed once it was saved: the follow-up couldn't post"]]);
});
