import assert from "node:assert/strict";
import test, { after } from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// One connection pool for the file, closed after every test's own cleanup has run.
const knex = await connectTestDatabase();
after(() => knex.destroy());

// The CHECK rules the migrations after the baseline added, kept by the database as well as by the code that writes the
// rows: a row past one, which no code of Mercbot's writes, is refused there too, naming the rule. Each test writes the
// row straight into the table, with a row the rule allows beside it, so the refusal is that rule's alone.

/** A home of its own with its person and a bot, gone when the test ends. */
async function setup(context) {
  const cleanup = cleanupStack(context);
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [person] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `ckr-${stamp}`, email: `ckr-${stamp}@example.com`, username: `ckr${stamp}`, display_name: "Rita" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: person.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `ckr-${stamp}`, name: `Rules ${stamp}`, owner_user_id: person.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  const homeId = String(home.id);
  const personId = String(person.id);
  const [bot] = await knex("bots").insert({ made_by: personId, workspace_id: homeId, name: "Scout", color: "#1E86FC" }).returning("id");
  return { knex, stamp, homeId, personId, botId: String(bot.id) };
}

/** A Private chat of the home with the bot's seat in it. */
async function chatWithSeat({ knex, homeId, personId, botId }) {
  const [chat] = await knex("conversations").insert({ workspace_id: homeId, kind: "private", title: "Desk", made_by: personId }).returning("id");
  const [seat] = await knex("chat_bots").insert({ conversation_id: chat.id, workspace_id: homeId, bot_id: botId, position: 0 }).returning("id");
  return { chatId: String(chat.id), seatId: String(seat.id) };
}

/** An app of the home. */
async function app({ knex, stamp, homeId }, slug = "ledger") {
  const id = `ck${stamp}${slug}`.slice(0, 24);
  await knex("apps").insert({ id, workspace_id: homeId, slug, name: "Ledger" });
  return id;
}

/** A connected account of the home's person. */
async function account({ knex, homeId, personId }, pluginId = "sedna") {
  const [row] = await knex("plugin_accounts").insert({ workspace_id: homeId, user_id: personId, plugin_id: pluginId, name: "Desk" }).returning("id");
  return String(row.id);
}

/** What refused writing `row` into `table`: `{ code, constraint }`, or null when it was written. */
async function refusal(knex, table, row) {
  const error = await knex(table).insert(row).then(() => null, (refused) => refused);
  return error ? { code: error.code, constraint: error.constraint ?? null } : null;
}

const CHECK = (constraint) => ({ code: "23514", constraint });

test("a picture waiting for its check comes from a screenshot or a saved file: another origin is refused by the database", async (context) => {
  const f = await setup(context);
  const row = { workspace_id: f.homeId, path: "Screenshots/1.png" };
  assert.equal(await refusal(f.knex, "media_checks", { ...row, origin: "saved_file" }), null);
  assert.deepEqual(await refusal(f.knex, "media_checks", { ...row, origin: "upload" }), CHECK("media_checks_origin_check"));
});

test("a person's pick of who they are at an app is asked or confirmed: another status is refused by the database", async (context) => {
  const f = await setup(context);
  const accountId = await account(f);
  const row = { workspace_id: f.homeId, account_id: accountId, user_id: f.personId, org: "acme", app_user_id: "203", app_user_name: "Sam Poe" };
  assert.deepEqual(await refusal(f.knex, "plugin_account_people", { ...row, status: "refused" }), CHECK("plugin_account_people_status_check"));
  assert.equal(await refusal(f.knex, "plugin_account_people", { ...row, status: "asked" }), null);
});

test("a connected account's request pace is Gentle, Normal, Fast or none: another is refused by the database", async (context) => {
  const f = await setup(context);
  const row = { workspace_id: f.homeId, user_id: f.personId, plugin_id: "gmail" };
  assert.equal(await refusal(f.knex, "plugin_accounts", { ...row, name: "None", pace: null }), null);
  assert.equal(await refusal(f.knex, "plugin_accounts", { ...row, name: "Fast", pace: "fast" }), null);
  assert.deepEqual(await refusal(f.knex, "plugin_accounts", { ...row, name: "Rapid", pace: "rapid" }), CHECK("plugin_accounts_pace_check"));
});

test("a home template's tag is a lowercase letter then lowercase letters or digits, two at least: another is refused by the database", async (context) => {
  const f = await setup(context);
  const row = (tag) => ({ workspace_id: f.homeId, tag, description: "Keeps the pantry", instructions: "Count the jars." });
  assert.equal(await refusal(f.knex, "home_templates", row("pantry2")), null);
  for (const tag of ["Pantry", "p", "2pantry", "pan-try", "pantry 2"]) {
    assert.deepEqual(await refusal(f.knex, "home_templates", row(tag)), CHECK("home_templates_tag_check"), tag);
  }
});

