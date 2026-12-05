// The disposable test databases. The node suites' files run on JSKIT's (`jskit test --databases`, JSKIT database layer
// guide, "Integration test databases"): each file's own copy of TEST_DB_NAME, restored from JSKIT's stored snapshot,
// which holds the migrations' schema and the three test users (knexfile.js's testDatabaseSchema, testUsers.mjs), as
// DB_NAME and TEST_DB_NAME; connectTestDatabase() opens it, and connectToAnotherDatabase() claims a second copy. The
// browser suite's are JSKIT's too (tests/support/browserTestServers.mjs), and so is `npm run check:templates`'s.
import { existsSync } from "node:fs";
import path from "node:path";
import knexLib from "knex";
import { claimTestDatabaseCopy } from "@jskit-ai/database-runtime/server/testDatabases";
// The horizon the watches read through their handles (changeHorizon), which the package doesn't export on its own.
import { changeHorizonScopeOf, readChangeHorizon } from "../../node_modules/@jskit-ai/resource-runtime/src/server/changeHorizon.js";
import { testServerEnv } from "./testEnv.mjs";
import {
  createKnexMigrationConfig,
  discoverPackageMigrationDirectories
} from "@jskit-ai/database-runtime/server/knexMigrationConfig";
import { seedTestUsers } from "./testUsers.mjs";

export { seedTestUsers };

/**
 * The installed packages' migration directories. A node test run finds them once (its global setup,
 * nodeRun.mjs), and hands them to its files in
 * MERCBOT_TEST_PACKAGE_MIGRATIONS: finding them reads every installed package (about 0.7 s a process
 * on a busy machine).
 */
async function packageMigrationDirectories() {
  const handed = process.env.MERCBOT_TEST_PACKAGE_MIGRATIONS;
  return handed ? JSON.parse(handed) : discoverPackageMigrationDirectories();
}

/**
 * The Knex configuration of the database `environment` names with the app's migrations and its packages', as the app's
 * own (knexfile.js) has them: a package's constraints/ directory runs after the app's migrations (the websites
 * package's tables name bots).
 * @param {Record<string, unknown>} environment
 * @param {string[]} packages the packages' migration directories
 */
function migrationConfig(environment, packages) {
  const packageConstraintDirectories = packages.map((directory) => path.join(directory, "constraints")).filter((directory) => existsSync(directory));
  return createKnexMigrationConfig({ client: "pg", environment, packageMigrationDirectories: packages, packageConstraintDirectories });
}

/**
 * The Knex configuration of the test database, with the app's and its packages' migrations. Every
 * test that connects goes through here, so it refuses unless DB_NAME names TEST_DB_NAME: a file run
 * with the development .env (DB_NAME the development database) would migrate it and write test
 * people, homes and bots there. `jskit test --databases` sets both to the file's own copy.
 */
export async function testDatabaseConfig() {
  const testDatabase = testDatabaseName(process.env);
  if (process.env.DB_NAME !== testDatabase) {
    throw new Error(`DB_NAME (${process.env.DB_NAME || "unset"}) must be TEST_DB_NAME (${testDatabase}), a disposable test database: run the file with npm test -- <file>, which gives it its own copy.`);
  }
  return migrationConfig(process.env, await packageMigrationDirectories());
}

/**
 * A new Knex connection to the test database; the caller destroys it. In a test run the database is
 * the file's own copy, restored from JSKIT's snapshot of the current migrations, so tests don't
 * migrate it again (13 statements and a read of every migration folder each time).
 */
export async function connectTestDatabase() {
  return knexLib(await testDatabaseConfig());
}

/**
 * A connection to another database of the test server than the file's own: a second copy of the run's snapshot, which
 * no other test holds (JSKIT's claimTestDatabaseCopy), dropped when the test ends. A test opens a transaction there to
 * show what another database's transactions do to this one's (they hold back none of its watches).
 * @param {import("node:test").TestContext} context the test's, whose teardown destroys the connection and drops the copy
 * @returns {Promise<import("knex").Knex>}
 */
export async function connectToAnotherDatabase(context) {
  const { knex } = await claimTestDatabaseCopy(context, { environment: process.env });
  return knex;
}

/**
 * Waits until every transaction begun before this call has ended in this database. Watches read changes up to the
 * database's change horizon (JSKIT's changeHorizon, patched: patches/README.md, D-210), below which every transaction
 * that could write this database had finished; another database's transactions don't hold it back. While a test's own
 * transaction, or a server's, is still open here, it does: a test waits for this before it saves or resumes a watch,
 * whose cursor starts at the horizon, and before a drain that must see its changes. It reads the horizon as the watches
 * do. Its bound is coarse: a transaction open for a minute is clearly broken.
 * @param {import("knex").Knex} knex
 */
export async function earlierTransactionsEnded(knex) {
  const boundMs = 60_000;
  const { xid } = (await knex.raw("select pg_current_xact_id()::text as xid")).rows[0];
  const deadline = Date.now() + boundMs;
  // In the scope the servers and features a test starts read it (testServerEnv's DB_CHANGE_HORIZON, "database"): with
  // none, readChangeHorizon takes "server", which waits on every database's open transactions.
  const scope = changeHorizonScopeOf(testServerEnv());
  while (BigInt(await readChangeHorizon("earlierTransactionsEnded", knex, scope)) <= BigInt(xid)) {
    if (Date.now() > deadline) throw new Error(`A transaction begun here before ${xid} is still open after ${boundMs / 1000} s.`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** TEST_DB_NAME, required. */
function testDatabaseName(environment) {
  const name = String(environment.TEST_DB_NAME || "").trim();
  if (!name) throw new Error("TEST_DB_NAME must name a disposable test database.");
  return name;
}
