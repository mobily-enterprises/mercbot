import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// read_chat's window of one chat (D-113, roomsMemoryRepository.js window): its lines in words, a person's or a bot's,
// never Mercbot's own lines or a bot's one-line leads. The count asked for is of those lines, so a chat whose newest
// messages are leads and Mercbot's lines still shows the words said before them. recall searches the same lines
// (`recallWords`, written apart from the window's filter so its own index is used): a lead or Mercbot's line saying the
// words is never found.

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A home with Anna and a bot, and a public chat whose words are followed by leads and Mercbot's lines. */
async function chatWithLeads(context) {
  const [anna] = (await knex("users").orderBy("id").limit(1).pluck("id")).map(String);
  const [row] = await knex("workspaces").insert({ slug: `window-${randomBytes(5).toString("hex")}`, name: "Window", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" });
  const [bot] = (await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Chef", color: "#1E86FC" }).returning("id")).map((entry) => String(entry.id));
  const chat = await seedChat(knex, { homeId, title: "Kitchen", people: [anna], bots: [bot] });
  const said = (text) => ({ userId: anna, body: { text, authorName: "Anna" } });
  const answered = (text) => ({ botId: bot, body: { text, authorName: "Chef" } });
  const lead = (text) => ({ botId: bot, body: { text, lead: true, authorName: "Chef" } });
  const mercbot = (text) => ({ body: { text } });
  const ids = await seedMessages(knex, {
    homeId,
    chatId: chat.id,
    rows: [
      said("The oven is broken"),
      answered("I'll book a repair"),
      said("Thursday suits me"),
      lead("Checking the calendar"),
      mercbot("Chef joined"),
      lead("Booking the repair"),
      mercbot("Anna pinned this chat"),
      answered("Booked for Thursday")
    ]
  });
  return { records: (await startChatRecords(knex, context)).records, options: memberOptions({ userId: anna, homeId }), chatId: chat.id, ids };
}

const texts = (lines) => lines.map((line) => line.text);

test("read_chat's newest lines are the newest said in words, past leads and Mercbot's lines", async (context) => {
  const { records, options, chatId } = await chatWithLeads(context);
  const window = await records.roomsMemory.window(chatId, { before: 3, after: 0 }, options);
  assert.deepEqual(texts(window), ["I'll book a repair", "Thursday suits me", "Booked for Thursday"]);
});

test("read_chat around a line reads the lines said in words before and after it", async (context) => {
  const { records, options, chatId, ids } = await chatWithLeads(context);
  const window = await records.roomsMemory.window(chatId, { around: ids[2], before: 2, after: 1 }, options);
  assert.deepEqual(texts(window), ["I'll book a repair", "Thursday suits me", "Booked for Thursday"]);
});

test("recall finds the lines said in words that hold the words, never a lead or Mercbot's line saying them", async (context) => {
  const { records, options, chatId } = await chatWithLeads(context);
  const found = await records.roomsMemory.recall("repair joined pinned", { chatIds: [chatId], limit: 8 }, options);
  assert.deepEqual(texts(found), ["I'll book a repair"]);
});
