import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { savedLogin } from "../../packages/bots/src/server/vaultLogins.js";
import { memberOptions } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { plansDuring, queriesAndAnswer } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Each home's own Vault key (D-264): made once, the first time the home seals a value, and stored only locked by the key
// keeper in use; values are sealed under it (`v: 2`). Values sealed before home keys still open, and the upkeep seals
// them again; it also moves keys a keeper no longer in use locked to the one in use. A keeper is asked once per home,
// however many items a page opens.

const MANAGES = ["workspace.settings.update"];

/**
 * A keeper of its own, as a copy's would be: AES-GCM under its own key, the home bound in, each locked key naming the
 * version of the keeper's key that locked it (`<name>:v<n>:`). `rotate()` makes a new version and keeps the old ones,
 * as a key service does. It counts its calls. With `batches`, it also locks, unlocks and locks again many keys in one
 * call, each answer in order (an Error for a key it can't do). Once `timesOut` is set, each call about a key waits the
 * 10 seconds a key service's client waits, then fails as the keeper's own failure (`unreachable`).
 */
function standInKeeper(name, { fail = false, batches = false } = {}) {
  const versions = [randomBytes(32)];
  const calls = { lock: 0, unlock: 0, relock: 0, lockMany: 0, unlockMany: 0, relockMany: 0 };
  const prefix = (version) => `${name}:v${version}:`;
  function seal(homeId, key) {
    const version = versions.length;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", versions[version - 1], iv);
    cipher.setAAD(Buffer.from(homeId));
    const data = Buffer.concat([cipher.update(key), cipher.final()]);
    return prefix(version) + Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  }
  function open(homeId, locked) {
    const [, version, body] = /^[^:]+:v(\d+):(.*)$/u.exec(locked);
    const bytes = Buffer.from(body, "base64");
    const decipher = createDecipheriv("aes-256-gcm", versions[Number(version) - 1], bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(homeId));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
  }
  const timedOut = () => new Promise((_resolve, reject) => {
    setTimeout(() => reject(Object.assign(new Error("no answer in 10 s"), { unreachable: true })), 10_000);
  });
  const each = (entries, work) => entries.map((entry) => {
    try {
      return work(entry);
    } catch (error) {
      return error;
    }
  });
  const keeper = {
    name,
    calls,
    timesOut: false,
    open,
    rotate() {
      versions.push(randomBytes(32));
    },
    async currentPrefix() {
      return prefix(versions.length);
    },
    async lock(homeId, key) {
      calls.lock += 1;
      if (keeper.timesOut) return timedOut();
      if (fail) throw new Error("connection refused");
      return seal(homeId, key);
    },
    async unlock(homeId, locked) {
      calls.unlock += 1;
      if (keeper.timesOut) return timedOut();
      if (fail) throw new Error("connection refused");
      return open(homeId, locked);
    },
    async relock(homeId, locked) {
      calls.relock += 1;
      if (keeper.timesOut) return timedOut();
      return seal(homeId, open(homeId, locked));
    }
  };
  if (batches) {
    Object.assign(keeper, {
      async lockMany(entries) {
        calls.lockMany += 1;
        return each(entries, ({ homeId, key }) => seal(homeId, key));
      },
      async unlockMany(entries) {
        calls.unlockMany += 1;
        return each(entries, ({ homeId, locked }) => open(homeId, locked));
      },
      async relockMany(entries) {
        calls.relockMany += 1;
        return each(entries, ({ homeId, locked }) => seal(homeId, open(homeId, locked)));
      }
    });
  }
  return keeper;
}

/** A home of its own with its owner, the account's handles, and a way to build its Vault keys and service. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `vhk-${stamp}`, email: `vhk-${stamp}@example.com`, username: `vhk${stamp}`, display_name: "Hana" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `vhk-${stamp}`, name: `Keys ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" });
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const homeId = String(home.id);
  // `server` is one web server's own: its `now` and its name in a claim.
  const build = (keeper = null, server = {}) => {
    const vaultKeys = createVaultKeys({ resources, keeper, localKeeper: createLocalKeeper(env), env, systemContext, ...server });
    return { vaultKeys, account: createAccountService({ resources, env, copyRunners: null, vaultKeys }) };
  };
  return { knex, cleanup, env, homeId, build, owner: memberOptions({ userId: String(owner.id), homeId, role: "owner", permissions: MANAGES }) };
}

/** What the code under test warns, kept off the run's output and answered, until the test ends. */
function caughtWarnings(context) {
  const logged = [];
  context.mock.method(console, "warn", (...args) => logged.push(args.join(" ")));
  return logged;
}

const LOGIN = (n) => ({ kind: "login", data: { website: `site-${n}.example`, username: "hana", password: `Secret-${n}` } });

test("a home's first sealed value makes its one key, locked by the keeper in use, and is sealed under it", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const { account } = build();
  await account.addVaultItem({ kind: "contact", data: { fullName: "Front desk" } }, owner);
  assert.equal(await knex("vault_home_keys").where({ workspace_id: homeId }).count("* as n").first().then((row) => Number(row.n)), 0, "contact info needs no key");
  const { item } = await account.addVaultItem(LOGIN(1), owner);
  await account.addVaultItem(LOGIN(2), owner);
  const keys = await knex("vault_home_keys").where({ workspace_id: homeId }).select("keeper", "locked_key");
  assert.deepEqual(keys.map((row) => row.keeper), ["local"]);
  assert.equal((await knex("vault_items").where({ id: item.id }).first("data")).data.secret.v, 2);
  assert.deepEqual((await account.revealVaultItem(item.id, owner)).values, { password: "Secret-1", notes: "" });
});

