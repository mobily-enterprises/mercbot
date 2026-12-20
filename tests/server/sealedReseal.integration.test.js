import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createOpenBaoKeeper } from "../../packages/account/src/server/openBaoKeeper.js";
import { createSealedUpkeep } from "../../packages/account/src/server/sealedUpkeep.js";
import { createSealedValues } from "../../packages/account/src/server/sealedValues.js";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { integrationsColumns } from "../../packages/integrations/src/server/sealedAt.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { startFakeOpenBao } from "../support/fakeOpenBao.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesAndAnswer, queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The re-seal upkeep (sealedUpkeep.js) on a real sealed column, connected accounts' keys (plugin_accounts.tokens): once
// an hour, on the one web server that claims the hour, it seals again every value not sealed as the keeper in use seals
// now, a batch of 100 rows at a time, each batch one read and at most one write; values sealed before (`v: 1`, unbound)
// are bound to their rows; a run the keeper stops goes on where it stopped the next hour, never sealing again a value
// already current; a whole pass isn't walked again until the keeper, its newest version or the columns change; and
// once OpenBao is given every value moves to it, and after its key is rotated, to the newest version.

const TOKENS = "plugin_accounts:tokens";
const ACCOUNT_WRITES = /\bupdate\s+"plugin_accounts"/iu;
const ACCOUNT_READS = /\bselect\b[\s\S]*\bfrom\s+"plugin_accounts"/iu;
const HOUR_MS = 60 * 60 * 1000;
const ROLE_ID = "role-reseal";
const SECRET_ID = "secret-reseal";

/** A home of the test's own with its owner, the two features' handles, MERCBOT_VAULT_KEY, and an hour clock the test moves. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `rs-${stamp}`, email: `rs-${stamp}@example.com`, username: `rs${stamp}`, display_name: "Rae" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `rs-${stamp}`, name: `Reseal ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  cleanup.after(() => knex("plugin_accounts").where({ workspace_id: home.id }).del());
  const { features } = await ownedHandles(knex, context, { "mercbot.account": ACCOUNT_OWNS, "mercbot.integrations": INTEGRATIONS_OWNS });
  // The upkeep's state is the copy's, kept with its hourly claims: each test starts with none, as a copy that never ran it.
  const noPassYet = () => knex("usage_jobs").where({ job: "sealed-values" }).del();
  await noPassYet();
  cleanup.after(noPassYet);
  const account = features["mercbot.account"];
  const integrations = features["mercbot.integrations"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const envKey = Buffer.from(env.MERCBOT_VAULT_KEY, "base64");
  const localKeeper = createLocalKeeper(env);
  // The hour each run claims: the next one each time (no claim of another test is left, noPassYet).
  const clock = { at: Date.parse("2027-01-01T00:30:00Z") };
  const [tokens] = integrationsColumns(integrations.resources, integrations.systemContext);
  /** The upkeep on the keeper in use (`keeper`, else Mercbot's own), each call the next hour, as the account builds it. */
  const upkeepWith = (keeper = null, now = () => clock.at) => {
    const sealedValues = createSealedValues({ keeper, localKeeper, env, now });
    const upkeep = createSealedUpkeep({ sealedValues, usageJobs: account.resources.usageJobs, systemContext: account.systemContext, now, server: "web-1" });
    upkeep.addColumn(tokens);
    return {
      sealedValues,
      run: () => {
        clock.at += HOUR_MS;
        return upkeep.upkeep();
      }
    };
  };
  /** `count` connected accounts whose keys were sealed before values were bound (`v: 1`); answers their ids. */
  const oldAccounts = async (count) => {
    const rows = Array.from({ length: count }, (_, n) => ({
      workspace_id: home.id, user_id: owner.id, plugin_id: "gmail", name: `Gmail ${n}`, status: "connected",
      tokens: seal({ access: `access-${n}`, refresh: `refresh-${n}` }, envKey)
    }));
    return (await knex("plugin_accounts").insert(rows).returning("id")).map((row) => String(row.id));
  };
  const stored = async (ids) => (await knex("plugin_accounts").whereIn("id", ids).orderBy("id").select("id", "tokens"));
  return { knex, home, env, envKey, localKeeper, upkeepWith, oldAccounts, stored, clock, noPassYet };
}

