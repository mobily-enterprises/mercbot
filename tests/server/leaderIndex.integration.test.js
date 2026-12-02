import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A chat's leader (D-197) references its bot's seat with ON DELETE SET NULL, so every seat deleted (a bot taken out, a
// chat or a bot deleted) makes the database look for the chats it led. At a realistic number of chats that look-up uses
// an index, never a scan of every chat; and the routines waiting with no bot are found by their chat the same way. On
// rows of the test's own, in a transaction that's rolled back.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

const plan = async (trx, sql, bindings) => (await trx.raw(`EXPLAIN ${sql}`, bindings)).rows.map((row) => row["QUERY PLAN"]).join("\n");

test("the chats a deleted seat led, and a chat's waiting routines, are found by an index at a realistic size", async () => {
  const trx = await knex.transaction();
  try {
    const [anna] = (await trx("users").orderBy("id").limit(1).pluck("id")).map(String);
    const [home] = await trx("workspaces").insert({ slug: `index-${randomBytes(5).toString("hex")}`, name: "Index", owner_user_id: anna, is_personal: false }).returning("id");
    const [bot] = await trx("bots").insert({ workspace_id: home.id, made_by: anna, name: "Chef", color: "#1E86FC" }).returning("id");
    // 5,000 chats, each led by its one bot's seat, and a waiting routine in every tenth.
    const chats = await trx("conversations").insert(Array.from({ length: 5000 }, (_, index) => ({ workspace_id: home.id, kind: "public", title: `Chat ${index}`, made_by: anna }))).returning("id");
    const seats = await trx("chat_bots").insert(chats.map((chat) => ({ conversation_id: chat.id, workspace_id: home.id, bot_id: bot.id, position: 0 }))).returning(["id", "conversation_id"]);
    for (let at = 0; at < seats.length; at += 1000) {
      const rows = seats.slice(at, at + 1000).map((seat) => `(${Number(seat.conversation_id)}, ${Number(seat.id)})`).join(", ");
      await trx.raw(`UPDATE conversations SET lead_chat_bot_id = led.seat FROM (VALUES ${rows}) AS led (chat, seat) WHERE conversations.id = led.chat`);
    }
    await trx("bot_routines").insert(chats.filter((_, index) => index % 10 === 0).map((chat) => ({
      workspace_id: home.id, conversation_id: chat.id, made_by: anna, name: "Waiting", schedule: "every day", instructions: "x"
    })));
    await trx.raw("ANALYZE conversations");
    await trx.raw("ANALYZE bot_routines");

    // What ON DELETE SET NULL looks up for a seat, and what a chat's waiting routines are read by.
    const led = await plan(trx, "SELECT 1 FROM conversations WHERE lead_chat_bot_id = ?", [seats[2500].id]);
    assert.doesNotMatch(led, /Seq Scan on conversations/u, led);
    assert.match(led, /Index (Only )?Scan using ix_conversations_lead/u, led);
    const waiting = await plan(trx, "SELECT id FROM bot_routines WHERE conversation_id = ?", [chats[2500].id]);
    assert.match(waiting, /ix_bot_routines_waiting/u, waiting);
  } finally {
    await trx.rollback();
  }
});

/** Two homes of the test's own, a bot, Kitchen and Garden in ours with Chef seated in Garden, and a chat in theirs. */
async function homes(trx) {
  const [anna] = (await trx("users").orderBy("id").limit(1).pluck("id")).map(String);
  const home = async (slug) => String((await trx("workspaces").insert({ slug: `${slug}-${randomBytes(5).toString("hex")}`, name: slug, owner_user_id: anna, is_personal: false }).returning("id"))[0].id);
  const [ours, theirs] = [await home("ours"), await home("theirs")];
  const [bot] = await trx("bots").insert({ workspace_id: ours, made_by: anna, name: "Chef", color: "#1E86FC" }).returning("id");
  const chat = async (workspaceId, title) => String((await trx("conversations").insert({ workspace_id: workspaceId, kind: "public", title, made_by: anna }).returning("id"))[0].id);
  const [kitchen, garden, theirChat] = [await chat(ours, "Kitchen"), await chat(ours, "Garden"), await chat(theirs, "Theirs")];
  const [seat] = await trx("chat_bots").insert({ conversation_id: garden, workspace_id: ours, bot_id: bot.id, position: 0 }).returning("id");
  const routine = (fields) => trx("bot_routines").insert({ workspace_id: ours, made_by: anna, name: "R", schedule: "every day", instructions: "x", ...fields });
  return { kitchen, garden, theirChat, gardenSeat: String(seat.id), routine };
}

/** `work` refused by the database's own rule `constraint` (a foreign key or a check), then what `allowed` does goes through. */
function refusedThenAllowed(what, constraint, work, allowed) {
  test(what, async () => {
    const trx = await knex.transaction();
    try {
      const parts = await homes(trx);
      await trx.raw("SAVEPOINT attempt");
      await assert.rejects(work(trx, parts), (error) => {
        assert.deepEqual([error.code, error.constraint], [constraint.endsWith("_foreign") ? "23503" : "23514", constraint], what);
        return true;
      });
      await trx.raw("ROLLBACK TO SAVEPOINT attempt");
      await allowed(trx, parts);
    } finally {
      await trx.rollback();
    }
  });
}

refusedThenAllowed("a chat's leader is one of its own seats, never another chat's", "conversations_lead_seat_foreign",
  (trx, { kitchen, gardenSeat }) => trx("conversations").where({ id: kitchen }).update({ lead_chat_bot_id: gardenSeat }),
  (trx, { garden, gardenSeat }) => trx("conversations").where({ id: garden }).update({ lead_chat_bot_id: gardenSeat }));
refusedThenAllowed("a routine is on a bot or waiting in a chat: never neither", "bot_routines_one_place",
  (trx, { routine }) => routine({}), (trx, { routine, gardenSeat }) => routine({ chat_bot_id: gardenSeat }));
refusedThenAllowed("a routine is on a bot or waiting in a chat: never both", "bot_routines_one_place",
  (trx, { routine, garden, gardenSeat }) => routine({ chat_bot_id: gardenSeat, conversation_id: garden }), (trx, { routine, kitchen }) => routine({ conversation_id: kitchen }));
refusedThenAllowed("a waiting routine's chat is one of its own home's", "bot_routines_waiting_chat_foreign",
  (trx, { routine, theirChat }) => routine({ conversation_id: theirChat }), (trx, { routine, kitchen }) => routine({ conversation_id: kitchen }));
