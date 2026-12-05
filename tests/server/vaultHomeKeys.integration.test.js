import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { memberOptions } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Each home's own Vault key (D-264): made once, the first time the home seals a value, and stored only locked by the key
// keeper in use; values are sealed under it (`v: 2`). Values sealed before home keys still open, and the upkeep seals
// them again; it also moves keys a keeper no longer in use locked to the one in use. A keeper is asked once per home,
// however many items a page opens.

const MANAGES = ["workspace.settings.update"];

/** A keeper of its own, as a copy's would be: AES-GCM under its own key, the home bound in; it counts its calls. */
function standInKeeper(name, { fail = false } = {}) {
  const own = randomBytes(32);
  const calls = { lock: 0, unlock: 0 };
  return {
    name,
    calls,
    async lock(homeId, key) {
      calls.lock += 1;
      if (fail) throw new Error("connection refused");
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", own, iv);
      cipher.setAAD(Buffer.from(homeId));
      const data = Buffer.concat([cipher.update(key), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
    },
    async unlock(homeId, locked) {
      calls.unlock += 1;
      if (fail) throw new Error("connection refused");
      const bytes = Buffer.from(locked, "base64");
      const decipher = createDecipheriv("aes-256-gcm", own, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(homeId));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    }
  };
}

/** A home of its own with its owner, the account's handles, and a way to build its Vault keys and service. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `vhk-${stamp}`, email: `vhk-${stamp}@example.com`, username: `vhk${stamp}`, display_name: "Hana" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `vhk-${stamp}`, name: `Keys ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" });
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const homeId = String(home.id);
  const build = (keeper = null) => {
    const vaultKeys = createVaultKeys({ resources, keeper, localKeeper: createLocalKeeper(env), env, systemContext });
    return { vaultKeys, account: createAccountService({ resources, env, copyRunners: null, vaultKeys }) };
  };
  return { knex, env, homeId, build, owner: memberOptions({ userId: String(owner.id), homeId, role: "owner", permissions: MANAGES }) };
}

const LOGIN = (n) => ({ kind: "login", data: { website: `site-${n}.example`, username: "hana", password: `Secret-${n}` } });

test("a home's first sealed value makes its one key, locked by the keeper in use, and is sealed under it", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const { account } = build();
  await account.addVaultItem({ kind: "contact", data: { fullName: "Front desk" } }, owner);
  assert.equal(await knex("vault_home_keys").where({ workspace_id: homeId }).count("* as n").first().then((row) => Number(row.n)), 0, "contact info needs no key");
  const { item } = await account.addVaultItem(LOGIN(1), owner);
  await account.addVaultItem(LOGIN(2), owner);
  const keys = await knex("vault_home_keys").where({ workspace_id: homeId }).select("keeper", "locked_key");
  assert.deepEqual(keys.map((row) => row.keeper), ["local"]);
  assert.equal((await knex("vault_items").where({ id: item.id }).first("data")).data.secret.v, 2);
  assert.deepEqual((await account.revealVaultItem(item.id, owner)).values, { password: "Secret-1", notes: "" });
});

test("two first saves at once leave the home one key, and both values open with it", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const first = build().account;
  const second = build().account;
  const [a, b] = await Promise.all([first.addVaultItem(LOGIN(1), owner), second.addVaultItem(LOGIN(2), owner)]);
  assert.equal(await knex("vault_home_keys").where({ workspace_id: homeId }).count("* as n").first().then((row) => Number(row.n)), 1);
  const reader = build().account;
  assert.deepEqual([(await reader.revealVaultItem(a.item.id, owner)).values.password, (await reader.revealVaultItem(b.item.id, owner)).values.password], ["Secret-1", "Secret-2"]);
});

test("a value sealed before home keys still opens and changes, and the upkeep seals it again under its home's key once", async (context) => {
  const { knex, env, homeId, build, owner } = await setup(context);
  const old = Buffer.from(env.MERCBOT_VAULT_KEY, "base64");
  const [row] = await knex("vault_items").insert({
    workspace_id: homeId, kind: "login", label: "old.example",
    data: { website: "old.example", username: "hana", secret: seal({ password: "Old-1", notes: "" }, old) }
  }).returning("id");
  const id = String(row.id);
  const { account, vaultKeys } = build();
  assert.deepEqual((await account.revealVaultItem(id, owner)).values, { password: "Old-1", notes: "" });
  assert.equal(await vaultKeys.reseal(), 1);
  assert.equal((await knex("vault_items").where({ id }).first("data")).data.secret.v, 2);
  assert.equal(await vaultKeys.reseal(), 0, "a second upkeep finds nothing to move");
  assert.deepEqual((await build().account.revealVaultItem(id, owner)).values, { password: "Old-1", notes: "" });
});

test("the upkeep moves a home's key from Mercbot's keeper to a copy's, once, and values keep opening", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const { item } = await build().account.addVaultItem(LOGIN(1), owner);
  const keeper = standInKeeper("copy");
  const { account, vaultKeys } = build(keeper);
  assert.equal(await vaultKeys.rewrap(), 1);
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: homeId }).pluck("keeper"), ["copy"]);
  assert.equal(await vaultKeys.rewrap(), 0, "a second upkeep finds nothing to move");
  assert.equal((await build(keeper).account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
  assert.equal((await account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
});

test("a keeper that can't be reached answers the Vault's 503 and logs its failure without any key", async (context) => {
  const { build, owner } = await setup(context);
  const logged = [];
  const warn = console.warn;
  console.warn = (...args) => logged.push(args.join(" "));
  context.after(() => {
    console.warn = warn;
  });
  const { account } = build(standInKeeper("copy", { fail: true }));
  await assert.rejects(account.addVaultItem(LOGIN(1), owner), {
    statusCode: 503,
    code: "account_vault_keeper_missing",
    message: "The vault's key keeper isn't reachable right now. Try again in a moment."
  });
  assert.deepEqual(logged, ["The vault's key keeper failed to lock a home's key: connection refused"]);
});

test("opening a home's values asks its keeper once, for 5 items as for 500", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const keeper = standInKeeper("copy");
  const { vaultKeys } = build(keeper);
  const unlocks = async (count) => {
    const rows = [];
    for (let n = 0; n < count; n += 1) {
      rows.push({ workspace_id: homeId, kind: "secret", label: `Key ${count}-${n}`, data: { name: `Key ${count}-${n}`, secret: await vaultKeys.seal({ value: `v-${n}`, notes: "" }, owner) } });
    }
    await knex("vault_items").insert(rows);
    const fresh = build(keeper).account;
    const before = keeper.calls.unlock;
    const values = await fresh.openSecrets(owner);
    return [values.length, keeper.calls.unlock - before];
  };
  assert.deepEqual(await unlocks(5), [5, 1]);
  assert.deepEqual(await unlocks(500), [505, 1]);
});