test("a deleted home's Vault key goes with it", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  await build().account.addVaultItem(LOGIN(1), owner);
  const keysOf = () => knex("vault_home_keys").where({ workspace_id: homeId }).count("* as n").first().then((row) => Number(row.n));
  assert.equal(await keysOf(), 1);
  await knex("workspaces").where({ id: homeId }).del();
  assert.equal(await keysOf(), 0);
});

test("two first saves at once leave the home one key, and both values open with it", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const first = build().account;
  const second = build().account;
  const [a, b] = await Promise.all([first.addVaultItem(LOGIN(1), owner), second.addVaultItem(LOGIN(2), owner)]);
  assert.equal(await knex("vault_home_keys").where({ workspace_id: homeId }).count("* as n").first().then((row) => Number(row.n)), 1);
  const reader = build().account;
  assert.deepEqual([(await reader.revealVaultItem(a.item.id, owner)).values.password, (await reader.revealVaultItem(b.item.id, owner)).values.password], ["Secret-1", "Secret-2"]);
});

test("a value sealed before home keys still opens and changes, and the upkeep seals it again under its home's key once", async (context) => {
  const { knex, env, homeId, build, owner } = await setup(context);
  const old = Buffer.from(env.MERCBOT_VAULT_KEY, "base64");
  const [row] = await knex("vault_items").insert({
    workspace_id: homeId, kind: "login", label: "old.example",
    data: { website: "old.example", username: "hana", secret: seal({ password: "Old-1", notes: "" }, old) }
  }).returning("id");
  const id = String(row.id);
  const { account, vaultKeys } = build();
  assert.deepEqual((await account.revealVaultItem(id, owner)).values, { password: "Old-1", notes: "" });
  assert.equal(await vaultKeys.reseal(), 1);
  assert.equal((await knex("vault_items").where({ id }).first("data")).data.secret.v, 2);
  assert.equal(await vaultKeys.reseal(), 0, "a second upkeep finds nothing to move");
  assert.deepEqual((await build().account.revealVaultItem(id, owner)).values, { password: "Old-1", notes: "" });
});

// A value sealed before home keys is fingerprinted the first time its home's posts are blanked (D-263), and the upkeep
// that seals it again under its home's key keeps that fingerprint: the value is the same, so it isn't opened again.
test("a value fingerprinted before the upkeep seals it again under its home's key is never opened again to blank", async (context) => {
  const { knex, env, homeId, build, owner } = await setup(context);
  const old = Buffer.from(env.MERCBOT_VAULT_KEY, "base64");
  await knex("vault_items").insert({
    workspace_id: homeId, kind: "login", label: "old.example",
    data: { website: "old.example", username: "hana", secret: seal({ password: "Old-pass-1", notes: "" }, old) }
  });
  const { account, vaultKeys } = build();
  assert.equal((await account.vaultBlanker(owner))("It was Old-pass-1."), "It was •••.");
  assert.equal(await vaultKeys.reseal(), 1);
  const [left] = await knex("vault_items").where({ workspace_id: homeId }).whereRaw("fingerprinted_iv is distinct from (data -> 'secret' ->> 'iv')").count("*");
  assert.equal(Number(left.count), 0);
  assert.equal((await build().account.vaultBlanker(owner))("It was Old-pass-1."), "It was •••.");
});

test("the upkeep moves a home's key from Mercbot's keeper to a copy's, once, and values keep opening", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const { item } = await build().account.addVaultItem(LOGIN(1), owner);
  const keeper = standInKeeper("copy");
  const { account, vaultKeys } = build(keeper);
  assert.equal(await vaultKeys.rewrap(), 1);
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: homeId }).pluck("keeper"), ["copy"]);
  assert.equal(await vaultKeys.rewrap(), 0, "a second upkeep finds nothing to move");
  assert.equal((await build(keeper).account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
  assert.equal((await account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
});

test("a keeper that can't be reached answers the Vault's 503 and logs its failure without any key", async (context) => {
  const { build, owner } = await setup(context);
  const logged = caughtWarnings(context);
  const { account } = build(standInKeeper("copy", { fail: true }));
  await assert.rejects(account.addVaultItem(LOGIN(1), owner), {
    statusCode: 503,
    code: "account_vault_keeper_missing",
    message: "The vault's key keeper isn't reachable right now. Try again in a moment."
  });
  assert.deepEqual(logged, ["The vault's key keeper failed to lock a home's key: connection refused"]);
});

test("fingerprinting a home's values saved before fingerprints asks its keeper once, for 5 items as for 500", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const keeper = standInKeeper("copy");
  const { vaultKeys } = build(keeper);
  const unlocks = async (count) => {
    const rows = [];
    for (let n = 0; n < count; n += 1) {
      rows.push({ workspace_id: homeId, kind: "secret", label: `Key ${count}-${n}`, data: { name: `Key ${count}-${n}`, secret: await vaultKeys.seal({ value: `value-${n}`, notes: "" }, owner) } });
    }
    await knex("vault_items").insert(rows);
    const fresh = build(keeper).account;
    const before = keeper.calls.unlock;
    await fresh.vaultBlanker(owner);
    const [kept] = await knex("vault_fingerprints").where({ workspace_id: homeId }).count("*");
    return [Number(kept.count), keeper.calls.unlock - before];
  };
  assert.deepEqual(await unlocks(5), [5, 1]);
  assert.deepEqual(await unlocks(500), [505, 1]);
});

test("an old value that won't open is left as it is, and the values after it are still sealed again", async (context) => {
  const { knex, env, homeId, build, owner } = await setup(context);
  const insert = async (label, key) => String((await knex("vault_items").insert({
    workspace_id: homeId, kind: "login", label, data: { website: label, username: "hana", secret: seal({ password: label, notes: "" }, key) }
  }).returning("id"))[0].id);
  const broken = await insert("broken.example", randomBytes(32));
  const good = await insert("good.example", Buffer.from(env.MERCBOT_VAULT_KEY, "base64"));
  const logged = caughtWarnings(context);
  const { vaultKeys, account } = build();
  assert.equal(await vaultKeys.reseal(), 1);
  assert.equal((await knex("vault_items").where({ id: good }).first("data")).data.secret.v, 2);
  assert.equal((await knex("vault_items").where({ id: broken }).first("data")).data.secret.v, 1);
  assert.deepEqual(logged, [`A Vault value (item ${broken}) sealed before home keys doesn't open with MERCBOT_VAULT_KEY; it's left as it is.`]);
  assert.equal((await account.revealVaultItem(good, owner)).values.password, "good.example");
});

test("a key the keeper in use locks into one that doesn't open back to it stays with Mercbot's keeper, and values keep opening", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const { item } = await build().account.addVaultItem(LOGIN(1), owner);
  const keeper = standInKeeper("copy");
  const lock = keeper.lock;
  // A lock in the right form that opens to another key: stored, it would lose the home's key and every value under it.
  keeper.lock = (home) => lock(home, randomBytes(32));
  const logged = caughtWarnings(context);
  const { vaultKeys } = build(keeper);
  assert.equal(await vaultKeys.rewrap(), 0);
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: homeId }).pluck("keeper"), ["local"]);
  assert.deepEqual(logged, ["The vault's key keeper failed to lock a home's key: its lock didn't open back to the key"]);
  assert.equal((await build(keeper).account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
});

