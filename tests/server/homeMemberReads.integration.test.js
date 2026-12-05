import assert from "node:assert/strict";
import test from "node:test";
import { memberOptions, startBotRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring, rowsDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// What the bots' records read of a home's memberships, on the disposable test database: who can open a chat (D-112,
// chatRepository.js chatReaders, read on every bot tool call from a chat and on each watch), someone's role in the home
// and whether they're in it. Each reads the memberships it answers, never every member of the home with their profiles.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const PEOPLE = Object.freeze([["Pat", "owner", "active"], ["Lee", "admin", "active"], ["Kim", "member", "active"], ["Ray", "admin", "revoked"]]);

/**
 * A home of PEOPLE and `members` more active members ("Member1" on, each a "member"), and another home of Sam's alone;
 * their ids by name, and the home's id. All of it goes when the test ends.
 */
async function homeOf(knex, cleanup, { members = 0 } = {}) {
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const people = [...PEOPLE, ...Array.from({ length: members }, (_, index) => [`Member${index + 1}`, "member", "active"])];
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
    { slug: `member-reads-${stamp}`, name: "Member reads", owner_user_id: ids.Pat, is_personal: false },
    { slug: `member-reads-other-${stamp}`, name: "Sam's home", owner_user_id: ids.Sam, is_personal: false }
  ]).returning("id");
  await knex("workspace_memberships").insert([
    ...people.map(([name, role, status]) => ({ workspace_id: home.id, user_id: ids[name], role_sid: role, status })),
    { workspace_id: other.id, user_id: ids.Sam, role_sid: "owner", status: "active" }
  ]);
  cleanup.after(async () => {
    await knex("conversations").whereIn("workspace_id", [home.id, other.id]).del();
    await knex("workspaces").whereIn("id", [home.id, other.id]).del();
    await knex("users").whereIn("id", Object.values(ids)).del();
  });
  return { ids, homeId: String(home.id) };
}

/** `work`'s answer, its statements and the rows they answered. */
async function measured(knex, work) {
  let read = null;
  const queries = await queriesDuring(knex, async () => {
    read = await rowsDuring(knex, work);
  });
  return { answer: read.answer, queries, rows: read.rows.length };
}

async function started(context) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  return { cleanup, knex, records: await startBotRecords(knex, cleanup) };
}

const byPerson = (readers) => [...readers].sort((a, b) => a.person.localeCompare(b.person));

test("who can open a private chat is read in the same statements and rows in a home of 4 members as in one of 1,000: its people still in the home", async (context) => {
  const { cleanup, knex, records } = await started(context);
  /** The readers of a private chat of Pat, Kim and Ray (who left the home), as Pat reads them. */
  const readers = async (members) => {
    const { ids, homeId } = await homeOf(knex, cleanup, { members });
    const { id: chatId } = await seedChat(knex, { homeId, kind: "private", people: [ids.Pat, ids.Kim, ids.Ray] });
    const read = await measured(knex, () => records.directory.chatReaders(chatId, memberOptions({ userId: ids.Pat, homeId })));
    return { ...read, expected: byPerson([{ person: ids.Pat, role: "owner" }, { person: ids.Kim, role: "member" }]) };
  };
  const few = await readers(0);
  const many = await readers(996);
  assert.deepEqual(byPerson(few.answer), few.expected);
  assert.deepEqual(byPerson(many.answer), many.expected);
  // The chat (json-rest-api's read, which the row count doesn't see), then its readers in one statement answering only
  // them: Pat and Kim.
  assert.deepEqual(
    { few: { queries: few.queries, rows: few.rows }, many: { queries: many.queries, rows: many.rows } },
    { few: { queries: 2, rows: 2 }, many: { queries: 2, rows: 2 } }
  );
});

test("who can open a public room is every active member of the home, with their roles, in the same statements at 4 members as at 1,000", async (context) => {
  const { cleanup, knex, records } = await started(context);
  const readers = async (members) => {
    const { ids, homeId } = await homeOf(knex, cleanup, { members });
    const { id: chatId } = await seedChat(knex, { homeId, kind: "public", people: [ids.Pat] });
    const read = await measured(knex, () => records.directory.chatReaders(chatId, memberOptions({ userId: ids.Pat, homeId })));
    const everyone = Object.entries(ids).filter(([name]) => !["Ray", "Sam"].includes(name))
      .map(([name, id]) => ({ person: id, role: ({ Pat: "owner", Lee: "admin" })[name] ?? "member" }));
    return { ...read, expected: byPerson(everyone) };
  };
  const few = await readers(0);
  const many = await readers(996);
  assert.deepEqual(byPerson(few.answer), few.expected);
  assert.deepEqual(byPerson(many.answer), many.expected);
  // The chat, then the home's active memberships alone, a row each, without their profiles: 3, then 999.
  assert.deepEqual(
    { few: { queries: few.queries, rows: few.rows }, many: { queries: many.queries, rows: many.rows } },
    { few: { queries: 2, rows: 3 }, many: { queries: 2, rows: 999 } }
  );
});

test("someone's role in the home, and whether they're in it, is one read of their own membership: none for who left or is elsewhere", async (context) => {
  const { cleanup, knex, records } = await started(context);
  const { ids, homeId } = await homeOf(knex, cleanup);
  const call = memberOptions({ userId: ids.Kim, homeId });
  const asked = {};
  for (const name of ["Pat", "Lee", "Kim", "Ray", "Sam"]) {
    const role = await measured(knex, () => records.chats.roleIn(ids[name], call));
    const member = await measured(knex, () => records.chats.isHomeMember(ids[name], call));
    asked[name] = [role.answer, role.queries, member.answer, member.queries];
  }
  assert.deepEqual(asked, {
    Pat: ["owner", 1, true, 1],
    Lee: ["admin", 1, true, 1],
    Kim: ["member", 1, true, 1],
    Ray: [null, 1, false, 1],
    Sam: [null, 1, false, 1]
  });
  assert.deepEqual([await records.chats.roleIn("not-an-id", call), await records.chats.isHomeMember("not-an-id", call)], [null, false]);
});
