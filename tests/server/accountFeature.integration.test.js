import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { startTestFeatures } from "@jskit-ai/resource-runtime/test";
import { UsersExtensionsProvider } from "@jskit-ai/users-core/server/UsersExtensionsProvider";
import { UsersIdentityProvider } from "@jskit-ai/users-core/server/UsersIdentityProvider";
import { WorkspaceRecordsFeature } from "@jskit-ai/workspaces-core/test/WorkspaceRecordsFeature";
import { AccountFeature } from "../../packages/account/src/server/AccountFeature.js";
import { keepingErrors } from "../../packages/account/src/server/meter.js";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { BotRecordsFeature } from "../../packages/bots/src/server/records/BotRecordsFeature.js";
import { memberOptions } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { startFakeOpenBao } from "../support/fakeOpenBao.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The account feature as the server starts it (AccountFeature.js), on the test's database: its hourly upkeep, which
// every web server runs once it listens and then every hour (D-15), keeping the usage tables and the homes' Vault keys
// (D-264), a failure said in the log and tried again the next hour, and stopped with the feature's sweeps; and the parts
// a copy built on Mercbot may provide in place of Mercbot's own: its key keeper, its usage recorder and its log of the
// AI providers' failures. The hour passes on a clock the test moves (moduleClock).

const UPKEEP_MS = 60 * 60 * 1000;
const MANAGES = ["workspace.settings.update"];
const LOGIN = { kind: "login", data: { website: "shop.example", username: "hana", password: "Secret-1" } };

/**
 * The account feature started beside the features it requires, stopped with the test: its account, meter and sweeps,
 * and `listen()`, which runs what it set to run once the server listens. `env` is what the test sets on a test server's
 * environment; `optional`, the parts a copy provides, by capability; `database`, what the usage tables' upkeep reaches.
 */
async function startAccount(knex, cleanup, { env = {}, optional = {}, database = { knex } } = {}) {
  const hooks = [];
  const { capabilities } = await startTestFeatures({
    knex,
    features: [BotRecordsFeature, WorkspaceRecordsFeature, UsersIdentityProvider, UsersExtensionsProvider, AccountFeature],
    requires: { account: "mercbot.account", meter: "mercbot.meter", sweeps: "mercbot.account.sweeps" },
    inputs: {
      "runtime.env": testServerEnv(env),
      "runtime.http": { router: { register() {} } },
      "runtime.uploads": {},
      "runtime.database": database,
      "runtime.fastify": { addHook: (name, hook) => hooks.push([name, hook]), register() {}, log: { warn() {} } },
      ...optional
    }
  }).then((started) => {
    cleanup.after(started.stop);
    return started;
  });
  const listen = async () => {
    for (const [name, hook] of hooks) if (name === "onListen") await hook();
  };
  return { ...capabilities, listen };
}

/** The database as the usage tables' upkeep reaches it, refusing it as a database that's away would: each try counted. */
function refusingDatabase() {
  const tries = [];
  return {
    tries,
    database: {
      knex: {
        raw(sql) {
          tries.push(String(sql));
          return Promise.reject(new Error("the database is away"));
        }
      }
    }
  };
}

/** A copy's key keeper: it locks a key with its home bound in, and counts each time it's asked for its key's version. */
function copyKeeper({ awake = true } = {}) {
  const keeper = {
    name: "copy",
    asked: 0,
    async currentPrefix() {
      keeper.asked += 1;
      if (!awake) throw new Error("the key service is asleep");
      return "copy:v1:";
    },
    async lock(homeId, key) {
      if (!awake) throw new Error("connection refused");
      return `copy:v1:${homeId}:${key.toString("base64")}`;
    },
    async unlock(homeId, locked) {
      const [, , home, key] = locked.split(":");
      if (home !== String(homeId)) throw new Error("not this home's key");
      return Buffer.from(key, "base64");
    },
    async relock(_homeId, locked) {
      return locked;
    }
  };
  return keeper;
}

/** What the code under test warns, each line's words (an error by its message), kept off the run's output. */
function caughtWarnings(context) {
  const logged = [];
  const warn = console.warn;
  console.warn = (...args) => logged.push(args.map((part) => (part instanceof Error ? part.message : String(part))).join(" "));
  context.after(() => {
    console.warn = warn;
  });
  return logged;
}