test("a home key its keeper can't unlock is left as it is, and the keys after it still move", async (context) => {
  const { knex, cleanup, homeId, build, owner } = await setup(context);
  const { item } = await build().account.addVaultItem(LOGIN(1), owner);
  // Another home whose stored key the built-in keeper can't open (locked under another MERCBOT_VAULT_KEY), first in order.
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const ownerId = (await knex("workspaces").where({ id: homeId }).first("owner_user_id")).owner_user_id;
  const [other] = await knex("workspaces").insert({ slug: `vhk-o-${stamp}`, name: `Other ${stamp}`, owner_user_id: ownerId, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: other.id }).del());
  const foreign = await createLocalKeeper({ MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") }).lock(String(other.id), randomBytes(32));
  await knex("vault_home_keys").where({ workspace_id: homeId }).update({ id: knex.raw("id + 1000000") });
  await knex("vault_home_keys").insert({ workspace_id: other.id, keeper: "local", locked_key: foreign });
  caughtWarnings(context);
  const keeper = standInKeeper("copy");
  const { vaultKeys } = build(keeper);
  assert.equal(await vaultKeys.rewrap(), 1);
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: homeId }).pluck("keeper"), ["copy"]);
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: other.id }).pluck("keeper"), ["local"]);
  assert.equal((await build(keeper).account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
});

