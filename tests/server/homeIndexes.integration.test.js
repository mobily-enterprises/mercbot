import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after, before } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A home deleted takes every row that names it (ON DELETE CASCADE from workspaces): each table's rows of the home are
// found by an index leading with workspace_id (20270110150100_home_indexes.cjs), never by reading every home's. Shown on
// two of the biggest, a chat's people and the apps' jobs, as PostgreSQL's cascade asks for them, for a quiet home beside
// a busy one, on rows of the test's own in a transaction that's rolled back.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");

const knex = await connectTestDatabase();

const CHATS = 2000;
const JOBS = 5000;

const plan = async (trx, sql, bindings) => (await trx.raw(`EXPLAIN ${sql}`, bindings)).rows.map((row) => row["QUERY PLAN"]).join("\n");

/** Inserts rows a thousand at a time, answering them. */
async function insertAll(trx, table, rows, returning = ["id"]) {
  const made = [];
  for (let at = 0; at < rows.length; at += 1000) made.push(...await trx(table).insert(rows.slice(at, at + 1000)).returning(returning));
  return made;
}

/** A home with `chats` chats of two people each and `jobs` jobs of its one bot; its id. */
async function home(trx, [anna, ben], name, chats, jobs) {
  const [{ id }] = await trx("workspaces").insert({ slug: `homes-${randomBytes(5).toString("hex")}`, name, owner_user_id: anna, is_personal: false }).returning("id");
  const [bot] = await insertAll(trx, "bots", [{ workspace_id: id, made_by: anna, name: "Bot", color: "#1E86FC" }]);
  const made = await insertAll(trx, "conversations", Array.from({ length: chats }, (_, index) => ({ workspace_id: id, kind: "public", title: `Chat ${index}`, made_by: anna })));
  await insertAll(trx, "chat_people", made.flatMap((chat) => [anna, ben].map((user) => ({ conversation_id: chat.id, workspace_id: id, user_id: user }))));
  await insertAll(trx, "app_jobs", Array.from({ length: jobs }, (_, index) => ({ workspace_id: id, kind: "shell", bot_id: bot.id, title: `Job ${index}`, prompt: "x", status: "done" })));
  return id;
}

let trx;
let quiet;
before(async () => {
  trx = await knex.transaction();
  const people = (await trx("users").orderBy("id").limit(2).pluck("id")).map(String);
  await home(trx, people, "Busy", CHATS, JOBS);
  quiet = await home(trx, people, "Quiet", 3, 3);
  await trx.raw("ANALYZE chat_people");
  await trx.raw("ANALYZE app_jobs");
});
after(async () => {
  await trx?.rollback();
  await knex.destroy();
});

for (const [table, index] of [["chat_people", "ix_chat_people_workspace"], ["app_jobs", "ix_app_jobs_workspace"]]) {
  test(`a home deleted finds its ${table} rows by ${index}, beside another home's thousands`, async () => {
    const shown = await plan(trx, `DELETE FROM ONLY ${table} WHERE workspace_id = ?`, [quiet]);
    assert.doesNotMatch(shown, new RegExp(`Seq Scan on ${table}\\b`, "u"), shown);
    assert.match(shown, new RegExp(`\\b${index}\\b`, "u"), shown);
  });
}
