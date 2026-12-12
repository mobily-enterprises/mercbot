import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { memberOptions, startBotRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The directory's openableChats with `id` (records/directory.js): the one chat the Files page's address names
// (?place=chat:<id>, the files package's fileTransfer.js places), when the caller can open it. The address is the
// person's to type, so an id that can't be a chat's (past PostgreSQL's bigint, or 0) names none, as every other
// directory read of an id answers, never the database's out-of-range error.

const knex = await connectTestDatabase();
after(() => knex.destroy());

test("openableChats by id answers the chat the caller can open, and none for an id no chat can have", async (context) => {
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const [row] = await knex("workspaces").insert({ slug: `rossi-${randomBytes(5).toString("hex")}`, name: "Rossi", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" });
  const family = await seedChat(knex, { homeId, kind: "public", title: "Family", people: [anna] });
  const records = await startBotRecords(knex, context);
  const as = memberOptions({ userId: anna, homeId, role: "owner" });
  const named = (id) => records.directory.openableChats(as, { id, size: 1 });

  assert.deepEqual((await named(family.id)).chats.map((chat) => [chat.id, chat.title]), [[family.id, "Family"]]);
  assert.deepEqual(await named("99999999999999999999"), { more: false, chats: [] }, "past bigint: no chat, not a database error");
  assert.deepEqual(await named("0"), { more: false, chats: [] });
});