test("after the keeper's own key is rotated, the upkeep locks each home key again under the newest version, once", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const keeper = standInKeeper("copy");
  const { item } = await build(keeper).account.addVaultItem(LOGIN(1), owner);
  assert.match(await knex("vault_home_keys").where({ workspace_id: homeId }).first("locked_key").then((row) => row.locked_key), /^copy:v1:/u);
  keeper.rotate();
  const { vaultKeys } = build(keeper);
  assert.equal(await vaultKeys.relock(), 1);
  assert.match(await knex("vault_home_keys").where({ workspace_id: homeId }).first("locked_key").then((row) => row.locked_key), /^copy:v2:/u);
  assert.equal(await vaultKeys.relock(), 0, "a second upkeep finds nothing to lock again");
  assert.equal((await build(keeper).account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
});

/**
 * How many of a table's rows the database read for the upkeep's searches of it while `work` ran: each select is run
 * again under EXPLAIN ANALYZE once `work` is done (the rows it returned and those it read and left out), with the table
 * analyzed first, as autovacuum would have.
 */
async function rowsRead(knex, table, work) {
  await knex.raw("analyze ??", [table]);
  const selects = [];
  const seen = (query) => {
    if (query.sql.startsWith("select") && query.sql.includes(`from "${table}"`)) selects.push(query);
  };
  knex.on("query", seen);
  try {
    await work();
  } finally {
    knex.off("query", seen);
  }
  let read = 0;
  const walk = (node) => {
    if (node["Relation Name"] === table) read += node["Actual Rows"] * node["Actual Loops"] + (node["Rows Removed by Filter"] || 0);
    for (const child of node.Plans || []) walk(child);
  };
  for (const query of selects) {
    const result = await knex.raw(`explain (analyze, format json) ${query.sql.replace(/\$\d+/gu, "?")}`, query.bindings || []);
    walk(result.rows[0]["QUERY PLAN"][0].Plan);
  }
  return { selects: selects.length, read };
}

/** `count` more homes with a key `keeper` locked (under its first version); gone with the test. */
async function homesWithKeys(knex, cleanup, homeId, count, keeper = "copy") {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const ownerId = (await knex("workspaces").where({ id: homeId }).first("owner_user_id")).owner_user_id;
  await knex.raw(
    "insert into workspaces (slug, name, owner_user_id, is_personal) select ? || g, ? || g, ?, false from generate_series(1, ?) g",
    [`vhk-m-${stamp}-`, `More ${stamp} `, ownerId, count]
  );
  cleanup.after(() => knex("workspaces").where("slug", "like", `vhk-m-${stamp}-%`).del());
  await knex.raw(
    "insert into vault_home_keys (workspace_id, keeper, locked_key) select id, ?, ? || md5(id::text) from workspaces where slug like ?",
    [keeper, `${keeper}:v1:`, `vhk-m-${stamp}-%`]
  );
}

/** The upkeep's reads of `table` while `work` runs: how many, through which indexes, and the rows they read. */
async function searchOf(knex, table, work) {
  await knex.raw(`analyze ${table}`);
  const plans = (await plansDuring(knex, work)).filter((plan) => plan.sql.includes(`from "${table}"`));
  return {
    statements: plans.length,
    indexes: plans.flatMap((plan) => [...plan.indexes]).sort(),
    rows: plans.reduce((sum, plan) => sum + plan.rowsRead, 0)
  };
}

test("the upkeep's search for values sealed before home keys reads none of 50 or 2,000 later items, through its index", async (context) => {
  const { knex, homeId, build } = await setup(context);
  const { vaultKeys } = build();
  const sealed = { v: 2, iv: "aXY=", tag: "dGFn", data: "ZGF0YQ==" };
  const add = (count) => knex.raw(
    "insert into vault_items (workspace_id, kind, label, data) select ?, 'secret', 'Key ' || g, jsonb_build_object('name', 'Key ' || g, 'secret', ?::jsonb) from generate_series(1, ?) g",
    [homeId, JSON.stringify(sealed), count]
  );
  await add(50);
  const few = await searchOf(knex, "vault_items", () => vaultKeys.reseal());
  await add(1950);
  const many = await searchOf(knex, "vault_items", () => vaultKeys.reseal());
  assert.deepEqual(few, { statements: 1, indexes: ["ix_vault_items_sealed_before"], rows: 0 });
  assert.deepEqual(many, few);
});

test("the upkeep's search for keys to move to the keeper in use reads none of 50 or 2,000 other keepers' keys, through its index", async (context) => {
  const { knex, cleanup, homeId, build } = await setup(context);
  const { vaultKeys } = build(standInKeeper("copy"));
  await homesWithKeys(knex, cleanup, homeId, 50);
  const few = await searchOf(knex, "vault_home_keys", () => vaultKeys.rewrap());
  await homesWithKeys(knex, cleanup, homeId, 1950);
  const many = await searchOf(knex, "vault_home_keys", () => vaultKeys.rewrap());
  assert.deepEqual(few, { statements: 1, indexes: ["vault_home_keys_keeper_index"], rows: 0 });
  assert.deepEqual(many, few);
});

test("with Mercbot's own keeper in use, the upkeep has no keys to move and reads none", async (context) => {
  const { knex, cleanup, homeId, build } = await setup(context);
  await homesWithKeys(knex, cleanup, homeId, 50);
  const { vaultKeys } = build();
  assert.deepEqual(await rowsRead(knex, "vault_home_keys", () => vaultKeys.rewrap()), { selects: 0, read: 0 });
});

test("once every key is locked under the keeper's newest version, the upkeep reads the keys again only after a rotation", async (context) => {
  const { knex, cleanup, homeId, build, owner } = await setup(context);
  const keeper = standInKeeper("copy");
  await build(keeper).account.addVaultItem(LOGIN(1), owner);
  await homesWithKeys(knex, cleanup, homeId, 50);
  const { vaultKeys } = build(keeper);
  assert.equal((await rowsRead(knex, "vault_home_keys", () => vaultKeys.relock())).selects, 1);
  assert.deepEqual(await rowsRead(knex, "vault_home_keys", () => vaultKeys.relock()), { selects: 0, read: 0 });
  keeper.rotate();
  assert.equal(await vaultKeys.relock(), 1, "the home's real key, locked again under the new version");
});

test("a key the keeper couldn't lock again is tried again at the next upkeep", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const keeper = standInKeeper("copy");
  await build(keeper).account.addVaultItem(LOGIN(1), owner);
  keeper.rotate();
  const relock = keeper.relock;
  keeper.relock = async () => {
    keeper.relock = relock;
    throw new Error("connection refused");
  };
  caughtWarnings(context);
  const { vaultKeys } = build(keeper);
  assert.equal(await vaultKeys.relock(), 0);
  assert.equal(await vaultKeys.relock(), 1);
  assert.match(await knex("vault_home_keys").where({ workspace_id: homeId }).first("locked_key").then((row) => row.locked_key), /^copy:v2:/u);
});

test("a bot signing in to a site gets back only the logins that mention it, at 5 other logins as at 500", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const { account, vaultKeys } = build();
  await account.addVaultItem({ kind: "login", data: { website: "https://accounts.example.com/login", username: "hana", password: "Mine-1" } }, owner);
  const others = async (from, count) => {
    const rows = [];
    for (let n = from; n < from + count; n += 1) {
      rows.push({ workspace_id: homeId, kind: "login", label: `site-${n}.test`, data: { website: `site-${n}.test`, username: "hana", secret: await vaultKeys.seal({ password: `Other-${n}`, notes: "" }, owner) } });
    }
    await knex("vault_items").insert(rows);
  };
  const returned = async () => {
    let rows = 0;
    const seen = (response, query) => {
      if (query.sql.startsWith("select") && query.sql.includes('from "vault_items"')) rows += response.rows?.length ?? response.length ?? 0;
    };
    knex.on("query-response", seen);
    try {
      const login = await savedLogin(account, "mail.example.com", owner);
      return [login?.password, rows];
    } finally {
      knex.off("query-response", seen);
    }
  };
  await others(0, 5);
  assert.deepEqual(await returned(), ["Mine-1", 1]);
  await others(5, 495);
  assert.deepEqual(await returned(), ["Mine-1", 1]);
});

