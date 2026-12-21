import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// What the Vault's and Connect apps' tables may hold (D-17, D-31, D-264), kept by the database as well as by the code that
// writes them: a row the code would never write is refused there too.

/** A home of its own with its owner, both gone when the test ends. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `ack-${stamp}`, email: `ack-${stamp}@example.com`, username: `ack${stamp}`, display_name: "Olive" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `ack-${stamp}`, name: `Kinds ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" });
  return { knex, cleanup, ownerId: String(owner.id), homeId: String(home.id) };
}

/** Whether a row is refused by the database, naming the check that refused it. */
async function refusedBy(knex, table, row) {
  const error = await knex(table).insert(row).then(() => null, (refusal) => refusal);
  return error?.constraint ?? null;
}

test("the Vault keeps only logins, cards, secrets and contact info: another kind is refused, by the Vault and by the database", async (context) => {
  const { knex, cleanup, ownerId, homeId } = await setup(context);
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const vaultKeys = createVaultKeys({ resources, keeper: null, localKeeper: createLocalKeeper(env), env, systemContext });
  const account = createAccountService({ resources, env, copyRunners: null, vaultKeys });
  // Its owner, who changes the Vault (D-263).
  const inHome = memberOptions({ userId: ownerId, homeId, role: "owner", permissions: ["workspace.settings.update"] });
  await assert.rejects(account.addVaultItem({ kind: "note", data: { text: "x" } }, inHome), {
    statusCode: 400,
    code: "account_vault_kind_unknown",
    message: "Choose a login, a card, a secret or contact info."
  });
  assert.equal(await refusedBy(knex, "vault_items", { workspace_id: homeId, kind: "note", label: "x" }), "ck_vault_items_kind");
  assert.equal(await refusedBy(knex, "vault_items", { workspace_id: homeId, kind: "contact", label: "Kim" }), null, "contact info is kept");
});

test("a home keeps one Vault key, with the keeper that locked it and the locked key: another row is refused by the database", async (context) => {
  // No person sends these: the Vault writes a home's key itself (vaultKeys.js), so a refusal here is a bug's.
  const { knex, homeId } = await setup(context);
  const key = { workspace_id: homeId, keeper: "local", locked_key: "local:v1:x" };
  assert.equal(await refusedBy(knex, "vault_home_keys", key), null);
  assert.equal(await refusedBy(knex, "vault_home_keys", { ...key, locked_key: "local:v1:y" }), "vault_home_keys_workspace_unique");
  const missing = async (column) => (await knex("vault_home_keys").insert({ ...key, [column]: null }).then(() => null, (refusal) => refusal))?.column;
  assert.deepEqual([await missing("keeper"), await missing("locked_key")], ["keeper", "locked_key"]);
});

test("a home's Vault key goes with its home", async (context) => {
  const { knex, homeId } = await setup(context);
  await knex("vault_home_keys").insert({ workspace_id: homeId, keeper: "local", locked_key: "local:v1:x" });
  await knex("workspaces").where({ id: homeId }).del();
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: homeId }).pluck("id"), []);
});

test("a connected account's status and sign-in state are ones Connect accounts knows: any other is refused by the database", async (context) => {
  // No person sends these: Connect apps writes them itself (accounts.js, connections.js), so a refusal here is a bug's.
  const { knex, ownerId, homeId } = await setup(context);
  const account = { workspace_id: homeId, user_id: ownerId, plugin_id: "gmail", name: "" };
  assert.equal(await refusedBy(knex, "plugin_accounts", { ...account, status: "broken" }), "ck_plugin_accounts_status");
  assert.equal(await refusedBy(knex, "plugin_accounts", { ...account, sign_in_state: "pending" }), "ck_plugin_accounts_sign_in_state");
  assert.equal(await refusedBy(knex, "plugin_accounts", { ...account, status: "connected", sign_in_state: "failed" }), null);
  assert.equal(await refusedBy(knex, "plugin_accounts", { ...account, status: "needs-auth", sign_in_state: "started" }), null);
});

test("a try of a typed password is a Test or a save: any other is refused by the database", async (context) => {
  // No person sends these: credentials.js takeTry writes them itself, so a refusal here is a bug's.
  const { knex, ownerId, homeId } = await setup(context);
  const [account] = await knex("plugin_accounts").insert({ workspace_id: homeId, user_id: ownerId, plugin_id: "email", name: "" }).returning("id");
  const tried = { workspace_id: homeId, account_id: account.id, user_id: ownerId };
  assert.equal(await refusedBy(knex, "credential_tests", { ...tried, what: "guess" }), "ck_credential_tests_what");
  assert.equal(await refusedBy(knex, "credential_tests", { ...tried, what: "save" }), null);
  assert.equal(await refusedBy(knex, "credential_tests", tried), null, "a Test, as rows made before people were counted are");
});

test("an account's watches and tries go with the account, and a person's tries with the person", async (context) => {
  const { knex, cleanup, ownerId, homeId } = await setup(context);
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [other] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `ack-o-${stamp}`, email: `ack-o-${stamp}@example.com`, username: `acko${stamp}`, display_name: "Otto" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: other.id }).del());
  const [account] = await knex("plugin_accounts").insert({ workspace_id: homeId, user_id: ownerId, plugin_id: "vibe64", name: "" }).returning("id");
  const [kept] = await knex("plugin_accounts").insert({ workspace_id: homeId, user_id: ownerId, plugin_id: "email", name: "" }).returning("id");
  await knex("connector_watches").insert({ workspace_id: homeId, account_id: account.id, input: { condition: "question" } });
  await knex("credential_tests").insert([
    { workspace_id: homeId, account_id: account.id, user_id: ownerId },
    { workspace_id: homeId, account_id: kept.id, user_id: other.id, what: "save" },
    { workspace_id: homeId, account_id: kept.id, user_id: ownerId }
  ]);
  await knex("plugin_accounts").where({ id: account.id }).del();
  assert.deepEqual(await knex("connector_watches").where({ account_id: account.id }).pluck("id"), [], "the account's watches went with it");
  assert.deepEqual(await knex("credential_tests").where({ account_id: account.id }).pluck("id"), [], "and its tries");
  await knex("users").where({ id: other.id }).del();
  assert.deepEqual(await knex("credential_tests").where({ account_id: kept.id }).pluck("user_id").then((ids) => ids.map(String)), [ownerId], "a person's tries went with them");
});
