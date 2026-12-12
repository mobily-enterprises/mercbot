import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { memberOptions } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The Vault's upkeep seals again under its home's key each value sealed before home keys (D-264), a batch of 100 at a
// time: each batch is one write however many values it holds, and a value changed meanwhile is left as it is now.

const ITEM_WRITES = /\bupdate\s+"vault_items"/iu;

/** A home of its own with its owner, MERCBOT_VAULT_KEY, and the Vault's keys as the account feature builds them. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `vrc-${stamp}`, email: `vrc-${stamp}@example.com`, username: `vrc${stamp}`, display_name: "Rita" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `vrc-${stamp}`, name: `Reseal ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" });
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const homeId = String(home.id);
  const local = createLocalKeeper(env);
  const build = (keeper = null) => {
    const vaultKeys = createVaultKeys({ resources, keeper, localKeeper: local, env, systemContext });
    return { vaultKeys, account: createAccountService({ resources, env, copyRunners: null, vaultKeys }) };
  };
  /** `count` logins sealed before home keys, as the database keeps them; answers their ids. */
  const oldLogins = async (count) => {
    const key = Buffer.from(env.MERCBOT_VAULT_KEY, "base64");
    const rows = Array.from({ length: count }, (_, n) => ({
      workspace_id: homeId, kind: "login", label: `old-${n}.example`,
      data: { website: `old-${n}.example`, username: "rita", secret: seal({ password: `Old-${n}`, notes: "" }, key) }
    }));
    return (await knex("vault_items").insert(rows).returning("id")).map((row) => String(row.id));
  };
  const owns = memberOptions({ userId: String(owner.id), homeId, role: "owner", permissions: ["workspace.settings.update"] });
  return { knex, homeId, local, build, oldLogins, owner: owns };
}

test("sealing again the values sealed before home keys writes each batch of 100 in one statement: 1 at 10 values, 3 at 300", async (context) => {
  const { knex, build, oldLogins } = await setup(context);
  const resealed = async (count) => {
    await oldLogins(count);
    const { vaultKeys } = build();
    return queriesAndAnswer(knex, () => vaultKeys.reseal(), { matching: ITEM_WRITES });
  };
  assert.deepEqual(await resealed(10), { answer: 10, queries: 1 });
  assert.deepEqual(await resealed(300), { answer: 300, queries: 3 });
  assert.equal(Number((await knex("vault_items").whereRaw("data -> 'secret' ->> 'v' = '1'").count({ n: "*" }))[0].n), 0, "none is left sealed before home keys");
});

test("values sealed again in one batch each still open to what they held", async (context) => {
  const { build, oldLogins, owner } = await setup(context);
  const ids = await oldLogins(3);
  const { vaultKeys, account } = build();
  assert.equal(await vaultKeys.reseal(), 3);
  const values = [];
  for (const id of ids) values.push((await account.revealVaultItem(id, owner)).values);
  assert.deepEqual(values, [0, 1, 2].map((n) => ({ password: `Old-${n}`, notes: "" })));
});

test("a value a person saves while the upkeep seals it again is left as the person saved it", async (context) => {
  const { knex, local, build, oldLogins } = await setup(context);
  const [id] = await oldLogins(1);
  const saved = { website: "new.example", username: "rita", secret: { v: 2, iv: "aXY=", tag: "dGFn", data: "ZGF0YQ==" } };
  // The home's key is made as the upkeep reaches the value, after it read it: the person's save lands then.
  const keeper = {
    ...local,
    async lock(homeId, key) {
      await knex("vault_items").where({ id }).update({ data: saved, label: "new.example" });
      return local.lock(homeId, key);
    }
  };
  const { vaultKeys } = build(keeper);
  assert.equal(await vaultKeys.reseal(), 0);
  assert.deepEqual((await knex("vault_items").where({ id }).first("data")).data, saved);
});