test("an upkeep stopped at its cap goes on from there next time, so 2,000 keys nobody opens never hide the ones after them", async (context) => {
  const { knex, cleanup, homeId, build, owner } = await setup(context);
  const { item } = await build().account.addVaultItem(LOGIN(1), owner);
  // The home's own key last in order, after 2,000 keys Mercbot's keeper can't open (locked under another key).
  await knex("vault_home_keys").where({ workspace_id: homeId }).update({ id: knex.raw("id + 10000000") });
  await homesWithKeys(knex, cleanup, homeId, 2000, "local");
  caughtWarnings(context);
  const keeper = standInKeeper("copy");
  const { vaultKeys } = build(keeper);
  assert.equal(await vaultKeys.rewrap(), 0, "the first upkeep reads its 2,000 rows and stops");
  assert.equal(await vaultKeys.rewrap(), 1, "the next goes on after them");
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: homeId }).pluck("keeper"), ["copy"]);
  assert.equal((await build(keeper).account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
});

// D-15: the hour's upkeep runs on whichever web server claims it, so where the last one stopped is kept with its claim.
test("an upkeep stopped at its cap is gone on from by the next hour's, on whichever web server claims it", async (context) => {
  const { knex, cleanup, homeId, build, owner } = await setup(context);
  cleanup.after(() => knex("usage_jobs").where({ job: "vault-keys" }).del());
  const { item } = await build().account.addVaultItem(LOGIN(1), owner);
  // The home's own key last in order, after 2,000 keys Mercbot's keeper can't open (locked under another key).
  await knex("vault_home_keys").where({ workspace_id: homeId }).update({ id: knex.raw("id + 10000000") });
  await homesWithKeys(knex, cleanup, homeId, 2000, "local");
  caughtWarnings(context);
  const keeper = standInKeeper("copy");
  let at = Date.parse("2026-12-06T13:10:00Z");
  const now = () => at;
  const [first, second] = ["web-1", "web-2"].map((server) => build(keeper, { now, server }).vaultKeys);
  assert.deepEqual(await first.upkeep(), { moved: 0, relocked: 0, resealed: 0 }, "web-1's upkeep reads its 2,000 rows and stops");
  at = Date.parse("2026-12-06T14:10:00Z");
  assert.deepEqual(await second.upkeep(), { moved: 1, relocked: 0, resealed: 0 }, "web-2's, the next hour, goes on after them");
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: homeId }).pluck("keeper"), ["copy"]);
  assert.equal((await build(keeper).account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
});

test("a keeper's answer that isn't a lock is never stored: a first save is refused, and a re-lock leaves the key as it was", async (context) => {
  const { knex, homeId, build, owner } = await setup(context);
  const logged = caughtWarnings(context);
  const keeper = standInKeeper("copy");
  const lock = keeper.lock;
  keeper.lock = async () => "";
  await assert.rejects(build(keeper).account.addVaultItem(LOGIN(1), owner), { statusCode: 503, code: "account_vault_keeper_missing" });
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: homeId }).pluck("id"), [], "no key stored that nothing can open");
  keeper.lock = lock;
  const { item } = await build(keeper).account.addVaultItem(LOGIN(1), owner);
  const before = await knex("vault_home_keys").where({ workspace_id: homeId }).first("locked_key").then((row) => row.locked_key);
  keeper.rotate();
  keeper.relock = async () => "";
  assert.equal(await build(keeper).vaultKeys.relock(), 0);
  assert.equal(await knex("vault_home_keys").where({ workspace_id: homeId }).first("locked_key").then((row) => row.locked_key), before);
  assert.equal((await build(keeper).account.revealVaultItem(item.id, owner)).values.password, "Secret-1");
  assert.deepEqual(logged, [
    "The vault's key keeper failed to lock a home's key: it answered without a locked key",
    "The vault's key keeper failed to lock a home's key again: it answered without a locked key"
  ]);
});

test("a bot signing in gets only its own home's login for a site, never another home's for the same site", async (context) => {
  const { knex, cleanup, homeId, build, owner } = await setup(context);
  const { account, vaultKeys } = build();
  // A login for one site in each of two homes (the same person owns both), stored straight in the table.
  const store = async (home, options, password) => knex("vault_items").insert({
    workspace_id: home, kind: "login", label: "shop.example",
    data: { website: "shop.example", username: password, secret: await vaultKeys.seal({ password, notes: "" }, options) }
  });
  await store(homeId, owner, "Mine-1");
  const ownerId = (await knex("workspaces").where({ id: homeId }).first("owner_user_id")).owner_user_id;
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [other] = await knex("workspaces").insert({ slug: `vhk-x-${stamp}`, name: `Other ${stamp}`, owner_user_id: ownerId, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: other.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: other.id, user_id: ownerId, role_sid: "owner", status: "active" });
  const otherOwner = memberOptions({ userId: String(ownerId), homeId: String(other.id), role: "owner", permissions: MANAGES });
  await store(other.id, otherOwner, "Theirs-1");
  const logins = await account.openLogins("shop.example", owner);
  assert.deepEqual(logins.map((login) => login.password), ["Mine-1"]);
  assert.equal((await savedLogin(account, "shop.example", otherOwner)).password, "Theirs-1");
});

