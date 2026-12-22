import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import migration from "../../migrations/20270222120000_main_bot_mercbot_look.cjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The main bots still in the old black look take Mercbot's logo (20270222120000_main_bot_mercbot_look.cjs), in a schema
// of the test's own inside a transaction rolled back after: the bots table, as small as the migration needs it.

/** Runs `work` on a schema of the test's own holding these bots, rolled back after. */
async function withBots(context, bots, work) {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  const schema = `main_bot_look_${randomBytes(4).toString("hex")}`;
  const trx = await knex.transaction();
  try {
    await trx.raw(`CREATE SCHEMA ${schema}`);
    await trx.raw(`SET LOCAL search_path TO ${schema}`);
    await trx.raw(`CREATE TABLE bots (id bigint PRIMARY KEY, is_main boolean DEFAULT false NOT NULL, color varchar(16) NOT NULL,
      shape varchar(24) DEFAULT 'cloud' NOT NULL)`);
    await trx("bots").insert(bots);
    await work(trx);
  } finally {
    await trx.rollback();
  }
}

const looks = (trx) => trx("bots").select("id", "color", "shape").orderBy("id");

test("a main bot in the old black takes Mercbot's cloud in its orange; one in another colour and every other bot keep theirs", async (context) => {
  const bots = [
    { id: 1, is_main: true, color: "#1C1C1C", shape: "cloud" },
    { id: 2, is_main: true, color: "#1c1c1c", shape: "storm" },
    { id: 3, is_main: true, color: "#1E86FC", shape: "cloud" },
    { id: 4, is_main: false, color: "#1C1C1C", shape: "cloud" }
  ];
  await withBots(context, bots, async (trx) => {
    await migration.up(trx);
    assert.deepEqual(await looks(trx), [
      { id: "1", color: "#FD690F", shape: "mercbot" },
      { id: "2", color: "#FD690F", shape: "mercbot" },
      { id: "3", color: "#1E86FC", shape: "cloud" },
      { id: "4", color: "#1C1C1C", shape: "cloud" }
    ]);
  });
});