test("a bot follows a library template or a home template, never both: one with both is refused by the database", async (context) => {
  const f = await setup(context);
  const [template] = await f.knex("home_templates")
    .insert({ workspace_id: f.homeId, tag: "pantry", description: "Keeps the pantry", instructions: "Count the jars." })
    .returning("id");
  const bot = { made_by: f.personId, workspace_id: f.homeId, name: "Jars", color: "#1E86FC" };
  assert.equal(await refusal(f.knex, "bots", { ...bot, home_template_id: template.id }), null);
  assert.deepEqual(
    await refusal(f.knex, "bots", { ...bot, library_template: "general", home_template_id: template.id }),
    CHECK("bots_one_template_check")
  );
});

test("a piece of a bot's knowledge is text or a file: another kind is refused by the database", async (context) => {
  const f = await setup(context);
  const row = { workspace_id: f.homeId, bot_id: f.botId, title: "Menu", state: "ready" };
  assert.equal(await refusal(f.knex, "bot_knowledge", { ...row, kind: "file" }), null);
  assert.deepEqual(await refusal(f.knex, "bot_knowledge", { ...row, kind: "link" }), CHECK("bot_knowledge_kind_check"));
});

test("a piece of a bot's knowledge is reading, indexing, ready or failed: another state is refused by the database", async (context) => {
  const f = await setup(context);
  const row = { workspace_id: f.homeId, bot_id: f.botId, title: "Menu", kind: "text" };
  assert.equal(await refusal(f.knex, "bot_knowledge", { ...row, state: "indexing" }), null);
  assert.deepEqual(await refusal(f.knex, "bot_knowledge", { ...row, state: "done" }), CHECK("bot_knowledge_state_check"));
});

test("an entry of the home's common knowledge has more than spaces in it: an empty one, or one of spaces, is refused by the database", async (context) => {
  const f = await setup(context);
  assert.equal(await refusal(f.knex, "common_knowledge", { workspace_id: f.homeId, text: "We're away in August." }), null);
  for (const text of ["", "   "]) {
    assert.deepEqual(await refusal(f.knex, "common_knowledge", { workspace_id: f.homeId, text }), CHECK("common_knowledge_text_check"), JSON.stringify(text));
  }
});

test("an entry of the home's common knowledge has a character that isn't white space: one of only tabs and line breaks is refused by the database", async (context) => {
  const f = await setup(context);
  assert.equal(await refusal(f.knex, "common_knowledge", { workspace_id: f.homeId, text: "\tAway in August.\n" }), null);
  for (const text of ["\t", "\n", "\t \r\n"]) {
    assert.deepEqual(await refusal(f.knex, "common_knowledge", { workspace_id: f.homeId, text }), CHECK("common_knowledge_text_words"), JSON.stringify(text));
  }
});

test("a GitHub repository allowed for a task has its seat and its end, and one allowed always has neither: a mix is refused by the database", async (context) => {
  const f = await setup(context);
  const { seatId } = await chatWithSeat(f);
  const row = { workspace_id: f.homeId, bot_id: f.botId, user_id: f.personId, full_name: "acme/site" };
  const later = new Date(Date.now() + 3600000).toISOString();
  assert.equal(await refusal(f.knex, "bot_github_repos", { ...row, repository_id: 1, chat_bot_id: seatId, expires_at: later }), null);
  assert.equal(await refusal(f.knex, "bot_github_repos", { ...row, repository_id: 2 }), null);
  assert.deepEqual(await refusal(f.knex, "bot_github_repos", { ...row, repository_id: 3, chat_bot_id: seatId }), CHECK("bot_github_repos_task_check"));
  assert.deepEqual(await refusal(f.knex, "bot_github_repos", { ...row, repository_id: 4, expires_at: later }), CHECK("bot_github_repos_task_check"));
});

test("an allowed GitHub repository's name is owner/name: another is refused by the database", async (context) => {
  const f = await setup(context);
  const row = (repositoryId, fullName) => ({ workspace_id: f.homeId, bot_id: f.botId, user_id: f.personId, repository_id: repositoryId, full_name: fullName });
  assert.equal(await refusal(f.knex, "bot_github_repos", row(1, "acme-labs/site.v2_new")), null);
  for (const [index, fullName] of ["acme", "acme/site/docs", "-acme/site", "acme/", "acme site/x"].entries()) {
    assert.deepEqual(await refusal(f.knex, "bot_github_repos", row(index + 2, fullName)), CHECK("bot_github_repos_name_check"), fullName);
  }
});

test("a home's internet day never counts fewer than no bytes or connections: a negative count is refused by the database", async (context) => {
  const f = await setup(context);
  const day = { workspace_id: f.homeId, day: "2026-12-12" };
  assert.equal(await refusal(f.knex, "internet_days", { ...day, bytes_in: 0, bytes_out: 0, connections: 0 }), null);
  for (const column of ["bytes_in", "bytes_out", "connections"]) {
    assert.deepEqual(await refusal(f.knex, "internet_days", { ...day, day: "2026-12-11", [column]: -1 }), CHECK("internet_days_amounts_check"), column);
  }
  // A gateway giving back more connections than the day counted.
  await assert.rejects(
    f.knex("internet_days").where(day).update({ connections: f.knex.raw("connections - 2") }),
    CHECK("internet_days_amounts_check")
  );
});