test("sealing again writes each batch of 100 accounts in one statement: 1 at 10 accounts, 3 at 300", async (context) => {
  const { knex, home, upkeepWith, oldAccounts, noPassYet } = await setup(context);
  const writes = async (count) => {
    await noPassYet();
    await oldAccounts(count);
    const { answer, queries } = await queriesAndAnswer(knex, () => upkeepWith().run(), { matching: ACCOUNT_WRITES });
    await knex("plugin_accounts").where({ workspace_id: home.id }).del();
    return { answer, queries };
  };
  assert.deepEqual(await writes(10), { answer: { resealed: 10, left: 0 }, queries: 1 });
  assert.deepEqual(await writes(300), { answer: { resealed: 300, left: 0 }, queries: 3 });
});

test("a key sealed before values were bound is sealed again for its row: it opens there and nowhere else", async (context) => {
  const { upkeepWith, oldAccounts, stored } = await setup(context);
  const [first, second] = await oldAccounts(2);
  const { sealedValues, run } = upkeepWith();
  assert.deepEqual(await run(), { resealed: 2, left: 0 });
  const [one, two] = await stored([first, second]);
  assert.deepEqual([one.tokens.v, one.tokens.keeper], [3, "local"]);
  assert.deepEqual(await sealedValues.open(one.tokens, TOKENS, first), { access: "access-0", refresh: "refresh-0" });
  assert.deepEqual(await sealedValues.open(two.tokens, TOKENS, second), { access: "access-1", refresh: "refresh-1" });
  await assert.rejects(sealedValues.open(one.tokens, TOKENS, second), { message: "A sealed value didn't open: it was sealed for another place, or it changed." });
});

test("a run the keeper stops goes on the next hour where it stopped, and never seals again a value already sealed", async (context) => {
  const { upkeepWith, oldAccounts, stored, localKeeper } = await setup(context);
  const ids = await oldAccounts(250);
  // The keeper answers 150 locks, then can't be reached.
  let locks = 0;
  const failing = {
    ...localKeeper,
    lock: async (place, key) => {
      locks += 1;
      if (locks > 150) throw Object.assign(new Error("the keeper timed out"), { unreachable: true });
      return localKeeper.lock(place, key);
    }
  };
  const warn = context.mock.method(console, "warn", () => {});
  assert.deepEqual(await upkeepWith(failing).run(), { resealed: 150, left: 0 });
  assert.deepEqual(warn.mock.calls.map((call) => call.arguments[0]), [
    "The key keeper isn't reachable (the keeper timed out); sealing values again stops here and tries again next time."
  ]);
  const sealedAfterFirst = (await stored(ids)).map((row) => JSON.stringify(row.tokens));
  locks = 0;
  const counting = { ...localKeeper, lock: async (place, key) => ((locks += 1), localKeeper.lock(place, key)) };
  assert.deepEqual(await upkeepWith(counting).run(), { resealed: 100, left: 0 }, "the rest, the next hour");
  assert.equal(locks, 100, "only the values not yet sealed again ask the keeper");
  const rows = await stored(ids);
  assert.deepEqual(rows.slice(0, 150).map((row) => JSON.stringify(row.tokens)), sealedAfterFirst.slice(0, 150), "the first run's values stay as it sealed them");
  assert.equal(rows.filter((row) => row.tokens.v === 3).length, 250);
});

