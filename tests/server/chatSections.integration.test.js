import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { createChatMembers } from "../../packages/bots/src/server/chatMembers.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The sections of a person's chat list (PATCH, POST …/move and DELETE /chat-sections/:sectionId, through
// chatMembers.js): each person's own in each home. Another person's section, or one in another home, is the same 404
// as one that isn't there, and asking changes nothing of it; the person's own is renamed, collapsed, moved and deleted.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

const NOT_FOUND = { statusCode: 404, code: "bots_section_not_found" };

/** A home with Anna (owner) and Ben, and the chats service over the bots' records. */
async function start(context) {
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  assert.ok(ben, "the test database needs two users");
  const homeOf = async (name) => {
    const [row] = await knex("workspaces").insert({ slug: `sections-${randomBytes(5).toString("hex")}`, name, owner_user_id: anna, is_personal: false }).returning("id");
    const homeId = String(row.id);
    context.after(() => knex("workspaces").where({ id: homeId }).del());
    await knex("workspace_memberships").insert([
      { workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" },
      { workspace_id: homeId, user_id: ben, role_sid: "member", status: "active" }
    ]);
    return homeId;
  };
  const { records, systemContext } = await startChatRecords(knex, context);
  const chats = createChatMembers({
    records,
    systemContext,
    notices: { publishEach: async () => {} },
    computer: { chatRemoved: async () => {} },
    pauseWork: async () => {},
    forget: async () => {}
  });
  return { anna, ben, homeOf, chats };
}

/** The person's sections in the home, as the table keeps them: [name, position, collapsed]. */
const sectionsOf = async (homeId, userId) =>
  (await knex("conversation_sections").where({ workspace_id: homeId, user_id: userId }).orderBy("position"))
    .map((row) => [row.name, row.position, row.collapsed]);

test("a person's own section is renamed, collapsed, moved and deleted", async (context) => {
  const { anna, homeOf, chats } = await start(context);
  const homeId = await homeOf("Rossi");
  const asAnna = memberOptions({ userId: anna, homeId });
  await chats.createSection({ name: "Renovation" }, asAnna);
  await chats.createSection({ name: "School" }, asAnna);
  const [renovation, school] = await knex("conversation_sections").where({ workspace_id: homeId }).orderBy("position").pluck("id");

  const { section } = await chats.updateSection(String(renovation), { name: "House", collapsed: true }, asAnna);
  assert.deepEqual([section.name, section.collapsed], ["House", true]);
  await chats.moveSection(String(school), "up", asAnna);
  assert.deepEqual(await sectionsOf(homeId, anna), [["School", 0, false], ["House", 1, true]]);
  await chats.deleteSection(String(renovation), asAnna);
  assert.deepEqual(await sectionsOf(homeId, anna), [["School", 0, false]]);
});

test("another person's section is not found when renamed, moved or deleted, and stays as it was", async (context) => {
  const { anna, ben, homeOf, chats } = await start(context);
  const homeId = await homeOf("Rossi");
  const asAnna = memberOptions({ userId: anna, homeId });
  const asBen = memberOptions({ userId: ben, homeId });
  await chats.createSection({ name: "Renovation" }, asAnna);
  const [renovation] = await knex("conversation_sections").where({ workspace_id: homeId, user_id: anna }).pluck("id");

  await assert.rejects(chats.updateSection(String(renovation), { name: "Mine now", collapsed: true }, asBen), NOT_FOUND);
  await assert.rejects(chats.moveSection(String(renovation), "down", asBen), NOT_FOUND);
  await assert.rejects(chats.deleteSection(String(renovation), asBen), NOT_FOUND);
  await assert.rejects(chats.updateSection("not-an-id", { name: "x" }, asBen), NOT_FOUND, "an id that is no id the same");
  assert.deepEqual(await sectionsOf(homeId, anna), [["Renovation", 0, false]], "Anna's section is untouched");
});

test("a person's section in another home is not found from this one", async (context) => {
  const { anna, homeOf, chats } = await start(context);
  const [rossi, office] = [await homeOf("Rossi"), await homeOf("Office")];
  await chats.createSection({ name: "Renovation" }, memberOptions({ userId: anna, homeId: rossi }));
  const [renovation] = await knex("conversation_sections").where({ workspace_id: rossi }).pluck("id");
  const inOffice = memberOptions({ userId: anna, homeId: office });

  await assert.rejects(chats.updateSection(String(renovation), { name: "Office" }, inOffice), NOT_FOUND);
  await assert.rejects(chats.moveSection(String(renovation), "down", inOffice), NOT_FOUND);
  await assert.rejects(chats.deleteSection(String(renovation), inOffice), NOT_FOUND);
  assert.deepEqual(await sectionsOf(rossi, anna), [["Renovation", 0, false]]);
});