test("blanking a bot's reply reads the home's fingerprints and its items with none alone, at 20 other items as at 2,000", async (context) => {
  const { knex, cleanup, homeId, build, owner } = await setup(context);
  const { account } = build();
  // Other homes' fingerprints, as a deployment's table holds them: the home's own must be found among them by its index.
  const ownerId = (await knex("workspaces").where({ id: homeId }).first("owner_user_id")).owner_user_id;
  const [elsewhere] = await knex("workspaces")
    .insert({ slug: `vhk-o-${homeId}`, name: `Other ${homeId}`, owner_user_id: ownerId, is_personal: false })
    .returning("id");
  cleanup.after(() => knex("workspaces").where({ id: elsewhere.id }).del());
  await knex.raw(
    "insert into vault_fingerprints (workspace_id, length, tag, fingerprint) select ?, 8 + g % 20, g % 997, md5(g::text) from generate_series(1, 2000) g",
    [elsewhere.id]
  );
  await account.addVaultItem(LOGIN(1), owner);
  await account.addVaultItem({ kind: "secret", data: { name: "Wi-Fi", value: "Purple-Llama-9" } }, owner);
  const others = (from, count) => knex.raw(
    "insert into vault_items (workspace_id, kind, label, data) select ?, case when g % 2 = 0 then 'contact' else 'card' end, 'Other ' || g, "
      + "jsonb_build_object('fullName', 'Other ' || g) from generate_series(?::int, ?::int) g",
    [homeId, from, from + count - 1]
  );
  const reads = async () => {
    await knex.raw("analyze vault_items, vault_fingerprints");
    let blanked = null;
    const plans = await plansDuring(knex, async () => {
      blanked = (await account.vaultBlanker(owner))("Secret-1 and Purple-Llama-9");
    });
    const vault = plans.filter((plan) => /from "vault_(items|fingerprints)"/u.test(plan.sql));
    return {
      blanked,
      statements: vault.length,
      indexes: vault.flatMap((plan) => [...plan.indexes]).sort(),
      rows: vault.reduce((sum, plan) => sum + plan.rowsRead, 0)
    };
  };
  await others(1, 20);
  const few = await reads();
  await others(21, 1980);
  const many = await reads();
  assert.deepEqual([few.blanked, few.statements, few.indexes], ["••• and •••", 2, ["ix_vault_fingerprints_home", "ix_vault_items_unfingerprinted"]]);
  assert.deepEqual([many.blanked, many.statements, many.indexes, many.rows], [few.blanked, 2, few.indexes, few.rows]);
});

/**
 * `count` more homes, each with a home key of its own that `keeper` locked (its current version); answers each home's
 * key by its id. Gone with the test.
 */
async function homesLockedBy(knex, cleanup, homeId, count, keeper) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const ownerId = (await knex("workspaces").where({ id: homeId }).first("owner_user_id")).owner_user_id;
  const { rows } = await knex.raw(
    "insert into workspaces (slug, name, owner_user_id, is_personal) select ? || g, ? || g, ?, false from generate_series(1, ?) g returning id",
    [`vhk-l-${stamp}-`, `Locked ${stamp} `, ownerId, count]
  );
  cleanup.after(() => knex("workspaces").where("slug", "like", `vhk-l-${stamp}-%`).del());
  const keys = new Map(rows.map((row) => [String(row.id), randomBytes(32)]));
  const lock = keeper.lock.bind(keeper);
  const before = { ...keeper.calls };
  const locked = [];
  for (const [id, key] of keys) locked.push({ workspace_id: id, keeper: keeper.name, locked_key: await lock(id, key) });
  if (keeper.calls) Object.assign(keeper.calls, before);
  await knex("vault_home_keys").insert(locked);
  return keys;
}

/**
 * Whether a run, once the moved clock has passed its keeper's first 10-second wait, "settled" or "asked again" (began
 * another wait) first.
 */
async function afterFirstTimeout(clock, run) {
  let settled = false;
  run.then(() => (settled = true), () => (settled = true));
  await clock.passTimeout(10_000);
  while (!settled && !clock.timeouts()) await new Promise((resolve) => setImmediate(resolve));
  return settled ? "settled" : "asked again";
}

const KEEPER_DOWN = "The vault's key keeper isn't reachable (no answer in 10 s); the upkeep stops here and tries again next time.";
const KEY_WRITES = /\bupdate\s+"vault_home_keys"/iu;

test("a keeper that doesn't answer stops the move to it at its first call, said once, and the next upkeep tries again", async (context) => {
  const { knex, cleanup, env, homeId, build } = await setup(context);
  await homesLockedBy(knex, cleanup, homeId, 10, createLocalKeeper(env));
  const clock = moduleClock(context, "vaultHomeKeys.integration.test.js");
  const keeper = standInKeeper("copy");
  keeper.timesOut = true;
  const logged = caughtWarnings(context);
  const { vaultKeys } = build(keeper);
  const run = vaultKeys.rewrap();
  assert.equal(await afterFirstTimeout(clock, run), "settled");
  assert.equal(await run, 0);
  assert.deepEqual([keeper.calls.lock, keeper.calls.unlock], [1, 0]);
  assert.deepEqual(logged, [KEEPER_DOWN]);
  assert.equal(await knex("vault_home_keys").where({ keeper: "copy" }).count("* as n").first().then((row) => Number(row.n)), 0);
  keeper.timesOut = false;
  assert.equal(await vaultKeys.rewrap(), 10);
});