test("once a pass has sealed every value, the next hours read no account until what seals them changes", async (context) => {
  const { knex, upkeepWith, oldAccounts } = await setup(context);
  await oldAccounts(3);
  const { run } = upkeepWith();
  assert.deepEqual(await run(), { resealed: 3, left: 0 });
  const { answer, queries } = await queriesAndAnswer(knex, run, { matching: ACCOUNT_READS });
  assert.deepEqual({ answer, queries }, { answer: { resealed: 0, left: 0 }, queries: 0 });
});

test("of two web servers whose upkeep comes in one hour, one seals the values again and the other skips it", async (context) => {
  const { upkeepWith, oldAccounts, clock } = await setup(context);
  await oldAccounts(2);
  const hour = clock.at + HOUR_MS;
  const first = upkeepWith(null, () => hour);
  const second = upkeepWith(null, () => hour);
  const [one, two] = await Promise.all([first.run(), second.run()]);
  assert.deepEqual([one, two].toSorted((a, b) => (a === null) - (b === null)), [{ resealed: 2, left: 0 }, null]);
});

test("a value that doesn't open on its row is left as it is, named by its column and row alone, and the rest are sealed again", async (context) => {
  const { knex, upkeepWith, oldAccounts, stored } = await setup(context);
  const [damaged, sound] = await oldAccounts(2);
  const other = seal({ access: "sealed under another key" }, randomBytes(32));
  await knex("plugin_accounts").where({ id: damaged }).update({ tokens: other });
  const warn = context.mock.method(console, "warn", () => {});
  assert.deepEqual(await upkeepWith().run(), { resealed: 1, left: 1 });
  assert.deepEqual(warn.mock.calls.map((call) => call.arguments[0]), [
    `A sealed value (plugin_accounts.tokens, row ${damaged}) can't be sealed again: A sealed value didn't open: it was sealed for another place, or it changed. It's left as it is.`
  ]);
  const [left, moved] = await stored([damaged, sound]);
  assert.deepEqual([left.tokens, moved.tokens.v], [other, 3]);
});

test("once OpenBao is given every value moves to it, and after its key is rotated, to the newest version", async (context) => {
  const { knex, upkeepWith, oldAccounts, stored, clock } = await setup(context);
  const ids = await oldAccounts(3);
  assert.deepEqual(await upkeepWith().run(), { resealed: 3, left: 0 }, "bound under Mercbot's own keeper first");
  const now = () => clock.at;
  const bao = await startFakeOpenBao({ roleId: ROLE_ID, secretId: SECRET_ID, keyName: "mercbot-vault", now });
  context.after(() => bao.close());
  const keeper = createOpenBaoKeeper({ url: bao.url, roleId: ROLE_ID, secretId: SECRET_ID, transitMount: "transit", keyName: "mercbot-vault" }, { now });
  const withBao = upkeepWith(keeper);
  assert.deepEqual(await withBao.run(), { resealed: 3, left: 0 });
  const moved = await stored(ids);
  assert.deepEqual(moved.map((row) => [row.tokens.keeper, row.tokens.key.slice(0, 9)]), [["openbao", "vault:v1:"], ["openbao", "vault:v1:"], ["openbao", "vault:v1:"]]);
  assert.deepEqual(await withBao.sealedValues.open(moved[2].tokens, TOKENS, ids[2]), { access: "access-2", refresh: "refresh-2" });
  bao.rotate();
  const writes = await queriesDuring(knex, async () => assert.deepEqual(await withBao.run(), { resealed: 3, left: 0 }), { matching: ACCOUNT_WRITES });
  assert.equal(writes, 1);
  const rotated = await stored(ids);
  assert.deepEqual(rotated.map((row) => row.tokens.key.slice(0, 9)), ["vault:v2:", "vault:v2:", "vault:v2:"]);
  assert.deepEqual(rotated.map((row) => row.tokens.data), moved.map((row) => row.tokens.data), "only each value's locked key changed");
  assert.equal(bao.calls.rewrap, 3);
  assert.deepEqual(await withBao.sealedValues.open(rotated[0].tokens, TOKENS, ids[0]), { access: "access-0", refresh: "refresh-0" });
});
