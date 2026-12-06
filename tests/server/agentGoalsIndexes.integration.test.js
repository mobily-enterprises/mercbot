import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after, before } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Finished goals are kept (Q13), and the agent engine indexes only the open one of each seat, so a bot's seat, a bot or
// a home deleted (ON DELETE CASCADE from chat_bots, bots and workspaces) would read every finished goal of every home.
// Each look-up uses its own index (20261218120000_agent_goals_indexes.cjs, 20270110150100_home_indexes.cjs). On rows
// of the test's own, at a realistic size, in a transaction that's rolled back.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");

const knex = await connectTestDatabase();

const CHATS = 1000;
const BOTS = 20;
const GOALS = 10000;

const plan = async (trx, sql, bindings) => (await trx.raw(`EXPLAIN ${sql}`, bindings)).rows.map((row) => row["QUERY PLAN"]).join("\n");

/** Inserts rows a thousand at a time, answering them. */
async function insertAll(trx, table, rows, returning = ["id"]) {
  const made = [];
  for (let at = 0; at < rows.length; at += 1000) made.push(...await trx(table).insert(rows.slice(at, at + 1000)).returning(returning));
  return made;
}

/**
 * A home of the test's own with twenty bots, one seated in each of its chats, and ten finished goals behind every seat;
 * and a quiet home beside it, with one bot in one chat and three goals.
 */
async function busyHome(trx) {
  const [anna] = (await trx("users").orderBy("id").limit(1).pluck("id")).map(String);
  const home = await newHome(trx, anna, "Goals");
  const quietHome = await newHome(trx, anna, "Quiet");
  const [quietBot] = await insertAll(trx, "bots", [{ workspace_id: quietHome, made_by: anna, name: "Quiet bot", color: "#1E86FC" }]);
  const [quietChat] = await insertAll(trx, "conversations", [{ workspace_id: quietHome, kind: "public", title: "Quiet chat", made_by: anna }]);
  const [quietSeat] = await insertAll(trx, "chat_bots", [{ conversation_id: quietChat.id, workspace_id: quietHome, bot_id: quietBot.id, position: 0 }]);
  await insertAll(trx, "agent_goals", Array.from({ length: 3 }, () => ({
    conversation_id: quietSeat.id, workspace_id: quietHome, bot_id: quietBot.id, user_id: anna, objective: "x", status: "complete"
  })));
  const bots = await insertAll(trx, "bots", Array.from({ length: BOTS }, (_, index) => ({ workspace_id: home, made_by: anna, name: `Bot ${index}`, color: "#1E86FC" })));
  const chats = await insertAll(trx, "conversations", Array.from({ length: CHATS }, (_, index) => ({ workspace_id: home, kind: "public", title: `Chat ${index}`, made_by: anna })));
  const seats = await insertAll(trx, "chat_bots", chats.map((chat, index) => ({
    conversation_id: chat.id, workspace_id: home, bot_id: bots[index % BOTS].id, position: 0
  })), ["id", "bot_id"]);
  await insertAll(trx, "agent_goals", Array.from({ length: GOALS }, (_, index) => {
    const seat = seats[index % seats.length];
    return { conversation_id: seat.id, workspace_id: home, bot_id: seat.bot_id, user_id: anna, objective: "x", status: index % 2 ? "complete" : "blocked" };
  }));
  await trx.raw("ANALYZE agent_goals");
  return { bots, seats, quietHome };
}

/** A home of the test's own, made by `ownerId`, and its id. */
async function newHome(trx, ownerId, name) {
  const [home] = await trx("workspaces").insert({ slug: `goals-${randomBytes(5).toString("hex")}`, name, owner_user_id: ownerId, is_personal: false }).returning("id");
  return home.id;
}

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

const LOOKUPS = [
  ["a bot's seat deleted finds its finished goals by an index", "DELETE FROM ONLY agent_goals WHERE conversation_id = ?", ({ seats }) => seats[500].id, "ix_agent_goals_conversation"],
  ["a bot deleted finds its finished goals by an index", "DELETE FROM ONLY agent_goals WHERE bot_id = ?", ({ bots }) => bots[7].id, "ix_agent_goals_bot"],
  ["a home deleted finds its goals by an index, beside another home's 10,000", "DELETE FROM ONLY agent_goals WHERE workspace_id = ?", ({ quietHome }) => quietHome, "ix_agent_goals_workspace"]
];

for (const [what, sql, parentOf, index] of LOOKUPS) {
  test(what, async () => {
    const shown = await plan(trx, sql, [parentOf(parts)]);
    assert.doesNotMatch(shown, /Seq Scan on agent_goals\b/u, shown);
    assert.match(shown, new RegExp(`\\b${index}\\b`, "u"), shown);
  });
}
