import assert from "node:assert/strict";
import test from "node:test";
import { createKnexMigrationConfig } from "@jskit-ai/database-runtime/server/knexMigrationConfig";
// The runtime's own database (DatabaseProvider's).
import { createDatabase } from "@jskit-ai/database-runtime/server/database";

// Each server keeps its own pool of PostgreSQL connections (D-15: several servers behind a proxy), so how many it keeps
// is a setting: DB_POOL_MIN (default 2, kept open while idle, so reads a request starts together after a quiet spell
// go together, D-15) and DB_POOL_MAX (default 10), read as the server starts
// (JSKIT's database runtime, since 0.2.155). A value that isn't one stops the start, saying which and why. No
// database is opened: the settings are read before anything connects, and this process may open none.

// A connection's settings, with this file's own test-database guard naming the made-up database, so the runtime's
// guard lets the settings be built (nothing connects).
const SETTINGS = Object.freeze({
  DB_CLIENT: "pg",
  DB_HOST: "127.0.0.1",
  DB_PORT: "5432",
  DB_NAME: "pool_settings_only",
  DB_USER: "nobody",
  DB_PASSWORD: "",
  JSKIT_TEST_DATABASE_GUARD: JSON.stringify({ databases: ["pool_settings_only"] })
});
const poolOf = (environment) => createKnexMigrationConfig({ client: "pg", environment: { ...SETTINGS, ...environment } }).pool;

test("a server keeps 2 connections open while idle and at most 10 when DB_POOL_MIN and DB_POOL_MAX aren't set", async () => {
  const pool = poolOf({});
  assert.deepEqual([pool.min, pool.max], [2, 10]);
  // Each new connection is set to UTC before the pool hands it out: what it sends a stand-in connection.
  const sent = [];
  const connection = { query: (sql, done) => (sent.push(sql), done(null)) };
  const handed = await new Promise((resolve, reject) => pool.afterCreate(connection, (error, made) => (error ? reject(error) : resolve(made))));
  assert.deepEqual(sent, ["SET TIME ZONE 'UTC'"], "each connection still starts in UTC");
  assert.equal(handed, connection);
});

test("a DB_POOL_MAX of 1 alone keeps its one connection open while idle", () => {
  const pool = poolOf({ DB_POOL_MAX: "1" });
  assert.deepEqual([pool.min, pool.max], [1, 1]);
});

test("DB_POOL_MIN and DB_POOL_MAX set the pool of the server and of its migrations", async () => {
  const pool = poolOf({ DB_POOL_MIN: "2", DB_POOL_MAX: "4" });
  assert.deepEqual([pool.min, pool.max], [2, 4]);
  const { knex } = createDatabase({ driver: { DIALECT_ID: "pg" }, env: { ...SETTINGS, DB_POOL_MIN: "0", DB_POOL_MAX: "3" } });
  try {
    assert.deepEqual([knex.client.config.pool.min, knex.client.config.pool.max], [0, 3]);
  } finally {
    await knex.destroy();
  }
});

test("a DB_POOL_MIN or DB_POOL_MAX that isn't a whole number stops the start, naming it", () => {
  assert.throws(() => poolOf({ DB_POOL_MIN: "ten" }), { message: 'DB_POOL_MIN must be a whole number of connections, 0 or more; it is "ten".' });
  assert.throws(() => poolOf({ DB_POOL_MIN: "-1" }), { message: 'DB_POOL_MIN must be a whole number of connections, 0 or more; it is "-1".' });
  assert.throws(() => poolOf({ DB_POOL_MAX: "2.5" }), { message: 'DB_POOL_MAX must be a whole number of connections, 1 or more; it is "2.5".' });
  assert.throws(() => poolOf({ DB_POOL_MAX: "0" }), { message: 'DB_POOL_MAX must be a whole number of connections, 1 or more; it is "0".' });
  assert.throws(
    () => createDatabase({ driver: { DIALECT_ID: "pg" }, env: { ...SETTINGS, DB_POOL_MAX: "many" } }),
    { message: 'DB_POOL_MAX must be a whole number of connections, 1 or more; it is "many".' },
    "the server's own database"
  );
});

test("a DB_POOL_MIN more than DB_POOL_MAX stops the start", () => {
  assert.throws(() => poolOf({ DB_POOL_MIN: "5", DB_POOL_MAX: "2" }), {
    message: "DB_POOL_MIN (5) is more than DB_POOL_MAX (2): a server can't keep more connections open than it may have."
  });
  assert.throws(() => poolOf({ DB_POOL_MIN: "11" }), {
    message: "DB_POOL_MIN (11) is more than DB_POOL_MAX (10): a server can't keep more connections open than it may have."
  }, "against DB_POOL_MAX's default");
});
