import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { replaceShareCards } from "../../packages/bots/src/server/fileTools.js";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { startBotRecordsForChecks } from "../support/botRecords.mjs";

// A share card asks about its page once (bug 31): a reply's share card closes, as inactive, its bot's share cards in
// that chat still open for the same page, and no other card: not one for another page, one already answered or closed,
// another bot's, another chat's, nor the bot's other cards.

const shareCard = (to, more = {}) => ({
  purpose: "share-file",
  question: "Share it?",
  options: ["Share it", "Keep it in this chat"],
  chosen: null,
  share: { from: "/files/chat/Pages/trip.html", to, page: { title: "Trip" } },
  ...more
});

test("a reply's share card closes the bot's open share cards for the same page in its chat, and no others", async (context) => {
  const knex = await connectTestDatabase();
  const userId = String((await knex("users").orderBy("id").first()).id);
  const [home] = await knex("workspaces")
    .insert({ slug: `share-cards-${randomBytes(6).toString("hex")}`, name: "Share cards", owner_user_id: userId, is_personal: false })
    .returning("id");
  const homeId = String(home.id);
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex.destroy();
  });
  const { records, systemContext } = await startBotRecordsForChecks(knex, context);
  const [paige, otto] = (await knex("bots")
    .insert(["Paige", "Otto"].map((name) => ({ made_by: userId, workspace_id: homeId, name, color: "#1E86FC" })))
    .returning("id")).map((row) => String(row.id));
  const [chat, otherChat] = (await knex("conversations")
    .insert([1, 2].map((n) => ({ workspace_id: homeId, kind: "private", title: `Chat ${n}`, made_by: userId })))
    .returning("id")).map((row) => String(row.id));
  const trip = "/files/bot/Pages/trip.html";
  const cards = {
    open: [chat, paige, "choice", shareCard(trip)],
    otherPage: [chat, paige, "choice", shareCard("/files/bot/Pages/rome.html")],
    answered: [chat, paige, "choice", shareCard(trip, { chosen: ["Keep it in this chat"] })],
    closed: [chat, paige, "choice", shareCard(trip, { inactive: true })],
    otherBot: [chat, otto, "choice", shareCard(trip)],
    otherChat: [otherChat, paige, "choice", shareCard(trip)],
    question: [chat, paige, "choice", { purpose: "question", question: "Which?", options: ["A", "B"], chosen: null }]
  };
  const ids = {};
  for (const [name, [conversationId, botId, kind, body]] of Object.entries(cards)) {
    const [row] = await knex("messages")
      .insert({ workspace_id: homeId, conversation_id: conversationId, role: "bot", kind, author_bot_id: botId, body })
      .returning("id");
    ids[name] = String(row.id);
  }

  const options = { context: systemContext("a reply's share card replaces the bot's open ones").forWorkspace(homeId) };
  const reply = [{ kind: "text", role: "bot", body: { text: "Here." } }, { kind: "choice", role: "bot", body: shareCard(trip) }];
  await replaceShareCards(records.messages, { id: paige, chat_id: chat }, reply, options);

  const rows = await knex("messages").whereIn("id", Object.values(ids)).select("id", "body");
  const inactive = Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, rows.find((row) => String(row.id) === id).body.inactive ?? null]));
  assert.deepEqual(inactive, { open: true, otherPage: null, answered: null, closed: true, otherBot: null, otherChat: null, question: null });
});
