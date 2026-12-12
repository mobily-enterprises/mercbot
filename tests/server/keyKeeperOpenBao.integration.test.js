import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createOpenBaoKeeper } from "../../packages/account/src/server/openBaoKeeper.js";
import { baoProgram, providedOpenBao, reaching, startDevOpenBao } from "../support/devOpenBao.mjs";

// Mercbot's OpenBao keeper of homes' Vault keys (D-285) on a real OpenBao (devOpenBao.mjs): the store a run is
// given, else a dev-mode OpenBao set up as a deployment's is, where the `bao` program is installed. keyKeeper.integration
// .test.js covers the rest against the stand-in.

const MOUNT = "mercbot-transit";
const KEY = "mercbot-vault";
const provided = providedOpenBao();
const program = baoProgram();
const skip = provided || program
  ? false
  : "no OpenBao here: covered by `npm test` on a machine where `npm run tools:test-install` has installed OpenBao's `bao` (a Workspace setup step), or one given a store of its own (MERCBOT_TEST_OPENBAO_STORE)";

/** The keeper on `settings`, its calls counted, on a clock the test moves. */
async function countedKeeper(settings) {
  const clock = { at: Date.now() };
  const asked = [];
  const reach = await reaching(settings);
  const counted = (address, init) => {
    asked.push(new URL(address).pathname);
    return reach(address, init);
  };
  const keeper = createOpenBaoKeeper(settings, { fetch: counted, now: () => clock.at });
  const signIns = () => [asked.filter((p) => p === "/v1/auth/approle/login").length, asked.filter((p) => p === "/v1/auth/token/renew-self").length];
  return { keeper, clock, signIns };
}

test("on a real OpenBao the keeper signs in with AppRole, locks a home's key for that home alone, renews, signs in again and is refused anything else", { skip }, async (context) => {
  const dev = provided ? null : await startDevOpenBao(context, { program, transitMount: MOUNT, keyName: KEY });
  const settings = provided || { url: dev.url, roleId: dev.roleId, secretId: dev.secretId, transitMount: MOUNT, keyName: KEY };
  const reach = await reaching(settings);
  const login = await reach(`${settings.url}/v1/auth/approle/login`, { method: "POST", body: JSON.stringify({ role_id: settings.roleId, secret_id: settings.secretId }) });
  const { client_token: token, lease_duration: lease } = (await login.json()).auth;
  const { keeper, clock, signIns } = await countedKeeper(settings);
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  const prefix = await keeper.currentPrefix();
  assert.match(prefix, /^vault:v\d+:$/u);
  assert.ok(locked.startsWith(prefix), "locked under the key's newest version");
  assert.deepEqual(await keeper.unlock("11", locked), key);
  await assert.rejects(keeper.unlock("12", locked), { message: "OpenBao answered 400 to decrypt." });
  await assert.rejects(keeper.unlock("1", locked), { message: "OpenBao answered 400 to decrypt." });

  // Its token renewed two thirds into its lease (four fifths in, before it runs out), then signed in again once it has.
  clock.at += lease * 1000 * 0.8;
  assert.deepEqual(await keeper.unlock("11", locked), key);
  assert.deepEqual(signIns(), [1, 1], "signed in once, renewed once");
  clock.at += 2 * lease * 1000;
  assert.deepEqual(await keeper.unlock("11", locked), key);
  assert.deepEqual(signIns(), [2, 1], "signed in again once the token ran out");

  // Its policy allows nothing else: the same role's token can't use or make another key, nor rotate, export or
  // reconfigure its own, nor read OpenBao's policies.
  const asked = async (method, apiPath) => {
    const answer = await reach(`${settings.url}/v1/${apiPath}`, { method, headers: { "x-vault-token": token }, ...(method === "POST" ? { body: "{}" } : {}) });
    await answer.body?.cancel();
    return answer.status;
  };
  const other = `other-${Date.now()}`;
  assert.deepEqual(
    [
      await asked("POST", `${settings.transitMount}/keys/${other}`),
      await asked("POST", `${settings.transitMount}/encrypt/${other}`),
      await asked("POST", `${settings.transitMount}/decrypt/${other}`),
      await asked("POST", `${settings.transitMount}/keys/${settings.keyName}/rotate`),
      await asked("POST", `${settings.transitMount}/keys/${settings.keyName}/config`),
      await asked("GET", `${settings.transitMount}/export/encryption-key/${settings.keyName}`),
      await asked("GET", "sys/policies/acl")
    ],
    [403, 403, 403, 403, 403, 403, 403]
  );
  await assert.rejects(createOpenBaoKeeper({ ...settings, keyName: other }).lock("11", key), { message: "OpenBao answered 403 to encrypt." });
});

test("after a rotation of a dev-mode OpenBao's key, a home key is locked again under the newest version and still opens", { skip: provided ? "a given store can't be rotated by the test, which has no admin token there: covered by `npm test` where `npm run tools:test-install` has installed `bao` and no store is given" : skip }, async (context) => {
  const dev = await startDevOpenBao(context, { program, transitMount: MOUNT, keyName: KEY });
  const { keeper, clock } = await countedKeeper({ url: dev.url, roleId: dev.roleId, secretId: dev.secretId, transitMount: MOUNT, keyName: KEY });
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  assert.equal(await keeper.currentPrefix(), "vault:v1:");
  await dev.rotate();
  clock.at += 6 * 60 * 1000;
  assert.equal(await keeper.currentPrefix(), "vault:v2:");
  const relocked = await keeper.relock("11", locked);
  assert.match(relocked, /^vault:v2:/u);
  assert.deepEqual(await keeper.unlock("11", relocked), key);
});