test("a keeper that doesn't answer stops locking keys again at its first call, said once, and the next upkeep tries again", async (context) => {
  const { knex, cleanup, homeId, build } = await setup(context);
  const keeper = standInKeeper("copy");
  await homesLockedBy(knex, cleanup, homeId, 10, keeper);
  keeper.rotate();
  const clock = moduleClock(context, "vaultHomeKeys.integration.test.js");
  keeper.timesOut = true;
  const logged = caughtWarnings(context);
  const { vaultKeys } = build(keeper);
  const run = vaultKeys.relock();
  assert.equal(await afterFirstTimeout(clock, run), "settled");
  assert.equal(await run, 0);
  assert.equal(keeper.calls.relock, 1);
  assert.deepEqual(logged, [KEEPER_DOWN]);
  keeper.timesOut = false;
  assert.equal(await vaultKeys.relock(), 10);
});

test("moving keys to the keeper in use writes each batch of 100 in one statement: 1 at 10 homes, 3 at 300", async (context) => {
  const { knex, cleanup, env, homeId, build } = await setup(context);
  const local = createLocalKeeper(env);
  const keeper = standInKeeper("copy");
  const moved = async (count) => {
    await homesLockedBy(knex, cleanup, homeId, count, local);
    const { vaultKeys } = build(keeper);
    return queriesAndAnswer(knex, () => vaultKeys.rewrap(), { matching: KEY_WRITES });
  };
  assert.deepEqual(await moved(10), { answer: 10, queries: 1 });
  assert.deepEqual(await moved(300), { answer: 300, queries: 3 });
});

test("locking keys again under the keeper's newest version writes each batch of 100 in one statement: 1 at 10 homes, 3 at 300", async (context) => {
  const { knex, cleanup, homeId, build } = await setup(context);
  const keeper = standInKeeper("copy");
  const relocked = async (count) => {
    await homesLockedBy(knex, cleanup, homeId, count, keeper);
    keeper.rotate();
    const { vaultKeys } = build(keeper);
    return queriesAndAnswer(knex, () => vaultKeys.relock(), { matching: KEY_WRITES });
  };
  assert.deepEqual(await relocked(10), { answer: 10, queries: 1 });
  assert.deepEqual(await relocked(290), { answer: 300, queries: 3 });
});

test("a keeper with batch calls is asked once per 100 keys to move or lock again, at 10 homes as at 300, and every key opens", async (context) => {
  const { knex, cleanup, env, homeId, build } = await setup(context);
  const local = createLocalKeeper(env);
  const keeper = standInKeeper("copy", { batches: true });
  const keys = new Map();
  const asked = async (count) => {
    for (const [id, key] of await homesLockedBy(knex, cleanup, homeId, count, local)) keys.set(id, key);
    const start = { ...keeper.calls };
    const { vaultKeys } = build(keeper);
    const moved = await vaultKeys.rewrap();
    keeper.rotate();
    const relocked = await vaultKeys.relock();
    const calls = Object.fromEntries(Object.entries(keeper.calls).map(([call, n]) => [call, n - start[call]]));
    return { moved, relocked, calls };
  };
  assert.deepEqual(await asked(10), {
    moved: 10, relocked: 10, calls: { lock: 0, unlock: 0, relock: 0, lockMany: 1, unlockMany: 1, relockMany: 1 }
  });
  assert.deepEqual(await asked(290), {
    moved: 290, relocked: 300, calls: { lock: 0, unlock: 0, relock: 0, lockMany: 3, unlockMany: 3, relockMany: 3 }
  });
  const stored = await knex("vault_home_keys").whereIn("workspace_id", [...keys.keys()]).select("workspace_id", "keeper", "locked_key");
  const opening = stored.filter((row) => row.keeper === "copy" && keeper.open(String(row.workspace_id), row.locked_key).equals(keys.get(String(row.workspace_id))));
  assert.equal(opening.length, 300);
});

test("two web servers' upkeeps in one hour: one locks the keys again, the other skips, and the next hour runs once more", async (context) => {
  const { knex, cleanup, homeId, build } = await setup(context);
  cleanup.after(() => knex("usage_jobs").where({ job: "vault-keys" }).del());
  const keeper = standInKeeper("copy");
  await homesLockedBy(knex, cleanup, homeId, 10, keeper);
  keeper.rotate();
  let at = Date.parse("2026-12-06T13:10:00Z");
  const now = () => at;
  const servers = [build(keeper, { now, server: "web-1" }).vaultKeys, build(keeper, { now, server: "web-2" }).vaultKeys];
  const upkeeps = async () => (await Promise.all(servers.map((server) => server.upkeep()))).map((run) => (run ? `relocked ${run.relocked}` : "skipped")).sort();
  assert.deepEqual(await upkeeps(), ["relocked 10", "skipped"]);
  assert.equal(keeper.calls.relock, 10);
  at = Date.parse("2026-12-06T13:50:00Z");
  assert.deepEqual(await upkeeps(), ["skipped", "skipped"]);
  at = Date.parse("2026-12-06T14:10:00Z");
  keeper.rotate();
  assert.deepEqual(await upkeeps(), ["relocked 10", "skipped"]);
  assert.equal(keeper.calls.relock, 20);
});

test("an unlocked home key is kept on the server five minutes, then its keeper is asked again", async (context) => {
  const { build, owner } = await setup(context);
  const keeper = standInKeeper("copy");
  await build(keeper).account.addVaultItem(LOGIN(1), owner);
  let at = Date.parse("2026-12-06T13:00:00Z");
  const { vaultKeys } = build(keeper, { now: () => at });
  const before = keeper.calls.unlock;
  const unlocks = [];
  for (const step of [0, 5 * 60 * 1000 - 1, 1]) {
    at += step;
    await vaultKeys.homeKey(owner);
    unlocks.push(keeper.calls.unlock - before);
  }
  assert.deepEqual(unlocks, [1, 1, 2], "asked at first, not again until its five minutes are over, then asked again");
});

