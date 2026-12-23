import assert from "node:assert/strict";
import test, { after } from "node:test";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { chatService } from "../support/chatService.mjs";
import { newHome } from "../support/homes.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The sections of a person's chat list (PATCH, POST …/move and DELETE /chat-sections/:sectionId, through
// chatMembers.js): each person's own in each home. Another person's section, or one in another home, is the same 404
// as one that isn't there, and asking changes nothing of it; the person's own is renamed, collapsed, moved and deleted.

const knex = await connectTestDatabase();
after(() => knex.destroy());

const NOT_FOUND = { statusCode: 404, code: "bots_section_not_found" };

/** A home with Anna (owner) and Ben, and the chats service over the bots' records. */
async function start(context) {
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  assert.ok(ben, "the test database needs two users");
  const homeOf = async (name) => (await newHome({ knex, cleanup: context }, anna, { members: [ben], name, slug: "sections" })).homeId;
  const { chats } = chatService(await startChatRecords(knex, context));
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

// The page merges what a section or pin command answers into the chat list it has: a page of the list there would drop
// the hidden chats and those past its first page, so it answers only what the command changed.
test("a section or pin command answers the sections, the pins or the chat it moved, never a page of the chat list", async (context) => {
  const { anna, homeOf, chats } = await start(context);
  const homeId = await homeOf("Rossi");
  const asAnna = memberOptions({ userId: anna, homeId });
  const [first, second] = [await seedChat(knex, { homeId, title: "Kitchen", people: [anna] }), await seedChat(knex, { homeId, title: "Garden", people: [anna] })];
  for (const chat of [first, second]) await chats.changePlace(chat.id, { pinned: true }, asAnna);
  const sectionOf = (answer) => answer.sections.map((section) => [section.name, section.collapsed]);

  assert.deepEqual(await chats.reorderPins([second.id, first.id], asAnna), { pins: [second.id, first.id] });
  const made = await chats.createSection({ name: "Renovation", chatId: first.id }, asAnna);
  assert.deepEqual(Object.keys(made).sort(), ["chat", "sections"]);
  assert.deepEqual(sectionOf(made), [["Renovation", false]]);
  const [renovation] = made.sections;
  assert.deepEqual([made.chat.id, made.chat.place.sectionId, made.chat.place.pinPosition], [first.id, renovation.id, null], "the chat it was made from is in it, unpinned");
  const school = await chats.createSection({ name: "School" }, asAnna);
  assert.deepEqual([Object.keys(school), sectionOf(school)], [["sections"], [["Renovation", false], ["School", false]]]);
  const moved = await chats.moveSection(school.sections[1].id, "up", asAnna);
  assert.deepEqual([Object.keys(moved), sectionOf(moved)], [["sections"], [["School", false], ["Renovation", false]]]);
  const deleted = await chats.deleteSection(renovation.id, asAnna);
  assert.deepEqual([Object.keys(deleted), sectionOf(deleted), deleted.chatIds], [["sections", "chatIds"], [["School", false]], [first.id]]);
});

// Undo of Delete section makes it again with every chat it held, archived ones too, which the page may never have read:
// the delete answers their ids.
test("deleting a section answers the ids of every chat the person had in it, archived ones too", async (context) => {
  const { anna, ben, homeOf, chats } = await start(context);
  const homeId = await homeOf("Rossi");
  const asAnna = memberOptions({ userId: anna, homeId });
  const [inUse, archived] = [
    await seedChat(knex, { homeId, title: "Kitchen", people: [anna, ben] }),
    await seedChat(knex, { homeId, title: "Garden", people: [anna, ben] })
  ];
  await seedChat(knex, { homeId, title: "Garage", people: [anna] });
  const { sections: [renovation] } = await chats.createSection({ name: "Renovation", chatId: inUse.id }, asAnna);
  await chats.changePlace(archived.id, { sectionId: renovation.id }, asAnna);
  const benSection = (await chats.createSection({ name: "Ben's", chatId: inUse.id }, memberOptions({ userId: ben, homeId }))).sections[0];
  await chats.changePlace(archived.id, { sectionId: benSection.id }, memberOptions({ userId: ben, homeId }));
  await knex("conversations").where({ id: archived.id }).update({ archived_at: new Date(), archived_by: anna });

  const deleted = await chats.deleteSection(renovation.id, asAnna);
  assert.deepEqual(deleted, { sections: [], chatIds: [inUse.id, archived.id] });
});

// A section made from a chat the person isn't in is refused inside its transaction, so no section is left behind.
test("a section made from a chat the person isn't in is refused, and no section is made", async (context) => {
  const { anna, ben, homeOf, chats } = await start(context);
  const homeId = await homeOf("Rossi");
  const asBen = memberOptions({ userId: ben, homeId });
  await chats.createSection({ name: "Mine" }, asBen);
  const annas = await seedChat(knex, { homeId, title: "Anna's notes", people: [anna] });

  await assert.rejects(chats.createSection({ name: "Taken", chatId: annas.id }, asBen), { statusCode: 404, code: "bots_chat_not_in" });
  assert.deepEqual(await sectionsOf(homeId, ben), [["Mine", 0, false]], "Ben's sections are as they were");
});
