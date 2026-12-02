// The people every test database starts with: the database tests use the first few as the person, a colleague and an
// outsider. JSKIT's test snapshot holds them (knexfile.js's testDatabaseSchema builds it: the migrations, then this
// seed), so each file's copy, restored from the snapshot, has them without a write of its own.

const TEST_USERS = 3;

/**
 * Adds the test users a database lacks; existing users count.
 * @param {import("knex").Knex} knex
 * @returns {Promise<number>} how many users the database holds, at least TEST_USERS
 */
export async function seedTestUsers(knex) {
  const have = Number((await knex("users").count("* as n").first()).n);
  for (let index = have + 1; index <= TEST_USERS; index += 1) {
    await knex("users").insert({
      auth_provider: "test", auth_provider_user_sid: `test-user-${index}`,
      email: `test-user-${index}@example.com`, username: `testuser${index}`, display_name: `Test User ${index}`
    });
  }
  return Math.max(have, TEST_USERS);
}
