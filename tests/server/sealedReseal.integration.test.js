import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createOpenBaoKeeper } from "../../packages/account/src/server/openBaoKeeper.js";
import { createSealedUpkeep } from "../../packages/account/src/server/sealedUpkeep.js";
import { createSealedValues } from "../../packages/account/src/server/sealedValues.js";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { FILES_OWNS } from "../../packages/files/src/server/FilesFeature.js";
import { STORAGE_AT, storageColumns } from "../../packages/files/src/server/fileMoves.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { integrationsColumns } from "../../packages/integrations/src/server/sealedAt.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { startFakeOpenBao } from "../support/fakeOpenBao.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesAndAnswer, queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { WEBSITES_OWNS } from "../../packages/websites/src/server/WebsitesFeature.js";
import { websiteColumn } from "../../packages/websites/src/server/websites.js";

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

// One connection and the features' handles for the file, stopped after every test's own cleanup has run: each test has
// its own home, owner, accounts, vault key and clock.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const { features } = await ownedHandles(knex, fileCleanup, { "mercbot.account": ACCOUNT_OWNS, "mercbot.integrations": INTEGRATIONS_OWNS, "mercbot.files": FILES_OWNS, "mercbot.websites": WEBSITES_OWNS });

/** A home of the test's own with its owner, the features' handles, MERCBOT_VAULT_KEY, and an hour clock the test moves. */
async function setup(context) {
  const cleanup = cleanupStack(context);
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `rs-${stamp}`, email: `rs-${stamp}@example.com`, username: `rs${stamp}`, display_name: "Rae" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `rs-${stamp}`, name: `Reseal ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  cleanup.after(() => knex("plugin_accounts").where({ workspace_id: home.id }).del());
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
  const integrationColumns = integrationsColumns(integrations.resources, integrations.systemContext);
  const [tokens] = integrationColumns;
  // Columns whose row is no row id: a connector app's client is its plugin's, a home's website keys are the home's.
  const connectorClient = integrationColumns.find((column) => column.name === "connector_apps.client");
  const website = websiteColumn(features["mercbot.websites"].resources, features["mercbot.websites"].systemContext);
  // file_storage's columns, the move's target and source each a key inside the row's `move`, as the files feature adds them.
  const storage = storageColumns(features["mercbot.files"].resources.fileStorage, features["mercbot.files"].systemContext);
  /**
   * The upkeep on the keeper in use (`keeper`, else Mercbot's own), each call the next hour, as the account builds it, on
   * the accounts' keys (or the `columns` given).
   */
  const upkeepWith = (keeper = null, now = () => clock.at, columns = [tokens]) => {
    const sealedValues = createSealedValues({ keeper, localKeeper, env, now });
    const upkeep = createSealedUpkeep({ sealedValues, usageJobs: account.resources.usageJobs, systemContext: account.systemContext, now, server: "web-1" });
    for (const column of columns) upkeep.addColumn(column);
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
  return { knex, home, env, envKey, localKeeper, upkeepWith, oldAccounts, stored, clock, noPassYet, tokens, storage, connectorClient, website, stamp, cleanup };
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

// A batch's write changes only the rows still holding what its read found (sealedColumns.js): a key saved while the
// upkeep walks the column stays as it was saved, and the batch's other rows are sealed again.
test("a key saved between a batch's read and its write keeps the value saved, and the rest are sealed again", async (context) => {
  const { knex, envKey, upkeepWith, oldAccounts, stored, tokens } = await setup(context);
  const ids = await oldAccounts(3);
  const saved = seal({ access: "saved meanwhile", refresh: "new" }, envKey);
  const savingDuringTheWalk = {
    ...tokens,
    read: async (after, size) => {
      const rows = await tokens.read(after, size);
      await knex("plugin_accounts").where({ id: ids[1] }).update({ tokens: saved });
      return rows;
    }
  };
  assert.deepEqual(await upkeepWith(null, undefined, [savingDuringTheWalk]).run(), { resealed: 2, left: 0 });
  const rows = await stored(ids);
  assert.deepEqual(rows[1].tokens, saved);
  assert.deepEqual([rows[0].tokens.v, rows[2].tokens.v], [3, 3]);
});

// A home's website keys are sealed for the home (rowOf: its workspaceId) and a connector app's client for its plugin
// (rowOf: its pluginId), never for their rows' ids: sealed again, each opens at its own place and row alone.
test("a home's website keys and a connector app's client are sealed again for their home and plugin, and open nowhere else", async (context) => {
  const { knex, home, envKey, upkeepWith, connectorClient, website, stamp, cleanup } = await setup(context);
  const pluginId = `rs-${stamp}`;
  await knex("home_websites").insert({ workspace_id: home.id, kind: "s3", base_url: "https://site.example", settings: seal({ secret: "site-key" }, envKey) });
  await knex("connector_apps").insert({ plugin_id: pluginId, redirect_uri: "https://copy.example/back", server: {}, client: seal({ secret: "client-key" }, envKey) });
  cleanup.after(() => knex("connector_apps").where({ plugin_id: pluginId }).del());
  const { sealedValues, run } = upkeepWith(null, undefined, [website, connectorClient]);
  assert.deepEqual(await run(), { resealed: 2, left: 0 });
  const { settings } = await knex("home_websites").where({ workspace_id: home.id }).first("settings");
  const { client } = await knex("connector_apps").where({ plugin_id: pluginId }).first("client");
  assert.deepEqual([settings.v, client.v], [3, 3]);
  assert.deepEqual(await sealedValues.open(settings, "home_websites:settings", String(home.id)), { secret: "site-key" });
  assert.deepEqual(await sealedValues.open(client, "connector_apps:client", pluginId), { secret: "client-key" });
  const elsewhere = { message: "A sealed value didn't open: it was sealed for another place, or it changed." };
  await assert.rejects(sealedValues.open(settings, "home_websites:settings", pluginId), elsewhere);
  await assert.rejects(sealedValues.open(client, "connector_apps:client", String(home.id)), elsewhere);
});

// A move's target and source are each a key inside file_storage's `move` (sealedColumn's `inside`): each is sealed again
// for its home, and the move's other keys stay as they were.
test("a storage move's target and source are sealed again for their home, and the move's other keys kept", async (context) => {
  const { knex, home, envKey, upkeepWith, storage } = await setup(context);
  const move = {
    target: seal({ kind: "s3", bucket: "new" }, envKey),
    source: seal({ kind: "mercbot" }, envKey),
    copied: 12,
    startedAt: "2026-12-30T10:00:00Z"
  };
  await knex("file_storage").insert({ workspace_id: home.id, kind: "mercbot", settings: seal({}, envKey), move });
  const { sealedValues, run } = upkeepWith(null, undefined, storage);
  assert.deepEqual(await run(), { resealed: 3, left: 0 });
  const [row] = await knex("file_storage").where({ workspace_id: home.id }).select("move");
  assert.deepEqual({ copied: row.move.copied, startedAt: row.move.startedAt, keys: Object.keys(row.move).sort() }, { copied: 12, startedAt: "2026-12-30T10:00:00Z", keys: ["copied", "source", "startedAt", "target"] });
  assert.deepEqual([row.move.target.v, row.move.source.v], [3, 3]);
  assert.deepEqual(await sealedValues.open(row.move.target, STORAGE_AT.target, String(home.id)), { kind: "s3", bucket: "new" });
  assert.deepEqual(await sealedValues.open(row.move.source, STORAGE_AT.source, String(home.id)), { kind: "mercbot" });
});

// One hour's upkeep runs at most 20 batches of 100 (sealedUpkeep.js BATCHES): a column of 2,100 values takes two hours,
// the first stopping after 2,000 with where it stopped kept, the next sealing the last 100 and the pass then done.
test("an hour seals at most 2,000 values, and the next goes on from where it stopped and finishes the pass", async (context) => {
  const { knex, envKey, upkeepWith } = await setup(context);
  const values = Array.from({ length: 2100 }, (_, n) => ({ id: String(n + 1), sealed: seal({ n }, envKey) }));
  const column = {
    name: "stand_in.value",
    read: async (after, size) => values
      .filter((row) => Number(row.id) > Number(after ?? 0))
      .slice(0, size)
      .map((row) => ({ id: row.id, sealed: row.sealed, place: "stand_in:value", row: row.id })),
    write: async (changes) => {
      for (const change of changes) values[Number(change.id) - 1].sealed = change.sealed;
      return changes.length;
    }
  };
  const state = async () => (await knex("usage_jobs").where({ job: "sealed-values" }).orderBy("period", "desc").first("details")).details;
  assert.deepEqual(await upkeepWith(null, undefined, [column]).run(), { resealed: 2000, left: 0 });
  const first = await state();
  assert.deepEqual([first.position, first.doneFor], [{ column: "stand_in.value", after: "2000" }, null]);
  assert.deepEqual(values.map((row) => row.sealed.v === 3), [...Array(2000).fill(true), ...Array(100).fill(false)]);
  assert.deepEqual(await upkeepWith(null, undefined, [column]).run(), { resealed: 100, left: 0 }, "the next hour");
  const second = await state();
  assert.deepEqual([second.position, second.doneFor], [null, first.passFor]);
  assert.equal(values.filter((row) => row.sealed.v === 3).length, 2100);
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
