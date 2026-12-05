import assert from "node:assert/strict";
import test from "node:test";
import { createAppMessages } from "../../packages/bots/src/server/appMessages.js";
import { memberOptions, startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring, rowsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Whom an app's notice may reach (D-137), as the bots' records read the home's memberships on the disposable test
// database: "owners" is the home's owners and admins, and a notice to a person goes only to a member now; someone whose
// membership was taken away, or who is in another home only, is neither. appMessages.test.js has the notices themselves.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/**
 * A home of `people` ([name, role, status]) and another home of Sam's alone; their ids by name, and the home's id. With
 * `members`, that many more active members beside them, each a "member", named Member 1 on.
 */
async function twoHomes(knex, cleanup, people, { members = 0 } = {}) {
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  people = [...people, ...Array.from({ length: members }, (_, index) => [`Member${index + 1}`, "member", "active"])];
  const names = [...people.map(([name]) => name), "Sam"];
  const rows = await knex("users").insert(names.map((name) => ({
    auth_provider: "test",
    auth_provider_user_sid: `${name}-${stamp}`,
    email: `${name.toLowerCase()}-${stamp}@example.com`,
    username: `${name.toLowerCase()}${stamp}`,
    display_name: name
  }))).returning("id");
  const ids = Object.fromEntries(names.map((name, index) => [name, String(rows[index].id)]));
  const [home, other] = await knex("workspaces").insert([
    { slug: `audience-${stamp}`, name: "Audience test", owner_user_id: ids.Pat, is_personal: false },
    { slug: `audience-other-${stamp}`, name: "Sam's home", owner_user_id: ids.Sam, is_personal: false }
  ]).returning("id");
  await knex("workspace_memberships").insert([
    ...people.map(([name, role, status]) => ({ workspace_id: home.id, user_id: ids[name], role_sid: role, status })),
    { workspace_id: other.id, user_id: ids.Sam, role_sid: "owner", status: "active" }
  ]);
  cleanup.after(async () => {
    await knex("workspaces").whereIn("id", [home.id, other.id]).del();
    await knex("users").whereIn("id", Object.values(ids)).del();
  });
  return { ids, homeId: String(home.id) };
}

test("an app's notice to owners reaches the home's owners and admins, and one to a person only its members now", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const { ids, homeId } = await twoHomes(knex, cleanup, [
    ["Pat", "owner", "active"],
    ["Lee", "admin", "active"],
    ["Kim", "member", "active"],
    ["Ray", "admin", "revoked"]
  ]);
  const messages = createAppMessages({ records, integrations: {}, env: { APP_ENV: "test" }, systemContext: () => ({}) });
  const call = memberOptions({ userId: ids.Kim, homeId });
  const sorted = async (list) => (await list).map(String).sort();

  assert.deepEqual(await sorted(messages.managers(call)), [ids.Pat, ids.Lee].sort());
  assert.deepEqual(await sorted(messages.members(call)), [ids.Pat, ids.Lee, ids.Kim].sort());
});

test("an app's notice to owners reads the home's owners and admins alone: the same rows at a home of 1,000 members as at one of 4", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const messages = createAppMessages({ records, integrations: {}, env: { APP_ENV: "test" }, systemContext: () => ({}) });
  const people = [["Pat", "owner", "active"], ["Lee", "admin", "active"], ["Kim", "member", "active"], ["Ray", "admin", "revoked"]];
  /** The managers of a home of `people` and `members` more, the statements reading them and every row those answered. */
  async function managersRead(members) {
    const { ids, homeId } = await twoHomes(knex, cleanup, people, { members });
    const call = memberOptions({ userId: ids.Kim, homeId });
    let read = null;
    const queries = await queriesDuring(knex, async () => {
      read = await rowsDuring(knex, () => messages.managers(call));
    });
    return { managers: read.answer.map(String).sort(), expected: [ids.Pat, ids.Lee].sort(), queries, rows: read.rows.length };
  }

  const few = await managersRead(0);
  const many = await managersRead(996);
  assert.deepEqual(few.managers, few.expected);
  assert.deepEqual(many.managers, many.expected);
  // One statement answering the two managers, whatever the home's size.
  assert.deepEqual(
    { few: { queries: few.queries, rows: few.rows }, many: { queries: many.queries, rows: many.rows } },
    { few: { queries: 1, rows: 2 }, many: { queries: 1, rows: 2 } }
  );
});