test("a bot's connections in its minute never go below none: a negative count is refused by the database", async (context) => {
  const f = await setup(context);
  const row = { workspace_id: f.homeId, bot_id: f.botId, minute: 29_500_000 };
  assert.equal(await refusal(f.knex, "internet_minutes", { ...row, connections: 0 }), null);
  await assert.rejects(
    f.knex("internet_minutes").where({ bot_id: f.botId }).update({ connections: f.knex.raw("connections - 1") }),
    CHECK("internet_minutes_connections_check")
  );
});

test("an app job is a watch, a hand-off, a command, AI work or a picture: another kind is refused by the database", async (context) => {
  const f = await setup(context);
  const row = { workspace_id: f.homeId, bot_id: f.botId, title: "Answer the list", prompt: "Answer each." };
  for (const kind of ["watch", "handoff", "shell", "ai_batch", "ai_picture"]) assert.equal(await refusal(f.knex, "app_jobs", { ...row, kind }), null, kind);
  assert.deepEqual(await refusal(f.knex, "app_jobs", { ...row, kind: "email" }), CHECK("app_jobs_kind_check"));
});

test("a person's chat with an app's bot is Private and no app's own chat: a Public one, or an app's chat, is refused by the database", async (context) => {
  const f = await setup(context);
  const appId = await app(f);
  const chat = { workspace_id: f.homeId, made_by: f.personId, bot_app_id: appId };
  assert.deepEqual(await refusal(f.knex, "conversations", { ...chat, kind: "public", title: "Ledger" }), CHECK("conversations_bot_app_check"));
  assert.deepEqual(await refusal(f.knex, "conversations", { ...chat, kind: "public", app_id: appId }), CHECK("conversations_bot_app_check"));
  assert.equal(await refusal(f.knex, "conversations", { ...chat, kind: "private" }), null);
});

test("a bot's thought is at step 1 or later: step 0 is refused by the database", async (context) => {
  const f = await setup(context);
  const { chatId } = await chatWithSeat(f);
  const row = { workspace_id: f.homeId, bot_id: f.botId, chat_id: chatId, text: "Look up the menu first." };
  assert.equal(await refusal(f.knex, "bot_thoughts", { ...row, step: 1 }), null);
  assert.deepEqual(await refusal(f.knex, "bot_thoughts", { ...row, step: 0 }), CHECK("ck_bot_thoughts_step"));
});

test("a linked layer is a calendars or an address books record: another kind is refused by the database", async (context) => {
  const f = await setup(context);
  assert.equal(await refusal(f.knex, "layer_links", { workspace_id: f.homeId, kind: "address_books", record_id: "61" }), null);
  assert.deepEqual(await refusal(f.knex, "layer_links", { workspace_id: f.homeId, kind: "tasks", record_id: "62" }), CHECK("layer_links_kind_check"));
});

test("a home's tone is one of the five levels: another is refused by the database", async (context) => {
  const f = await setup(context);
  assert.deepEqual(await refusal(f.knex, "home_tones", { workspace_id: f.homeId, tone: "grumpy" }), CHECK("home_tones_tone_check"));
  assert.equal(await refusal(f.knex, "home_tones", { workspace_id: f.homeId, tone: "very_playful" }), null);
});

test("a bot's own tone is one of the five levels or none: another is refused by the database", async (context) => {
  const f = await setup(context);
  const bot = { made_by: f.personId, workspace_id: f.homeId, name: "Jolly", color: "#1E86FC" };
  assert.equal(await refusal(f.knex, "bots", { ...bot, tone: "serious" }), null);
  assert.equal(await refusal(f.knex, "bots", { ...bot, tone: null }), null);
  assert.deepEqual(await refusal(f.knex, "bots", { ...bot, tone: "grumpy" }), CHECK("bots_tone_check"));
});

test("a computer's start ends started, failed, retried or abandoned: another outcome is refused by the database", async (context) => {
  const f = await setup(context);
  const { chatId } = await chatWithSeat(f);
  const start = { conversation_id: chatId, workspace_id: f.homeId, server_id: "server-a", cold: false, started_at: "2026-12-12T10:00:00Z", ended_at: "2026-12-12T10:00:09Z" };
  assert.equal(await refusal(f.knex, "computer_starts", { ...start, outcome: "abandoned" }), null);
  assert.deepEqual(await refusal(f.knex, "computer_starts", { ...start, outcome: "crashed" }), CHECK("computer_starts_outcome"));
});

test("a computer's start has an outcome exactly when it has ended: one without the other is refused by the database", async (context) => {
  const f = await setup(context);
  const { chatId } = await chatWithSeat(f);
  const start = { conversation_id: chatId, workspace_id: f.homeId, server_id: "server-a", cold: true, started_at: "2026-12-12T10:00:00Z" };
  assert.deepEqual(await refusal(f.knex, "computer_starts", { ...start, ended_at: "2026-12-12T10:00:09Z" }), CHECK("computer_starts_ended"));
  assert.deepEqual(await refusal(f.knex, "computer_starts", { ...start, outcome: "started" }), CHECK("computer_starts_ended"));
  assert.equal(await refusal(f.knex, "computer_starts", start), null, "one under way has neither");
});
