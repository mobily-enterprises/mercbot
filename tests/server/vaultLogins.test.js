import assert from "node:assert/strict";
import test from "node:test";
import { saveLogin, savedLogin, vaultBlanking } from "../../packages/bots/src/server/vaultLogins.js";

// sign_in_with_saved_login's login from the home's Vault (D8, D-17): the one saved for the site the bot names, matched
// as the site is registered (the Public Suffix List, as sign-in codes are, signInCodes.js), so a name that is only a
// suffix ("com", "github.io") or another site under a shared suffix never picks someone's password for a page elsewhere.
// The account opens the home's logins (D-264, account.openLogins); here they're given opened, narrowed as the account
// narrows them: those whose label, website or username holds the words it's given, in any case.
const login = (id, website, password) => ({ id, label: website, website, username: `me@${website}`, password });
const VAULT = [login("1", "bank.com", "bank-secret"), login("2", "alice.github.io", "alice-secret"), login("3", "192.168.1.1", "router-secret")];
const holds = (entry, words) => [entry.label, entry.website, entry.username].some((value) => value.toLowerCase().includes(words.toLowerCase()));
const account = { openLogins: async (words) => VAULT.filter((entry) => holds(entry, words)) };
const found = async (site) => (await savedLogin(account, site, {}))?.password ?? null;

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

test("a server that keeps no Vault gives bots no saved login and no secrets to blank out; any other failure is passed on", async () => {
  const refusing = (code) => async () => {
    throw Object.assign(new Error("refused"), { code });
  };
  const noVault = { openLogins: refusing("account_vault_unavailable"), vaultBlanker: refusing("account_vault_unavailable") };
  assert.deepEqual([await savedLogin(noVault, "bank.com", {}), (await vaultBlanking(noVault, {}))("Signed in with Bank-pass-1.")], [null, "Signed in with Bank-pass-1."]);
  const keeperDown = { openLogins: refusing("account_vault_keeper_missing"), vaultBlanker: refusing("account_vault_keeper_missing") };
  await assert.rejects(savedLogin(keeperDown, "bank.com", {}), { code: "account_vault_keeper_missing" });
  await assert.rejects(vaultBlanking(keeperDown, {}), { code: "account_vault_keeper_missing" });
});

// The secure form's "save for next time" (D-263): the account seals and keeps what it's given, so the login is kept under
// the host the form was for, whatever address it was given as, with what the person typed.
test("a login saved from the secure form is kept under its site's host, as typed, and answers its id and label", async () => {
  const given = [];
  const keeping = { saveLogin: async (entry, options) => { given.push([entry, options]); return { id: 41, label: "shop.example" }; } };
  const options = { context: {} };
  const saved = await saveLogin(keeping, "https://www.Shop.example/sign-in?next=/", "pat", "Pat-secret-9", options);
  assert.deepEqual(saved, { id: "41", label: "shop.example" });
  assert.deepEqual(given, [[{ website: "shop.example", username: "pat", password: "Pat-secret-9" }, options]]);
});

// The security pass's tries (the coordinator's question): which saved login a site gets is the Public Suffix List's
// answer here, whatever the account's narrowing let through. An account that gave every login back for any words still
// gives a look-alike, another site that only starts or ends like it, or a host of another domain, nobody's login.
test("a look-alike site, one that only starts or ends like a saved one, or a host of another domain gets no saved login", async () => {
  const everyLogin = { openLogins: async () => [login("1", "example.com", "example-secret"), ...VAULT] };
  const picked = async (site) => (await savedLogin(everyLogin, site, {}))?.password ?? null;
  for (const site of ["examp1e.com", "example.com.evil.net", "evil-example.com", "example.co", "https://example.com.evil.net/login", "bank.com.evil.net"]) {
    assert.equal(await picked(site), null, site);
  }
  assert.equal(await picked("https://login.example.com/"), "example-secret");
});

// What the secure form gives is kept within the Vault's sizes: a username of 200 characters, a password of 500.
test("a login saved from the secure form keeps the first 200 characters of its username and 500 of its password", async () => {
  const given = [];
  const keeping = { saveLogin: async (entry) => { given.push(entry); return { id: 42, label: "shop.example" }; } };
  await saveLogin(keeping, "shop.example", `${"u".repeat(200)}EXTRA`, `${"p".repeat(500)}EXTRA`, {});
  assert.deepEqual(given, [{ website: "shop.example", username: "u".repeat(200), password: "p".repeat(500) }]);
});
