import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after, before } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A row deleted makes the database look up every row that names it (ON DELETE CASCADE or SET NULL), and PostgreSQL
// indexes a foreign key's column only when a migration says so. The tables below keep their history (app jobs for 13
// months, Q14, and bot requests for good), so each look-up an ordinary action makes (a bot taken out of a chat, a bot, a watch or a
// sidebar section deleted, a request going with its chat) must use an index, never read every row of every home. On
// rows of the test's own, at a realistic size, in a transaction that's rolled back.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");

const knex = await connectTestDatabase();

const CHATS = 2000;
const BOTS = 40;
const ROWS = 10000;

const plan = async (trx, sql, bindings) => (await trx.raw(`EXPLAIN ${sql}`, bindings)).rows.map((row) => row["QUERY PLAN"]).join("\n");

/** Inserts rows a thousand at a time, answering their ids. */
async function insertAll(trx, table, rows, returning = ["id"]) {
  const made = [];
  for (let at = 0; at < rows.length; at += 1000) made.push(...await trx(table).insert(rows.slice(at, at + 1000)).returning(returning));
  return made;
}

/**
 * A home of the test's own with forty bots, two seated in each of its chats, its people in every chat (Anna's sorted into her
 * sections), and history behind them: app jobs the bots ran for watches, and requests between them, some with a parent.
 */
async function busyHome(trx) {
  const people = (await trx("users").orderBy("id").limit(3).pluck("id")).map(String);
  const [anna] = people;
  const [home] = await trx("workspaces").insert({ slug: `fk-${randomBytes(5).toString("hex")}`, name: "Busy", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = home.id;
  const bots = await insertAll(trx, "bots", Array.from({ length: BOTS }, (_, index) => ({ workspace_id: homeId, made_by: anna, name: `Bot ${index}`, color: "#1E86FC" })));
  const chats = await insertAll(trx, "conversations", Array.from({ length: CHATS }, (_, index) => ({ workspace_id: homeId, kind: "public", title: `Chat ${index}`, made_by: anna })));
  // Two of the bots in each chat, every bot in a hundred chats.
  const seats = await insertAll(trx, "chat_bots", chats.flatMap((chat, index) => [0, 1].map((position) => ({
    conversation_id: chat.id, workspace_id: homeId, bot_id: bots[(index + position) % BOTS].id, position
  }))), ["id", "conversation_id", "bot_id"]);
  const sections = await insertAll(trx, "conversation_sections", Array.from({ length: 20 }, (_, position) => ({ workspace_id: homeId, user_id: anna, name: `Section ${position}`, position })));
  await insertAll(trx, "chat_people", chats.flatMap((chat, index) => people.map((userId) => ({
    conversation_id: chat.id, workspace_id: homeId, user_id: userId, section_id: userId === anna ? sections[index % sections.length].id : null
  }))));
  const watches = await insertAll(trx, "app_watches", seats.slice(0, 40).map((seat, index) => ({
    workspace_id: homeId, chat_bot_id: seat.id, name: `Watch ${index}`, table_id: "t1", on: "any", instructions: "x", cursor: "0"
  })));
  const seatOf = (index) => seats[index % seats.length];
  await insertAll(trx, "app_jobs", Array.from({ length: ROWS }, (_, index) => ({
    workspace_id: homeId, kind: "watch", bot_id: seatOf(index).bot_id, chat_bot_id: seatOf(index).id, watch_id: watches[index % watches.length].id,
    title: "Ran", prompt: "x", status: "done"
  })));
  const request = (index, parentId = null) => ({
    workspace_id: homeId, user_id: anna, to_bot_id: seatOf(index + 1).bot_id, from_chat_bot_id: seatOf(index).id,
    conversation_id: seatOf(index).conversation_id, brief: "x", status: "done", parent_id: parentId
  });
  const parents = await insertAll(trx, "bot_requests", Array.from({ length: ROWS / 2 }, (_, index) => request(index)));
  await insertAll(trx, "bot_requests", parents.map((parent, index) => request(index, parent.id)));
  for (const table of ["app_jobs", "bot_requests", "chat_people"]) await trx.raw("ANALYZE ??", [table]);
  return { bots, seats, sections, watches, parents };
}

/** What the database runs, for one parent row deleted, on each table that names it: its plan reads by `index`. */
const LOOKUPS = [
  ["a bot's seat taken out of a chat finds its app jobs by an index", "DELETE FROM ONLY app_jobs WHERE chat_bot_id = ?", ({ seats }) => seats[CHATS].id, "app_jobs", "ix_app_jobs_chat_bot"],
  ["a bot deleted finds its app jobs by an index", "DELETE FROM ONLY app_jobs WHERE bot_id = ?", ({ bots }) => bots[1].id, "app_jobs", "ix_app_jobs_bot"],
  ["a watch deleted finds the app jobs it ran by an index", "UPDATE ONLY app_jobs SET watch_id = NULL WHERE watch_id = ?", ({ watches }) => watches[7].id, "app_jobs", "ix_app_jobs_watch"],
  ["a bot's seat taken out of a chat finds the requests it asked by an index", "DELETE FROM ONLY bot_requests WHERE from_chat_bot_id = ?", ({ seats }) => seats[CHATS].id, "bot_requests", "ix_bot_requests_from_chat_bot"],
  ["a bot deleted finds the requests asked of it by an index", "DELETE FROM ONLY bot_requests WHERE to_bot_id = ?", ({ bots }) => bots[1].id, "bot_requests", "ix_bot_requests_to_bot"],
  ["a request deleted finds the requests it started by an index", "UPDATE ONLY bot_requests SET parent_id = NULL WHERE parent_id = ?", ({ parents }) => parents[1500].id, "bot_requests", "ix_bot_requests_parent"],
  ["a sidebar section deleted finds the chats sorted into it by an index", "UPDATE ONLY chat_people SET section_id = NULL WHERE section_id = ?", ({ sections }) => sections[11].id, "chat_people", "ix_chat_people_section"]
];

// One busy home for every look-up, made once and rolled back at the end.
let trx;
let parts;
before(async () => {
  trx = await knex.transaction();
  parts = await busyHome(trx);
});
after(async () => {
  await trx?.rollback();
  await knex.destroy();
});

for (const [what, sql, parentOf, table, index] of LOOKUPS) {
  test(what, async () => {
    const shown = await plan(trx, sql, [parentOf(parts)]);
    assert.doesNotMatch(shown, new RegExp(`Seq Scan on ${table}\\b`, "u"), shown);
    assert.match(shown, new RegExp(`\\b${index}\\b`, "u"), shown);
  });
}
