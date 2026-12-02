import { createKnexMigrationConfigFromApp } from "@jskit-ai/database-runtime/server/knexMigrationConfig";
import { loadEnvFile } from "./server/lib/envFile.js";

loadEnvFile();

export default await createKnexMigrationConfigFromApp({ client: "pg", environment: process.env });

// The schema of JSKIT's test snapshot, which every test database is restored from (`jskit test --databases`, the
// browser tests' databases, `jskit migration-history`): the migrations, then the three test users every database test
// expects (tests/support/testUsers.mjs). The seed is imported only when a snapshot is built, so nothing else that reads
// this file loads test code. Changing either file takes a new snapshot.
export const testDatabaseSchema = {
  files: ["knexfile.js", "tests/support/testUsers.mjs"],
  async build(knex) {
    await knex.migrate.latest();
    const { seedTestUsers } = await import("./tests/support/testUsers.mjs");
    await seedTestUsers(knex);
  }
};
