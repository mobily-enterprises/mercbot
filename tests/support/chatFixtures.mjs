// Chats seeded straight into a test database (D-112), as records.chats makes them: a chat row, its people and its
// bots. For tests that need a chat to exist before the code under test runs; the chats' own behaviour is tested
// through records.chats (tests/server/chatMembers.integration.test.js).

/**
 * A chat in a home: Public unless `kind` is "private" (D15), with its people and bots in the order given. A direct
 * chat names `direct` (the person and the bot); it has no title and is Private.
 * @param {import("knex").Knex} knex
 * @param {{ homeId: string | number, kind?: "public" | "private", title?: string | null, people?: Array<string | number>,
 *   bots?: Array<string | number>, direct?: { userId: string | number, botId: string | number }, everyone?: boolean,
 *   appId?: string | null, onboardingStep?: string | null, madeBy?: string | number | null, botsJoinIn?: boolean }} chat
 * @returns {Promise<{ id: string, chatBotIds: Map<string, string> }>} the chat's id and each bot's seat in it, by bot id
 */
export async function seedChat(knex, { homeId, kind = null, title = null, people = [], bots = [], direct = null, everyone = false, appId = null, onboardingStep = null, madeBy = null, botsJoinIn = false }) {
  const [chat] = await knex("conversations").insert({
    workspace_id: homeId,
    kind: kind ?? (direct ? "private" : "public"),
    title: direct ? null : title,
    everyone,
    bots_join_in: botsJoinIn,
    app_id: appId,
    onboarding_step: onboardingStep,
    made_by: madeBy ?? people[0] ?? null,
    direct_user_id: direct?.userId ?? null,
    direct_bot_id: direct?.botId ?? null
  }).returning("id");
  const peopleIds = [...new Set([...(direct ? [direct.userId] : []), ...people].map(String))];
  if (peopleIds.length) {
    await knex("chat_people").insert(peopleIds.map((userId) => ({ conversation_id: chat.id, workspace_id: homeId, user_id: userId })));
  }
  const botIds = [...new Set([...(direct ? [direct.botId] : []), ...bots].map(String))];
  const seats = botIds.length
    ? await knex("chat_bots").insert(botIds.map((botId, position) => ({ conversation_id: chat.id, workspace_id: homeId, bot_id: botId, position }))).returning(["id", "bot_id"])
    : [];
  return { id: String(chat.id), chatBotIds: new Map(seats.map((seat) => [String(seat.bot_id), String(seat.id)])) };
}

/**
 * Many chats in a home at once, as seedChat makes each, in a statement for their rows and one for each thousand of
 * their people and of their bots, however many chats there are: each `{ kind, title, people, bots, everyone, madeBy }`
 * as seedChat takes it (no direct chats). Their ids, in the order given.
 * @param {import("knex").Knex} knex
 * @param {string | number} homeId
 * @param {Array<{ kind?: "public" | "private", title?: string | null, people?: Array<string | number>, bots?: Array<string | number>,
 *   everyone?: boolean, madeBy?: string | number | null }>} chats
 * @returns {Promise<string[]>}
 */
export async function seedChats(knex, homeId, chats) {
  const rows = await knex("conversations").insert(chats.map(({ kind = "public", title = null, people = [], everyone = false, madeBy = null }) => ({
    workspace_id: homeId, kind, title, everyone, bots_join_in: false, app_id: null, onboarding_step: null, made_by: madeBy ?? people[0] ?? null,
    direct_user_id: null, direct_bot_id: null
  }))).returning("id");
  // PostgreSQL returns a multi-row insert's rows in the order of its VALUES.
  const ids = rows.map((row) => String(row.id));
  const people = chats.flatMap((chat, at) => [...new Set((chat.people ?? []).map(String))].map((userId) => ({ conversation_id: ids[at], workspace_id: homeId, user_id: userId })));
  if (people.length) await knex.batchInsert("chat_people", people, 1000);
  const bots = chats.flatMap((chat, at) => [...new Set((chat.bots ?? []).map(String))].map((botId, position) => ({ conversation_id: ids[at], workspace_id: homeId, bot_id: botId, position })));
  if (bots.length) await knex.batchInsert("chat_bots", bots, 1000);
  return ids;
}

/**
 * A message in a chat, as messages.append writes one: a person's (`userId`), a bot's (`botId`) or Mercbot's own.
 * @param {import("knex").Knex} knex
 * @param {{ homeId: string | number, chatId: string | number, kind?: string, body: object, userId?: string | number, botId?: string | number }} message
 */
export async function seedMessage(knex, { homeId, chatId, ...message }) {
  const [id] = await seedMessages(knex, { homeId, chatId, rows: [message] });
  return id;
}

/**
 * Many messages in one chat, in the order given, written in one statement: each `{ kind = "text", body, userId, botId }`
 * as seedMessage takes one, or in a chat of its own when it names one (`chatId`). Their ids, in that order.
 */
export async function seedMessages(knex, { homeId, chatId, rows }) {
  const inserted = await knex("messages").insert(rows.map(({ kind = "text", body, userId = null, botId = null, chatId: own = chatId }) => ({
    workspace_id: homeId,
    conversation_id: own,
    author_user_id: userId,
    author_bot_id: botId,
    role: userId != null ? "user" : botId != null ? "bot" : "system",
    kind,
    body: JSON.stringify(body)
  }))).returning("id");
  return inserted.map((row) => String(row.id));
}
