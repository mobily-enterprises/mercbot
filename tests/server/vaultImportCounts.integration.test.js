import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { memberOptions } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { statementsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Import from a CSV file (Settings → Vault): up to 100 items at a time, all saved in one insert, so a file of 100 rows
// costs the database what a file of 3 does.

const ITEM_INSERTS = /^insert into "vault_items"/iu;

test("a Vault import of 100 rows takes the same statements as one of 3: one insert, after the home key's read", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `vic-${stamp}`, email: `vic-${stamp}@example.com`, username: `vic${stamp}`, display_name: "Ines" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `vic-${stamp}`, name: `Import ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" });
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const homeId = String(home.id);
  const options = memberOptions({ userId: String(owner.id), homeId, role: "owner", permissions: ["workspace.settings.update"] });
  // A server that hasn't opened the home's key yet: each import reads it once.
  const fresh = () => createAccountService({
    resources, env, copyRunners: null, vaultKeys: createVaultKeys({ resources, keeper: null, localKeeper: createLocalKeeper(env), env, systemContext })
  });
  const items = (count, from) => Array.from({ length: count }, (_, n) => ({
    row: n + 1, data: { website: `site-${from + n}.example`, username: "ines", password: `Pass-${from + n}` }
  }));
  // The home's key is made by its first import.
  await fresh().importVaultItems({ kind: "login", items: items(1, 0) }, options);

  const imported = async (count, from) => {
    const account = fresh();
    let answer;
    const statements = await statementsDuring(knex, async () => {
      answer = await account.importVaultItems({ kind: "login", items: items(count, from) }, options);
    }, /[\s\S]/u);
    return { saved: answer.items.length, queries: statements.length, inserts: statements.filter(({ sql }) => ITEM_INSERTS.test(sql)).length };
  };
  const few = await imported(3, 100);
  const many = await imported(100, 200);
  context.diagnostic(`statements at 3 rows ${JSON.stringify(few)}, at 100 ${JSON.stringify(many)}`);
  assert.deepEqual([few.saved, few.inserts], [3, 1]);
  assert.deepEqual([many.saved, many.inserts], [100, 1]);
  assert.equal(many.queries, few.queries, "the same statements at 100 rows as at 3");
  assert.equal(Number((await knex("vault_items").where({ workspace_id: homeId }).count({ n: "*" }))[0].n), 1 + 3 + 100);
});
