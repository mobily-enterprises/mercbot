import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createOpenBaoKeeper } from "../../packages/account/src/server/openBaoKeeper.js";
import { createSealedValues } from "../../packages/account/src/server/sealedValues.js";
import { seal as sealUnbound, sealBytes as sealBytesUnbound } from "../../packages/account/src/server/vaultCrypto.js";
import { startFakeOpenBao } from "../support/fakeOpenBao.mjs";

// The secrets Mercbot seals besides the Vault's (sealedValues.js): connected accounts' keys, scripts' secret headers,
// storage details, saved browsers. Each is sealed under a key of its own that the key keeper locks (the keeper in use:
// OpenBao's transit engine when its settings are given, else Mercbot's own under MERCBOT_VAULT_KEY), and bound to its
// row, so a value copied to another row doesn't open. A value sealed before (`v: 1`, under MERCBOT_VAULT_KEY, unbound)
// still opens until it's sealed again, which binds it and moves it to the keeper in use and its newest key version.

const ENV = Object.freeze({ MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") });
const ENV_KEY = Buffer.from(ENV.MERCBOT_VAULT_KEY, "base64");
const TOKENS = "plugin_accounts:tokens";
const ROLE_ID = "role-31";
const SECRET_ID = "secret-31";
const MOUNT = "mercbot-transit";
const KEY = "mercbot-vault";

/** The sealed values a copy without OpenBao has: Mercbot's own keeper, under MERCBOT_VAULT_KEY. */
const localValues = () => {
  const localKeeper = createLocalKeeper(ENV);
  return createSealedValues({ keeper: null, localKeeper, env: ENV });
};

/** A stand-in OpenBao and the sealed values a copy given its settings has, on a clock the test moves. */
async function openBaoValues(context) {
  let at = Date.parse("2026-12-20T06:00:00Z");
  const now = () => at;
  const bao = await startFakeOpenBao({ roleId: ROLE_ID, secretId: SECRET_ID, transitMount: MOUNT, keyName: KEY, now });
  context.after(() => bao.close());
  const keeper = createOpenBaoKeeper({ url: bao.url, roleId: ROLE_ID, secretId: SECRET_ID, transitMount: MOUNT, keyName: KEY }, { now });
  const values = createSealedValues({ keeper, localKeeper: createLocalKeeper(ENV), env: ENV, now });
  return { bao, values, pass: (ms) => (at += ms) };
}

/** What the code under test warns, kept off the run's output and answered. */
function caughtWarnings(context) {
  const logged = [];
  const warn = console.warn;
  console.warn = (...args) => logged.push(args.join(" "));
  context.after(() => {
    console.warn = warn;
  });
  return logged;
}

test("a value sealed for its row opens there", async () => {
  const values = localValues();
  const sealed = await values.seal({ access: "tok-1" }, TOKENS, "41");
  assert.deepEqual(await values.open(sealed, TOKENS, "41"), { access: "tok-1" });
});

test("a value sealed for one row is refused on another row and in another column", async () => {
  const values = localValues();
  const sealed = await values.seal({ access: "tok-1" }, TOKENS, "41");
  await assert.rejects(values.open(sealed, TOKENS, "42"), { message: "A sealed value didn't open: it was sealed for another place, or it changed." });
  await assert.rejects(values.open(sealed, "plugin_revocations:token", "41"), { message: "A sealed value didn't open: it was sealed for another place, or it changed." });
});

test("a copy without OpenBao seals under Mercbot's own keeper, holding only its locked key and the sealed value", async () => {
  const values = localValues();
  const sealed = await values.seal({ access: "tok-1" }, TOKENS, "41");
  assert.deepEqual(Object.keys(sealed).toSorted(), ["data", "iv", "keeper", "key", "tag", "v"]);
  assert.equal(sealed.v, 3);
  assert.equal(sealed.keeper, "local");
  assert.match(sealed.key, /^local:v1:/u);
  assert.equal(JSON.stringify(sealed).includes("tok-1"), false);
  assert.equal(values.ready, true);
});

test("on a copy without OpenBao a value sealed under the keeper is current: sealing it again changes nothing", async () => {
  const values = localValues();
  const sealed = await values.seal({ access: "tok-1" }, TOKENS, "41");
  assert.equal(await values.reseal(sealed, TOKENS, "41"), null);
});

test("a value sealed before values were bound to their rows still opens under MERCBOT_VAULT_KEY", async () => {
  const values = localValues();
  assert.deepEqual(await values.open(sealUnbound({ access: "old" }, ENV_KEY), TOKENS, "41"), { access: "old" });
});

test("sealing again a value sealed before binds it to its row: it opens there and nowhere else, and is then current", async () => {
  const values = localValues();
  const moved = await values.reseal(sealUnbound({ access: "old" }, ENV_KEY), TOKENS, "41");
  assert.equal(moved.v, 3);
  assert.deepEqual(await values.open(moved, TOKENS, "41"), { access: "old" });
  await assert.rejects(values.open(moved, TOKENS, "42"), { message: "A sealed value didn't open: it was sealed for another place, or it changed." });
  assert.equal(await values.reseal(moved, TOKENS, "41"), null);
});

test("bytes sealed for their row open there and nowhere else, and bytes sealed before still open", async () => {
  const values = localValues();
  const sealed = await values.sealBytes(Buffer.from("profile"), "saved_browsers:profile", "7");
  assert.deepEqual(await values.openBytes(sealed, "saved_browsers:profile", "7"), Buffer.from("profile"));
  await assert.rejects(values.openBytes(sealed, "saved_browsers:profile", "8"), { message: "A sealed value didn't open: it was sealed for another place, or it changed." });
  assert.deepEqual(await values.openBytes(sealBytesUnbound(Buffer.from("old profile"), ENV_KEY), "saved_browsers:profile", "7"), Buffer.from("old profile"));
});

test("without any key keeper nothing is sealed, and the refusal names MERCBOT_VAULT_KEY", async () => {
  const values = createSealedValues({ keeper: null, localKeeper: null, env: {} });
  assert.equal(values.ready, false);
  await assert.rejects(values.seal({ access: "tok-1" }, TOKENS, "41"), {
    statusCode: 503,
    code: "account_sealed_values_unavailable",
    message: "This server can't keep secrets: whoever runs this copy sets MERCBOT_VAULT_KEY."
  });
});

test("with OpenBao each value's key is locked by OpenBao's transit engine for its column, and the value opens on its row", async (context) => {
  const { bao, values } = await openBaoValues(context);
  const sealed = await values.seal({ access: "tok-1" }, TOKENS, "41");
  assert.equal(sealed.keeper, "openbao");
  assert.match(sealed.key, /^vault:v1:/u);
  assert.deepEqual(await values.open(sealed, TOKENS, "41"), { access: "tok-1" });
  assert.equal(bao.calls.encrypt, 1);
  await assert.rejects(values.open(sealed, TOKENS, "42"), { message: "A sealed value didn't open: it was sealed for another place, or it changed." });
});

test("with OpenBao a value's unlocked key is kept a few minutes, then asked for again", async (context) => {
  const { bao, values, pass } = await openBaoValues(context);
  const sealed = await values.seal({ access: "tok-1" }, TOKENS, "41");
  await values.open(sealed, TOKENS, "41");
  await values.open(sealed, TOKENS, "41");
  assert.equal(bao.calls.decrypt, 0, "the key it locked a moment ago is still kept");
  pass(5 * 60 * 1000);
  await values.open(sealed, TOKENS, "41");
  assert.equal(bao.calls.decrypt, 1);
});

test("after OpenBao's key is rotated, sealing again locks a value's key under the newest version, and the value still opens", async (context) => {
  const { bao, values, pass } = await openBaoValues(context);
  const sealed = await values.seal({ access: "tok-1" }, TOKENS, "41");
  assert.equal(await values.reseal(sealed, TOKENS, "41"), null, "current before the rotation");
  bao.rotate();
  pass(5 * 60 * 1000);
  const moved = await values.reseal(sealed, TOKENS, "41");
  assert.match(moved.key, /^vault:v2:/u);
  assert.deepEqual({ ...moved, key: "" }, { ...sealed, key: "" }, "only its locked key changed");
  assert.equal(bao.calls.rewrap, 1);
  assert.deepEqual(await values.open(moved, TOKENS, "41"), { access: "tok-1" });
  assert.deepEqual(await values.open(sealed, TOKENS, "41"), { access: "tok-1" }, "the older version still opens");
  assert.equal(await values.reseal(moved, TOKENS, "41"), null);
});

test("once OpenBao is given, sealing again moves a value Mercbot's own keeper sealed, and one sealed before, to OpenBao", async (context) => {
  const local = localValues();
  const byLocal = await local.seal({ access: "tok-1" }, TOKENS, "41");
  const { values } = await openBaoValues(context);
  assert.deepEqual(await values.open(byLocal, TOKENS, "41"), { access: "tok-1" }, "it still opens before it's moved");
  const moved = await values.reseal(byLocal, TOKENS, "41");
  assert.equal(moved.keeper, "openbao");
  assert.match(moved.key, /^vault:v1:/u);
  assert.deepEqual(await values.open(moved, TOKENS, "41"), { access: "tok-1" });
  const old = await values.reseal(sealUnbound({ access: "old" }, ENV_KEY), TOKENS, "42");
  assert.equal(old.keeper, "openbao");
  assert.deepEqual(await values.open(old, TOKENS, "42"), { access: "old" });
});

test("a value moved to OpenBao from another row's seal is refused, not moved", async (context) => {
  const byLocal = await localValues().seal({ access: "tok-1" }, TOKENS, "41");
  const { values } = await openBaoValues(context);
  await assert.rejects(values.reseal(byLocal, TOKENS, "42"), { message: "A sealed value didn't open: it was sealed for another place, or it changed." });
});

test("while OpenBao can't be reached a value isn't opened: the keeper is said to be unreachable, and the log names no value", async (context) => {
  const logged = caughtWarnings(context);
  const { bao, values, pass } = await openBaoValues(context);
  const sealed = await values.seal({ access: "tok-1" }, TOKENS, "41");
  pass(5 * 60 * 1000);
  bao.refuseTransit();
  await assert.rejects(values.open(sealed, TOKENS, "41"), {
    statusCode: 503,
    code: "account_vault_keeper_missing",
    message: "The vault's key keeper isn't reachable right now. Try again in a moment."
  });
  assert.deepEqual(logged, ["The key keeper failed to open a sealed value: OpenBao answered 403 to decrypt."]);
});
