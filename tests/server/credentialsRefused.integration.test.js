import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { INTEGRATIONS_OWNS, homeDirectory } from "../../packages/integrations/src/server/IntegrationsFeature.js";

// An account connected with a typed password (an Email account, a CalDAV or CardDAV server) whose server now turns it
// down when a bot, an app or the calendar layer uses it: signed out, as a refused renewal signs an OAuth account out, so
// Connect apps asks for its details again instead of showing it connected while every use fails (2026-12-06). A key
// that was already replaced (its details entered again meanwhile) signs nothing out. On the disposable test database.

const PLUGINS = {
  caldav: { id: "caldav", name: "CalDAV", credentials: { kind: "caldav", home: false, fields: [{ id: "server", label: "Server" }, { id: "password", label: "App password" }] } }
};

async function setup(context) {
  const knex = await connectTestDatabase();
  const stamp = `${process.pid}${randomBytes(3).toString("hex")}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `cr-${stamp}`, email: `cr-${stamp}@example.com`, username: `cr${stamp}`, display_name: "Cora" })
    .returning("id");
  const ownerId = String(owner.id);
  const [home] = await knex("workspaces").insert({ slug: `cr-${stamp}`, name: "Refused", owner_user_id: ownerId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: ownerId, role_sid: "owner", status: "active" });
  const [dav] = await knex("plugin_accounts").insert({ user_id: ownerId, workspace_id: homeId, plugin_id: "caldav", name: "" }).returning("id");
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").where({ id: ownerId }).del();
    await knex.destroy();
  });
  const { profiles, memberships, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  let minted = 0;
  const kinds = {
    caldav: {
      name: "CalDAV",
      signsIn: true,
      normalize: (values) => values,
      api: (values) => values.server,
      mint: async () => ({ access: `Basic key-${(minted += 1)}`, expiresAt: new Date(Date.now() + 3600000).toISOString() }),
      check: async () => ({ label: "cora at dav.example", matched: [], unmatched: [], more: false })
    }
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
  const row = () => knex("plugin_accounts").where({ id: dav.id }).first("status", "tokens");
  return { connections, as, row, davId: String(dav.id), made: () => minted };
}

test("a typed password the server now turns down signs its account out, so Connect apps asks for it again", async (context) => {
  const { connections, as, row, davId } = await setup(context);
  await connections.saveCredentials(davId, { server: "https://dav.example", password: "x" }, as);
  const { accessToken } = await connections.accessToken(davId, as);

  assert.equal(await connections.credentialsRefused(davId, as, "Basic an-older-key"), false, "a key already replaced signs nothing out");
  assert.equal((await row()).status, "connected");

  assert.equal(await connections.credentialsRefused(davId, as, accessToken), true);
  const after = await row();
  assert.deepEqual([after.status, after.tokens], ["needs-auth", null]);
  await assert.rejects(connections.accessToken(davId, as), { code: "integrations_credentials_missing" });
  assert.equal(await connections.credentialsRefused(davId, as, accessToken), false, "once");
});

// The Email, CalDAV, CardDAV and calendar-feed kinds make their key with an ISO date as when it runs out
// (davCredentials.js, emailCredentials.js, icsCredentials.js): while it hasn't, each use takes it as it is, with no
// lock on the account and nothing written.
test("a typed password's key is used again while it's good: a use makes no new one and writes nothing", async (context) => {
  const { connections, as, row, davId, made } = await setup(context);
  await connections.saveCredentials(davId, { server: "https://dav.example", password: "x" }, as);
  const saved = (await row()).tokens;
  const uses = [];
  for (let use = 0; use < 3; use += 1) uses.push(await connections.accessToken(davId, as));
  assert.deepEqual(uses.map(({ accessToken, renewed }) => [accessToken, renewed]), Array(3).fill(["Basic key-1", false]));
  assert.equal(made(), 1, "the key made when the password was saved");
  assert.deepEqual((await row()).tokens, saved, "nothing written");
});