/** Waits a turn of the event loop at a time until `done()`, failing in words after 5 seconds, which only a hang takes. */
async function until(done, what) {
  const end = Date.now() + 5000;
  while (!done()) {
    if (Date.now() > end) assert.fail(`Never ${what}.`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** A home of its own with its owner: the owner's call options there. */
async function homeOf(knex, cleanup) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `af-${stamp}`, email: `af-${stamp}@example.com`, username: `af${stamp}`, display_name: "Hana" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `af-${stamp}`, name: `Account ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" });
  return { homeId: String(home.id), owner: memberOptions({ userId: String(owner.id), homeId: String(home.id), role: "owner", permissions: MANAGES }) };
}

// One connection for the file, closed after every test's own cleanup has run. Each test starts the account feature as
// its server would, with the settings and parts it gives, so the feature isn't shared.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());

/** The test database, and the test's cleanups, newest first: its upkeep's claims go once it ends. */
async function database(context) {
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex("usage_jobs").where({ job: "vault-keys" }).del());
  return { knex, cleanup };
}

const KEEPER_ASLEEP = "The vault's key keeper isn't reachable (the key service is asleep); the upkeep stops here and tries again next time.";
const TABLES_FAILED = "Keeping the usage tables failed; the next sweep tries again. the database is away";

test("a web server runs the upkeep once it listens and then every hour, the usage tables and the Vault's keys, until its sweeps stop", async (context) => {
  const { knex, cleanup } = await database(context);
  const clock = moduleClock(context, ["AccountFeature.js", "vaultKeys.js"], { dates: true });
  const logged = caughtWarnings(context);
  const { tries, database: refusing } = refusingDatabase();
  const keeper = copyKeeper({ awake: false });
  const { sweeps, listen } = await startAccount(knex, cleanup, { database: refusing, optional: { "mercbot.vault-keeper": keeper } });
  // Each run ends by saying both halves stopped: the usage tables' database is away, and so is the keeper.
  const runs = () => [tries.length, keeper.asked];
  assert.deepEqual(runs(), [0, 0], "nothing before the server listens");
  await listen();
  await until(() => logged.length === 2, "ran at once");
  assert.deepEqual(runs(), [1, 1]);
  await clock.advance(UPKEEP_MS - 1);
  assert.deepEqual(runs(), [1, 1], "not again within the hour");
  await clock.advance(1);
  await until(() => logged.length === 4, "ran again after an hour");
  assert.deepEqual(runs(), [2, 2]);
  assert.deepEqual(logged.toSorted(), [TABLES_FAILED, TABLES_FAILED, KEEPER_ASLEEP, KEEPER_ASLEEP]);
  sweeps.stop();
  assert.equal(clock.pending.size, 0, "its hourly timer is gone");
  await clock.advance(3 * UPKEEP_MS);
  assert.deepEqual(runs(), [2, 2], "never again once stopped");
});

test("a failed upkeep is said in the log, each half in its own words, and tried again the next hour", async (context) => {
  const { knex, cleanup } = await database(context);
  const clock = moduleClock(context, ["AccountFeature.js", "vaultKeys.js"], { dates: true });
  const logged = caughtWarnings(context);
  const vault = randomBytes(32);
  // A value sealed before home keys, in a home with no key yet: the upkeep seals it again under a key the keeper locks.
  const { homeId } = await homeOf(knex, cleanup);
  await knex("vault_items").insert({
    workspace_id: homeId, kind: "login", label: "old.example",
    data: { website: "old.example", username: "hana", secret: seal({ password: "Old-1", notes: "" }, vault) }
  });
  const { database: refusing } = refusingDatabase();
  const keeper = copyKeeper();
  keeper.lock = async () => {
    throw new Error("connection refused");
  };
  const { listen } = await startAccount(knex, cleanup, {
    env: { MERCBOT_VAULT_KEY: vault.toString("base64") },
    database: refusing,
    optional: { "mercbot.vault-keeper": keeper }
  });
  const run = [
    "Keeping the usage tables failed; the next sweep tries again. the database is away",
    "Moving the Vault's keys failed; the next sweep tries again. The vault's key keeper isn't reachable right now. Try again in a moment.",
    "The vault's key keeper failed to lock a home's key: connection refused"
  ];
  await listen();
  await until(() => logged.length === 3, "said the first run's failures");
  assert.deepEqual(logged.toSorted(), run);
  await clock.advance(UPKEEP_MS);
  await until(() => logged.length === 6, "said the next hour's failures");
  assert.deepEqual(logged.slice(3).toSorted(), run);
});

test("a computers server leaves the upkeep to the web servers: none when it listens, and no hourly timer", async (context) => {
  const { knex, cleanup } = await database(context);
  const clock = moduleClock(context, ["AccountFeature.js", "vaultKeys.js"], { dates: true });
  const { tries, database: refusing } = refusingDatabase();
  const keeper = copyKeeper();
  const { listen } = await startAccount(knex, cleanup, {
    env: { MERCBOT_SERVER_ROLE: "computers" },
    database: refusing,
    optional: { "mercbot.vault-keeper": keeper }
  });
  await listen();
  await clock.advance(2 * UPKEEP_MS);
  assert.deepEqual([tries.length, keeper.asked, clock.made.length], [0, 0, 0]);
});

test("a copy's own key keeper locks its homes' Vault keys; without one, Mercbot's own keeper does", async (context) => {
  const { knex, cleanup } = await database(context);
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const keeperOf = (homeId) => knex("vault_home_keys").where({ workspace_id: homeId }).pluck("keeper");
  const withKeeper = await homeOf(knex, cleanup);
  const copy = await startAccount(knex, cleanup, { env, optional: { "mercbot.vault-keeper": copyKeeper() } });
  await copy.account.addVaultItem(LOGIN, withKeeper.owner);
  assert.deepEqual(await keeperOf(withKeeper.homeId), ["copy"]);
  const without = await homeOf(knex, cleanup);
  const own = await startAccount(knex, cleanup, { env });
  await own.account.addVaultItem(LOGIN, without.owner);
  assert.deepEqual(await keeperOf(without.homeId), ["local"]);
});

test("given OpenBao's five settings, OpenBao's keeper locks homes' Vault keys; a copy's own keeper still comes first", async (context) => {
  const { knex, cleanup } = await database(context);
  const bao = await startFakeOpenBao({ roleId: "role-1", secretId: "secret-1", transitMount: "transit", keyName: "homes" });
  cleanup.after(() => bao.close());
  const env = {
    MERCBOT_VAULT_KEY: randomBytes(32).toString("base64"),
    MERCBOT_OPENBAO_URL: bao.url,
    MERCBOT_OPENBAO_ROLE_ID: "role-1",
    MERCBOT_OPENBAO_SECRET_ID: "secret-1",
    MERCBOT_OPENBAO_TRANSIT_MOUNT: "transit",
    MERCBOT_OPENBAO_TRANSIT_KEY: "homes"
  };
  const keeperOf = (homeId) => knex("vault_home_keys").where({ workspace_id: homeId }).pluck("keeper");
  const onBao = await homeOf(knex, cleanup);
  const own = await startAccount(knex, cleanup, { env });
  await own.account.addVaultItem(LOGIN, onBao.owner);
  assert.deepEqual(await keeperOf(onBao.homeId), ["openbao"]);
  assert.equal(bao.calls.encrypt, 1);
  const withKeeper = await homeOf(knex, cleanup);
  const copy = await startAccount(knex, cleanup, { env, optional: { "mercbot.vault-keeper": copyKeeper() } });
  await copy.account.addVaultItem(LOGIN, withKeeper.owner);
  assert.deepEqual(await keeperOf(withKeeper.homeId), ["copy"]);
  assert.equal(bao.calls.encrypt, 1);
});

test("a copy's own usage recorder records what work uses and answers what was spent, in place of Mercbot's own", async (context) => {
  const { knex, cleanup } = await database(context);
  const heard = [];
  const recorder = {
    async startComputation(who) {
      heard.push(["start", who]);
      return "ticket-1";
    },
    async renewComputation(ticket) {
      heard.push(["renew", ticket]);
      return true;
    },
    async finishComputation(ticket, seconds) {
      heard.push(["finish", ticket, seconds]);
    },
    async spentSince() {
      return 4200;
    },
    pausedMessage: () => "Paused by the copy.",
    async estimateNano() {
      return 7;
    },
    spending: {
      async tasks() {
        return [{ kind: "routine", id: "3", runs: 2, calls: 5, spentNano: 900 }];
      }
    },
    archivedColumns: []
  };
  const { meter } = await startAccount(knex, cleanup, { optional: { "mercbot.usage-recorder": recorder } });
  const block = await meter.track({ workspaceId: "5", botId: "6", userId: "7" }, () => meter.startComputation({}));
  await block.settle(30);
  assert.deepEqual(heard, [["start", { workspaceId: "5", botId: "6", userId: "7" }], ["finish", "ticket-1", 30]]);
  assert.deepEqual(
    [await meter.spentSince("5", new Date()), meter.pausedMessage(), await meter.estimateNano(), await meter.taskCosts("5", { userId: "7", manages: true })],
    [4200, "Paused by the copy.", 7, [{ kind: "routine", id: "3", runs: 2, calls: 5, spentNano: 900 }]]
  );
});

test("an AI provider's failure goes to a copy's own failure log when it has one, else to the server log", async (context) => {
  const { knex, cleanup } = await database(context);
  const logged = caughtWarnings(context);
  const overloaded = keepingErrors(
    async () => new Response(JSON.stringify({ error: { message: "Overloaded right now." } }), { status: 529 }),
    { kind: "premium", provider: "anthropic", secret: "sk-test" }
  );
  const kept = [];
  const copy = await startAccount(knex, cleanup, { optional: { "mercbot.provider-failures": { record: async (failure) => kept.push(failure) } } });
  await copy.meter.track({ workspaceId: "5" }, () => overloaded("https://api.example.test/v1/messages"));
  await until(() => kept.length === 1, "kept the failure in the copy's log");
  assert.deepEqual(kept, [{ kind: "premium", provider: "anthropic", status: 529, message: "Overloaded right now." }]);
  assert.deepEqual(logged, [], "nothing in the server log");
  const own = await startAccount(knex, cleanup);
  await own.meter.track({ workspaceId: "5" }, () => overloaded("https://api.example.test/v1/messages"));
  await until(() => logged.length === 1, "said the failure in the server log");
  assert.deepEqual(logged, ["The premium AI's provider anthropic failed with 529: Overloaded right now."]);
  assert.equal(kept.length, 1);
});
