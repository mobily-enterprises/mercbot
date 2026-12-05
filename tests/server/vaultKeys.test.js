import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { openVaultSecret, seal, sealForHome } from "../../packages/account/src/server/vaultCrypto.js";

// Mercbot's own keeper of homes' Vault keys (D-264), and how a sealed Vault value opens: one sealed under its home's key
// (`v: 2`) with that key, one sealed before home keys (`v: 1`) with MERCBOT_VAULT_KEY.
const MASTER = randomBytes(32);
const ENV = Object.freeze({ MERCBOT_VAULT_KEY: MASTER.toString("base64") });

test("Mercbot's keeper locks a home's key so that it opens again for that home alone", async () => {
  const keeper = createLocalKeeper(ENV);
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  assert.equal(keeper.name, "local");
  assert.equal(locked.includes(key.toString("base64")), false);
  assert.deepEqual(await keeper.unlock("11", locked), key);
  await assert.rejects(keeper.unlock("12", locked), "another home's row never opens it");
});

test("without MERCBOT_VAULT_KEY there is no built-in keeper", () => {
  assert.equal(createLocalKeeper({}), null);
});

test("a value opens with its home's key when sealed under it, and with MERCBOT_VAULT_KEY when sealed before", () => {
  const homeKey = randomBytes(32);
  const sealed = sealForHome({ password: "new" }, homeKey);
  assert.equal(sealed.v, 2);
  assert.deepEqual(openVaultSecret(sealed, { homeKey, envKey: MASTER }), { password: "new" });
  assert.deepEqual(openVaultSecret(seal({ password: "old" }, MASTER), { homeKey, envKey: MASTER }), { password: "old" });
  assert.equal(openVaultSecret(seal({ password: "old" }, MASTER), { homeKey, envKey: null }), null);
});