test("a server keeps 1,000 homes' unlocked keys at most: the home asked longest ago is asked of its keeper again", async (context) => {
  const { knex, cleanup, homeId, build, owner } = await setup(context);
  const keeper = standInKeeper("copy");
  await build(keeper).account.addVaultItem(LOGIN(1), owner);
  const others = [...(await homesLockedBy(knex, cleanup, homeId, 1000, keeper)).keys()];
  const ownerId = owner.context.actor.id;
  const inHome = (id) => memberOptions({ userId: String(ownerId), homeId: id, role: "owner", permissions: MANAGES });
  const { vaultKeys } = build(keeper);
  await vaultKeys.homeKey(owner);
  for (const id of others) await vaultKeys.homeKey(inHome(id));
  assert.equal(keeper.calls.unlock, 1001);
  await vaultKeys.homeKey(owner);
  assert.equal(keeper.calls.unlock, 1002, "the first home's key, kept longest, was let go for the 1,001st");
  await vaultKeys.homeKey(inHome(others.at(-1)));
  assert.equal(keeper.calls.unlock, 1002, "the last home's key is still kept");
});

test("a home key locked by a keeper this server doesn't have answers the Vault's 503, and no keeper here is asked", async (context) => {
  const { build, owner } = await setup(context);
  const { item } = await build(standInKeeper("copy")).account.addVaultItem(LOGIN(1), owner);
  const logged = caughtWarnings(context);
  const other = standInKeeper("other");
  const refusal = {
    statusCode: 503,
    code: "account_vault_keeper_missing",
    message: "The vault's key keeper isn't reachable right now. Try again in a moment."
  };
  await assert.rejects(build().account.revealVaultItem(item.id, owner), refusal, "Mercbot's own keeper in use");
  await assert.rejects(build(other).account.revealVaultItem(item.id, owner), refusal, "another copy's keeper in use");
  assert.deepEqual([other.calls.unlock, logged], [0, []], "neither keeper here was asked to open a key it didn't lock");
});

test("the upkeep deletes its claims older than a day as it starts, and keeps the day's", async (context) => {
  const { knex, cleanup, build } = await setup(context);
  cleanup.after(() => knex("usage_jobs").where({ job: "vault-keys" }).del());
  const at = Date.parse("2026-12-07T09:30:00Z");
  await knex("usage_jobs").insert([
    { job: "vault-keys", period: "2026120608", state: "running", server: "web-2", claimed_at: "2026-12-06T08:00:00Z" },
    { job: "vault-keys", period: "2026120610", state: "running", server: "web-2", claimed_at: "2026-12-06T10:00:00Z" }
  ]);
  const { vaultKeys } = build(null, { now: () => at, server: "web-1" });
  assert.deepEqual(await vaultKeys.upkeep(), { moved: 0, relocked: 0, resealed: 0 }, "the upkeep claimed its hour, with nothing to do");
  assert.deepEqual(
    await knex("usage_jobs").where({ job: "vault-keys" }).orderBy("period").select("period", "server"),
    [{ period: "2026120610", server: "web-2" }, { period: "2026120709", server: "web-1" }]
  );
});

test("an upkeep whose move to the keeper in use fails stops there: no key is locked again and no old value sealed again", async (context) => {
  const { knex, cleanup, env, homeId, build } = await setup(context);
  cleanup.after(() => knex("usage_jobs").where({ job: "vault-keys" }).del());
  const keeper = standInKeeper("copy", { batches: true });
  await homesLockedBy(knex, cleanup, homeId, 10, createLocalKeeper(env));
  await homesLockedBy(knex, cleanup, homeId, 10, keeper);
  keeper.rotate();
  const [old] = await knex("vault_items").insert({
    workspace_id: homeId, kind: "login", label: "old.example",
    data: { website: "old.example", username: "hana", secret: seal({ password: "Old-1", notes: "" }, Buffer.from(env.MERCBOT_VAULT_KEY, "base64")) }
  }).returning("id");
  keeper.lockMany = async () => {
    throw new Error("connection refused");
  };
  const logged = caughtWarnings(context);
  const { vaultKeys } = build(keeper, { now: () => Date.parse("2026-12-07T15:10:00Z"), server: "web-1" });
  assert.deepEqual(await vaultKeys.upkeep(), { moved: 0, relocked: 0, resealed: 0 });
  assert.deepEqual([keeper.calls.relock, keeper.calls.relockMany], [0, 0]);
  assert.equal((await knex("vault_items").where({ id: old.id }).first("data")).data.secret.v, 1);
  assert.deepEqual(logged, ["The vault's key keeper isn't reachable (connection refused); the upkeep stops here and tries again next time."]);
});

test("a keeper's batch call answering another number of keys than it was asked stops the upkeep, and no key moves", async (context) => {
  const { knex, cleanup, env, homeId, build } = await setup(context);
  const keeper = standInKeeper("copy", { batches: true });
  await homesLockedBy(knex, cleanup, homeId, 10, createLocalKeeper(env));
  const lockMany = keeper.lockMany;
  keeper.lockMany = async (entries) => (await lockMany(entries)).slice(1);
  const logged = caughtWarnings(context);
  const { vaultKeys } = build(keeper);
  assert.equal(await vaultKeys.rewrap(), 0);
  assert.equal(await knex("vault_home_keys").where({ keeper: "copy" }).count("* as n").first().then((row) => Number(row.n)), 0);
  assert.deepEqual(logged, ["The vault's key keeper isn't reachable (its lockMany answered 9 answers for 10 keys); the upkeep stops here and tries again next time."]);
});
