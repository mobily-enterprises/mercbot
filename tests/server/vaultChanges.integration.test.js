import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService, mustManageVault } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The Vault is the home's (D-263): its owners and admins add, change and delete items, and everyone in it sees them,
// Show included, which reveals one item's hidden values: a login's password and notes, a secret's value and notes, a
// card's number, security code and billing address. A secret is a name with a sealed value and notes.

const MANAGES = ["workspace.settings.update"];

/** A home of its own with Pat its owner, Lee an admin and Kim a member, and a second home; all gone when the test ends. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const person = async (name) => {
    const [row] = await knex("users")
      .insert({ auth_provider: "test", auth_provider_user_sid: `vc-${name}-${stamp}`, email: `vc-${name}-${stamp}@example.com`, username: `vc${name}${stamp}`, display_name: name })
      .returning("id");
    cleanup.after(() => knex("users").where({ id: row.id }).del());
    return String(row.id);
  };
  const [pat, lee, kim] = [await person("pat"), await person("lee"), await person("kim")];
  const home = async (name, people) => {
    const [made] = await knex("workspaces").insert({ slug: `vc-${name}-${stamp}`, name: `${name} ${stamp}`, owner_user_id: pat, is_personal: false }).returning("id");
    cleanup.after(() => knex("workspaces").where({ id: made.id }).del());
    await knex("workspace_memberships").insert(people.map(([userId, role]) => ({ workspace_id: made.id, user_id: userId, role_sid: role, status: "active" })));
    return String(made.id);
  };
  const homeId = await home("home", [[pat, "owner"], [lee, "admin"], [kim, "member"]]);
  const otherHomeId = await home("other", [[pat, "owner"]]);
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const vaultKeys = createVaultKeys({ resources, keeper: null, localKeeper: createLocalKeeper(env), env, systemContext });
  const account = createAccountService({ resources, env, copyRunners: null, vaultKeys });
  return {
    knex,
    homeId,
    account,
    owner: memberOptions({ userId: pat, homeId, role: "owner", permissions: ["*"] }),
    admin: memberOptions({ userId: lee, homeId, role: "admin", permissions: MANAGES }),
    member: memberOptions({ userId: kim, homeId }),
    elsewhere: memberOptions({ userId: pat, homeId: otherHomeId, role: "owner", permissions: ["*"] })
  };
}

const forbidden = { statusCode: 403, code: "account_vault_manage_forbidden", message: "Only the home's owners and admins can change the Vault." };
const missing = { statusCode: 404, code: "account_vault_item_missing", message: "That item isn't in the Vault any more." };
const LOGIN = { kind: "login", data: { website: "bank.example", username: "pat", password: "Bank-secret-1", notes: "Branch 12" } };

test("a member is refused adding, importing, changing and deleting, before what the item would need is checked", async (context) => {
  const { knex, homeId, account, admin, member } = await setup(context);
  const { item } = await account.addVaultItem(LOGIN, admin);
  await assert.rejects(account.addVaultItem({ kind: "note", data: {} }, member), forbidden);
  await assert.rejects(account.importVaultItems({ kind: "contact", items: [{ data: { fullName: "X" } }] }, member), forbidden);
  await assert.rejects(account.updateVaultItem(item.id, { data: { username: "kim" } }, member), forbidden);
  await assert.rejects(account.deleteVaultItem(item.id, member), forbidden);
  await assert.rejects(account.saveLogin({ website: "x.example", username: "kim", password: "x" }, member), forbidden);
  assert.deepEqual(await knex("vault_items").where({ workspace_id: homeId }).pluck("label"), ["bank.example"]);
});

test("an import of a kind the Vault doesn't keep is refused as such, naming no row, and makes the home no key", async (context) => {
  const { knex, homeId, account, admin } = await setup(context);
  await assert.rejects(account.importVaultItems({ kind: "note", items: [{ row: 2, data: { website: "x.example", password: "x" } }] }, admin), {
    statusCode: 400,
    code: "account_vault_kind_unknown",
    message: "Choose a login, a card, a secret or contact info."
  });
  assert.equal(await knex("vault_home_keys").where({ workspace_id: homeId }).count("* as n").first().then((row) => Number(row.n)), 0);
  assert.equal(await knex("vault_items").where({ workspace_id: homeId }).count("* as n").first().then((row) => Number(row.n)), 0);
});

test("a photo is read for the Vault only for the home's owners and admins", () => {
  assert.throws(() => mustManageVault({ permissions: [] }), forbidden);
  assert.doesNotThrow(() => mustManageVault({ permissions: MANAGES }));
});

test("an admin adds and an owner deletes any item, and every member reads the Vault", async (context) => {
  const { account, owner, admin, member } = await setup(context);
  const { item } = await account.addVaultItem(LOGIN, admin);
  assert.deepEqual((await account.vault({}, member)).items.map((entry) => entry.id), [item.id]);
  assert.deepEqual(await account.deleteVaultItem(item.id, owner), { deleted: item.id });
  assert.deepEqual((await account.vault({}, member)).items, []);
});

test("changing a login keeps the password left empty, and replaces the one typed", async (context) => {
  const { account, admin, member } = await setup(context);
  const { item } = await account.addVaultItem(LOGIN, admin);
  const changed = await account.updateVaultItem(item.id, { data: { website: "bank.example", username: "patricia", password: "", notes: "" } }, admin);
  assert.deepEqual(changed.item.data, { website: "bank.example", username: "patricia" });
  assert.deepEqual((await account.revealVaultItem(item.id, member)).values, { password: "Bank-secret-1", notes: "Branch 12" });
  await account.updateVaultItem(item.id, { data: { password: "Bank-secret-2" } }, admin);
  assert.deepEqual((await account.revealVaultItem(item.id, member)).values, { password: "Bank-secret-2", notes: "Branch 12" });
});

test("changing a card's expiry keeps its number, and an item's kind never changes", async (context) => {
  const { account, admin, member } = await setup(context);
  const { item } = await account.addVaultItem({ kind: "card", data: { number: "4242 4242 4242 4242", expiry: "07/28", code: "123", name: "Pat" } }, admin);
  const changed = await account.updateVaultItem(item.id, { kind: "contact", data: { number: "", expiry: "09/30", code: "" } }, admin);
  assert.equal(changed.item.kind, "card");
  assert.equal(changed.item.data.expiry, "09/30");
  assert.deepEqual((await account.revealVaultItem(item.id, member)).values, { number: "4242424242424242", code: "123", billing: "" });
});

test("an item of another home, or none, is not there to change or show", async (context) => {
  const { account, admin, elsewhere } = await setup(context);
  const { item } = await account.addVaultItem(LOGIN, admin);
  await assert.rejects(account.updateVaultItem(item.id, { data: { username: "x" } }, elsewhere), missing);
  await assert.rejects(account.revealVaultItem(item.id, elsewhere), missing);
  await assert.rejects(account.revealVaultItem("nope", admin), missing);
  assert.equal(await account.vaultItem(item.id, elsewhere), null);
  assert.equal((await account.vaultItem(item.id, admin)).label, "bank.example");
});

test("a member shows a secret's and a card's hidden values, and contact info has none", async (context) => {
  const { account, admin, member } = await setup(context);
  const secret = (await account.addVaultItem({ kind: "secret", data: { name: "Office Wi-Fi", value: "Purple-Llama-9", notes: "Guest network" } }, admin)).item;
  const card = (await account.addVaultItem({ kind: "card", data: { number: "5555555555554444", expiry: "01/29", code: "987", billing: "1 High St" } }, admin)).item;
  const contact = (await account.addVaultItem({ kind: "contact", data: { fullName: "Front desk" } }, admin)).item;
  assert.deepEqual(await account.revealVaultItem(secret.id, member), { id: secret.id, kind: "secret", values: { value: "Purple-Llama-9", notes: "Guest network" } });
  assert.deepEqual((await account.revealVaultItem(card.id, member)).values, { number: "5555555555554444", code: "987", billing: "1 High St" });
  await assert.rejects(account.revealVaultItem(contact.id, member), { statusCode: 400, code: "account_vault_nothing_hidden", message: "Nothing in this item is hidden." });
});

test("a secret is sealed, counted in its tab and found by its name, never by its value", async (context) => {
  const { knex, account, admin, member } = await setup(context);
  const { item } = await account.addVaultItem({ kind: "secret", data: { name: "Office Wi-Fi", value: "Purple-Llama-9" } }, admin);
  assert.deepEqual([item.kind, item.label, item.data], ["secret", "Office Wi-Fi", { name: "Office Wi-Fi" }]);
  assert.equal(JSON.stringify(await knex("vault_items").where({ id: item.id }).first("data")).includes("Purple-Llama-9"), false);
  const first = await account.vault({ kind: "secret" }, member);
  assert.deepEqual([first.items.map((entry) => entry.id), first.counts.secret, first.counts.all], [[item.id], 1, 1]);
  assert.deepEqual((await account.vault({ q: "wi-fi" }, member)).items.map((entry) => entry.id), [item.id]);
  assert.deepEqual((await account.vault({ q: "Llama" }, member)).items, []);
  await assert.rejects(account.addVaultItem({ kind: "secret", data: { name: "Empty" } }, admin), {
    statusCode: 400,
    code: "account_vault_secret_incomplete",
    message: "A secret needs a name and a value."
  });
});

test("the values kept out of bots' replies are the logins' passwords and the secrets' values, never cards'", async (context) => {
  const { knex, homeId, account, admin, member } = await setup(context);
  const items = [
    await account.addVaultItem(LOGIN, admin),
    await account.addVaultItem({ kind: "secret", data: { name: "Key", value: "Api-key-123" } }, admin),
    await account.addVaultItem({ kind: "card", data: { number: "4242424242424242", expiry: "07/28" } }, admin)
  ];
  // A chat given all three (D-263): its replies are blanked of the values a bot could repeat.
  const { id: chat } = await seedChat(knex, { homeId, title: "Given" });
  await knex("vault_given_items").insert(items.map(({ item }) => ({ workspace_id: homeId, conversation_id: chat, item_id: item.id })));
  assert.deepEqual((await account.openSecrets(chat, member)).sort(), ["Api-key-123", "Bank-secret-1"]);
});
