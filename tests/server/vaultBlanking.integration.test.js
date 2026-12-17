import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { memberOptions } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A bot's posts are blanked of every value of its home's Vault (D-263, second amendment of 2026-12-16) without opening
// any: each login's password and secret's value is kept as a keyed fingerprint (vault_fingerprints), and a text is
// matched against the home's fingerprints window by window. The cost follows the text, never the Vault's size; a value
// changed or deleted stays blanked. Against the disposable test database.

/**
 * A home with Pat its owner, its Vault over Mercbot's own key keeper. Counted: every value opened (`opens`), every HMAC
 * computed (`hmacs`) and every query on the connection (`queries`).
 */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [user] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `vb-${stamp}`, email: `vb-${stamp}@example.com`, username: `vb${stamp}`, display_name: "Pat" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: user.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `vb-${stamp}`, name: `Home ${stamp}`, owner_user_id: user.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: user.id, role_sid: "owner", status: "active" });
  const homeId = String(home.id);
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const vaultKeys = createVaultKeys({ resources, keeper: null, localKeeper: createLocalKeeper(env), env, systemContext });
  const counts = { opens: 0, hmacs: 0, queries: 0 };
  knex.on("query", () => { counts.queries += 1; });
  const counted = Object.freeze({
    ...vaultKeys,
    open: (...args) => (counts.opens += 1, vaultKeys.open(...args)),
    fingerprinter: async (options) => {
      const keyed = await vaultKeys.fingerprinter(options);
      return { base: keyed.base, fingerprint: (value) => (counts.hmacs += 1, keyed.fingerprint(value)) };
    }
  });
  const account = createAccountService({ resources, env, copyRunners: null, vaultKeys: counted });
  const owner = memberOptions({ userId: String(user.id), homeId, role: "owner", permissions: ["*"] });
  /** `count` more logins in the home, imported as a file's are, each a password of the same length. */
  let filled = 0;
  const fill = async (count) => {
    for (let left = count; left > 0; left -= 99) {
      const items = Array.from({ length: Math.min(left, 99) }, () => {
        filled += 1;
        return { data: { website: `site${filled}.example`, username: "pat", password: `Other-pass-${String(filled).padStart(3, "0")}` } };
      });
      await account.importVaultItems({ kind: "login", items }, owner);
    }
  };
  const login = async (website, password) => (await account.addVaultItem({ kind: "login", data: { website, username: "pat", password } }, owner)).item.id;
  /** `text` blanked as a bot's post in the home is, and what blanking it took. */
  const blanked = async (text) => {
    const before = { ...counts };
    const blank = await account.vaultBlanker(owner);
    const result = blank(text);
    return { text: result, opened: counts.opens - before.opens, hmacs: counts.hmacs - before.hmacs, queries: counts.queries - before.queries };
  };
  return { knex, homeId, account, owner, vaultKeys, fill, login, blanked };
}

test("blanking a post costs the same queries and HMACs at 3 Vault items as at 300", async (context) => {
  const { fill, login, blanked } = await setup(context);
  await login("bank.example", "Bank-pass-1");
  await fill(2);
  const few = await blanked("Signed in with Bank-pass-1.");
  await fill(297);
  const many = await blanked("Signed in with Bank-pass-1.");
  const expected = { text: "Signed in with •••.", opened: 0, hmacs: 1, queries: 2 };
  assert.deepEqual([few, many], [expected, expected]);
});

test("nothing in the Vault is opened to blank a post", async (context) => {
  const { account, owner, login, blanked } = await setup(context);
  await login("bank.example", "Bank-pass-1");
  await account.addVaultItem({ kind: "secret", data: { name: "Wi-Fi", value: "Purple-Llama-9" } }, owner);
  const { text, opened } = await blanked("Bank-pass-1 and Purple-Llama-9 and Shop-pass-2");
  assert.deepEqual({ text, opened }, { text: "••• and ••• and Shop-pass-2", opened: 0 });
});

test("a Vault value is kept only as a keyed fingerprint, never the value or a plain hash of it", async (context) => {
  const { knex, homeId, account, owner } = await setup(context);
  await account.addVaultItem({ kind: "secret", data: { name: "Wi-Fi", value: "Purple-Llama-9" } }, owner);
  const rows = await knex("vault_fingerprints").where({ workspace_id: homeId }).select("length", "fingerprint");
  const plain = createHash("sha256").update("Purple-Llama-9").digest("base64");
  assert.deepEqual(rows.map((row) => [row.length, row.fingerprint.includes("Purple"), row.fingerprint === plain]), [[14, false, false]]);
});

test("a changed password's old value stays blanked, and the new one is blanked", async (context) => {
  const { account, owner, login, blanked } = await setup(context);
  const bank = await login("bank.example", "Bank-pass-1");
  await account.updateVaultItem(bank, { data: { password: "Bank-pass-22" } }, owner);
  const { text } = await blanked("Old Bank-pass-1, new Bank-pass-22.");
  assert.equal(text, "Old •••, new •••.");
});

test("a change that keeps a login's password keeps its one fingerprint", async (context) => {
  const { knex, homeId, account, owner, login } = await setup(context);
  const bank = await login("bank.example", "Bank-pass-1");
  await account.updateVaultItem(bank, { data: { username: "lee" } }, owner);
  const rows = await knex("vault_fingerprints").where({ workspace_id: homeId }).select("item_id", "retired_at");
  assert.deepEqual(rows.map((row) => [String(row.item_id), row.retired_at]), [[bank, null]]);
});

test("a deleted login's password stays blanked", async (context) => {
  const { account, owner, login, blanked } = await setup(context);
  const bank = await login("bank.example", "Bank-pass-1");
  await account.deleteVaultItem(bank, owner);
  const { text } = await blanked("It was Bank-pass-1.");
  assert.equal(text, "It was •••.");
});

test("a login saved from a secure form is blanked from then on", async (context) => {
  const { account, owner, blanked } = await setup(context);
  await account.saveLogin({ website: "shop.example", username: "pat", password: "Shop-pass-2" }, owner);
  const { text, opened } = await blanked("Signed in with Shop-pass-2.");
  assert.deepEqual({ text, opened }, { text: "Signed in with •••.", opened: 0 });
});

test("a value saved before fingerprints is opened once to fingerprint it, and never again", async (context) => {
  const { knex, homeId, vaultKeys, owner, blanked } = await setup(context);
  const secret = await vaultKeys.seal({ password: "Old-pass-77", notes: "" }, owner);
  await knex("vault_items").insert({ workspace_id: homeId, kind: "login", label: "old.example", data: { website: "old.example", username: "pat", secret } });
  const first = await blanked("Signed in with Old-pass-77.");
  const next = await blanked("Signed in with Old-pass-77.");
  assert.deepEqual([first, next].map(({ text, opened }) => ({ text, opened })), [
    { text: "Signed in with •••.", opened: 1 },
    { text: "Signed in with •••.", opened: 0 }
  ]);
});

test("a home with nothing in its Vault blanks nothing and asks for no key", async (context) => {
  const { blanked } = await setup(context);
  assert.deepEqual(await blanked("Nothing secret here."), { text: "Nothing secret here.", opened: 0, hmacs: 0, queries: 2 });
});
