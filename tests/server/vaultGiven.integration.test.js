import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A bot can only repeat a Vault value its chat was given (D-263, amended 2026-12-16): the home's Vault records, per
// chat, which items' values reached it (vault_given_items: the item's id, never its value), and a turn's replies are
// blanked of those alone, so blanking opens what the chat was given, however big the Vault is. A value the chat saw
// stays blanked there after its item is changed or deleted. Against the disposable test database.

/** A home with Pat its owner and two chats, A and B; every Vault value opened is counted in `opens`. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [user] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `vg-${stamp}`, email: `vg-${stamp}@example.com`, username: `vg${stamp}`, display_name: "Pat" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: user.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `vg-${stamp}`, name: `Home ${stamp}`, owner_user_id: user.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: user.id, role_sid: "owner", status: "active" });
  const homeId = String(home.id);
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const vaultKeys = createVaultKeys({ resources, keeper: null, localKeeper: createLocalKeeper(env), env, systemContext });
  const opens = { count: 0 };
  const counted = Object.freeze({ ...vaultKeys, open: (...args) => (opens.count += 1, vaultKeys.open(...args)) });
  const account = createAccountService({ resources, env, copyRunners: null, vaultKeys: counted });
  const owner = memberOptions({ userId: String(user.id), homeId, role: "owner", permissions: ["*"] });
  const { id: chatA } = await seedChat(knex, { homeId, title: "A", people: [String(user.id)] });
  const { id: chatB } = await seedChat(knex, { homeId, title: "B", people: [String(user.id)] });
  /** Item ids of `count` logins and secrets added to the home, straight in the table, sealed as the Vault seals them. */
  const fill = async (count) => {
    const rows = [];
    for (let n = 0; n < count; n += 1) {
      const secret = await vaultKeys.seal(n % 2 ? { value: `Other-value-${n}`, notes: "" } : { password: `Other-pass-${n}`, notes: "" }, owner);
      rows.push(n % 2
        ? { workspace_id: homeId, kind: "secret", label: `Key ${n}`, data: { name: `Key ${n}`, secret } }
        : { workspace_id: homeId, kind: "login", label: `site${n}.example`, data: { website: `site${n}.example`, username: "pat", secret } });
    }
    await knex.batchInsert("vault_items", rows, 500);
  };
  const login = async (website, password) => (await account.addVaultItem({ kind: "login", data: { website, username: "pat", password } }, owner)).item.id;
  /** What a chat's replies are blanked of, sorted, and how many values were opened to know it. */
  const blanked = async (chatId) => {
    const before = opens.count;
    const values = await account.openSecrets(chatId, owner);
    return { values: [...values].sort(), opened: opens.count - before };
  };
  return { knex, account, owner, chatA, chatB, fill, login, blanked };
}

test("a login given to a chat is what its replies are blanked of, and nothing it wasn't given is opened", async (context) => {
  const { account, owner, chatA, login, blanked } = await setup(context);
  const bank = await login("bank.example", "Bank-pass-1");
  await login("shop.example", "Shop-pass-2");
  await account.addVaultItem({ kind: "secret", data: { name: "Wi-Fi", value: "Purple-Llama-9" } }, owner);
  assert.deepEqual(await account.giveLogin(chatA, bank, owner), {
    id: bank, label: "bank.example", website: "bank.example", username: "pat", password: "Bank-pass-1"
  });
  assert.deepEqual(await blanked(chatA), { values: ["Bank-pass-1"], opened: 1 });
});

test("blanking a chat's replies opens only what it was given, at 3 items in the Vault as at 300", async (context) => {
  const { account, owner, chatA, fill, login, blanked } = await setup(context);
  await account.giveLogin(chatA, await login("bank.example", "Bank-pass-1"), owner);
  await fill(2);
  const few = await blanked(chatA);
  await fill(297);
  const many = await blanked(chatA);
  assert.deepEqual([few, many], [{ values: ["Bank-pass-1"], opened: 1 }, { values: ["Bank-pass-1"], opened: 1 }]);
});

test("an item given in one chat is never opened for another chat that wasn't given it", async (context) => {
  const { account, owner, chatA, chatB, fill, login, blanked } = await setup(context);
  await fill(10);
  await account.giveLogin(chatA, await login("bank.example", "Bank-pass-1"), owner);
  assert.deepEqual(await blanked(chatB), { values: [], opened: 0 });
});

test("a login changed after it was given keeps its old password blanked there, and the new one once given again", async (context) => {
  const { account, owner, chatA, chatB, login, blanked } = await setup(context);
  const bank = await login("bank.example", "Bank-pass-1");
  await account.giveLogin(chatA, bank, owner);
  await account.updateVaultItem(bank, { data: { password: "Bank-pass-2" } }, owner);
  assert.deepEqual(await blanked(chatA), { values: ["Bank-pass-1"], opened: 1 });
  await account.giveLogin(chatA, bank, owner);
  assert.deepEqual(await blanked(chatA), { values: ["Bank-pass-1", "Bank-pass-2"], opened: 2 });
  assert.deepEqual(await blanked(chatB), { values: [], opened: 0 });
});

test("a change that keeps a given login's password keeps it blanked once", async (context) => {
  const { account, owner, chatA, login, blanked } = await setup(context);
  const bank = await login("bank.example", "Bank-pass-1");
  await account.giveLogin(chatA, bank, owner);
  await account.updateVaultItem(bank, { data: { username: "lee" } }, owner);
  assert.deepEqual(await blanked(chatA), { values: ["Bank-pass-1"], opened: 1 });
});

test("a login deleted after it was given keeps its password blanked in that chat", async (context) => {
  const { account, owner, chatA, login, blanked } = await setup(context);
  const bank = await login("bank.example", "Bank-pass-1");
  await account.giveLogin(chatA, bank, owner);
  await account.deleteVaultItem(bank, owner);
  assert.deepEqual(await blanked(chatA), { values: ["Bank-pass-1"], opened: 1 });
  assert.equal(await account.giveLogin(chatA, bank, owner), null);
});

test("a login saved from a chat's secure form is given to that chat alone", async (context) => {
  const { account, owner, chatA, chatB, blanked } = await setup(context);
  await account.saveLogin({ website: "shop.example", username: "pat", password: "Shop-pass-2", chatId: chatA }, owner);
  assert.deepEqual([await blanked(chatA), await blanked(chatB)], [{ values: ["Shop-pass-2"], opened: 1 }, { values: [], opened: 0 }]);
});

test("a chat deleted forgets what it was given", async (context) => {
  const { knex, account, owner, chatA, login } = await setup(context);
  const bank = await login("bank.example", "Bank-pass-1");
  await account.giveLogin(chatA, bank, owner);
  await account.updateVaultItem(bank, { data: { password: "Bank-pass-2" } }, owner);
  await knex("conversations").where({ id: chatA }).del();
  assert.deepEqual(await knex("vault_given_items").where({ item_id: bank }).select("id"), []);
});
