import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { savedLogin, vaultPasswords } from "../../packages/bots/src/server/vaultLogins.js";

// sign_in_with_saved_login's login from the home's Vault (D8, D-17): the one saved for the site the bot names, matched
// as the site is registered (the Public Suffix List, as sign-in codes are, signInCodes.js), so a name that is only a
// suffix ("com", "github.io") or another site under a shared suffix never picks someone's password for a page elsewhere.
const KEY = randomBytes(32);
const ENV = Object.freeze({ MERCBOT_VAULT_KEY: KEY.toString("base64") });
const login = (id, website, password) => ({
  id,
  label: website,
  data: { website, username: `me@${website}`, secret: seal({ password, notes: "" }, KEY) }
});
const VAULT = [login("1", "bank.com", "bank-secret"), login("2", "alice.github.io", "alice-secret"), login("3", "192.168.1.1", "router-secret")];
const account = { savedLogins: async () => VAULT };
const found = async (site) => (await savedLogin(account, ENV, site, {}))?.password ?? null;

test("a saved login is found for its own site, a subdomain of it, or its address", async () => {
  assert.equal(await found("bank.com"), "bank-secret");
  assert.equal(await found("login.bank.com"), "bank-secret");
  assert.equal(await found("https://www.bank.com/sign-in"), "bank-secret");
  assert.equal(await found("alice.github.io"), "alice-secret");
  assert.equal(await found("http://192.168.1.1/admin"), "router-secret");
});

test("a site named only by its suffix finds no saved login", async () => {
  assert.equal(await found("com"), null);
  assert.equal(await found(".com"), null);
  assert.equal(await found("github.io"), null);
});

test("another site under a shared suffix finds no saved login", async () => {
  assert.equal(await found("mallory.github.io"), null);
  assert.equal(await found("evil-bank.com"), null);
  assert.equal(await found("192.168.1.2"), null);
});

test("the values kept out of a bot's reply are the saved logins' passwords and secrets' values (D-263)", async () => {
  const sealed = [
    { kind: "login", data: { secret: seal({ password: "bank-secret", notes: "" }, KEY) } },
    { kind: "secret", data: { secret: seal({ value: "Purple-Llama-9", notes: "Guest" }, KEY) } }
  ];
  assert.deepEqual(await vaultPasswords({ sealedSecrets: async () => sealed }, ENV, {}), ["bank-secret", "Purple-Llama-9"]);
});
