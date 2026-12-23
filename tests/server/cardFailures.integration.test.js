import assert from "node:assert/strict";
import test, { after } from "node:test";
import { startIntegrations } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testBot } from "../support/homes.mjs";
import { startBotsService } from "../support/botDoubles.mjs";
import { memberOptions, startBotParts } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// What a person's card shows when the work it approved, or the draft it sent, had no answer from its app or an
// uncertain one (quality pass, 2026-12-06): the app's trouble in words a bot passes on and a person acts on, never
// fetch's or the app's own; a change the app may have made all the same never said not to have happened, and a draft
// card waits marked so, to be looked at before it's sent again.

const { ConnectionError } = await import("../../packages/integrations/src/server/oauth.js");
const { APPROVAL_OPTIONS } = await import("../../packages/bots/src/server/botActions.js");

// One connection and the bots' parts for the file, stopped after every test's own cleanup has run: each test has its own
// bot, its chat and its cards, and starts its own bots service with the answers it needs.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const parts = await startBotParts(knex, fileCleanup);
const userId = (await knex("users").orderBy("id").first())?.id;

async function setup(context) {
  assert.ok(userId, "the test database needs a user row");
  const bot = await testBot(knex, userId, { name: "Cards" });
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex("bots").where({ id: bot.id }).del());
  const as = () => memberOptions({ userId, homeId: bot.workspace_id });
  const start = (options) => startBotsService(cleanup, { knex, ...parts, reply: async () => ({ text: "ok", transcript: [] }), ...options });
  const botPosts = async (kind, body) =>
    (await knex("messages").insert({ workspace_id: bot.workspace_id, conversation_id: bot.conversation_id, author_bot_id: bot.id, role: "bot", kind, body }).returning("*"))[0];
  /** An approval card for `action`, as a turn's attempt parks one. */
  const approval = (action) => botPosts("choice", { purpose: "approval", question: "Shall I?", options: APPROVAL_OPTIONS, multi: false, chosen: null, action });
  /** One of the person's connected accounts in the bot's home, removed after the test. */
  const connected = async (pluginId) => {
    const [account] = await knex("plugin_accounts").insert({ user_id: userId, workspace_id: bot.workspace_id, plugin_id: pluginId, name: "", status: "connected", label: "pat@example.com" }).returning("*");
    cleanup.after(() => knex("plugin_accounts").where({ id: account.id }).del());
    return account;
  };
  /** The integrations a turn reads, with `catalogue` as the apps and `accessToken` as each account's key. */
  const integrationsWith = async (catalogue, accessToken) => ({
    ...(await startIntegrations(knex, cleanup, { catalogue })).integrations,
    connections: { accessToken },
    skills: async () => []
  });
  return { knex, bot, as, start, botPosts, approval, connected, integrationsWith, cleanup };
}

/** Google's answers as a stand-in: `answer(url, options)` for each request, in place of fetch, put back after. */
function googleAnswers(context, answer) {
  routeFetch(context, {}, { otherwise: (_url, { url, options }) => answer(url, options) });
}

/** The line the card's answer added, as the chat shows it. */
const lineOf = (answered) => answered.messages.find((message) => message.kind === "event")?.body;

test("an approved change whose sign-in the app didn't renew says the app's words, never that Mercbot failed", async (context) => {
  const { bot, as, start, approval, connected, integrationsWith } = await setup(context);
  await connected("google-calendar");
  const integrations = await integrationsWith([{ id: "google-calendar", name: "Google Calendar" }], async () => {
    throw new ConnectionError(502, "Google Calendar didn't renew the sign-in. Try again in a few minutes.", { code: "integrations_renewal_failed" });
  });
  const bots = start({ integrations, env: { ...testServerEnv(), APP_ENV: "test" } });
  const card = await approval({ id: "add_calendar_event", args: { title: "Lunch", start: "2026-12-08T13:00", end: "2026-12-08T14:00", timeZone: "Australia/Perth", attendees: [] } });
  const answered = await bots.chat.answerChoice(bot.conversation_id, card.id, ["Go ahead"], as());
  assert.deepEqual(lineOf(answered), {
    text: "That didn't work",
    detail: "That didn't work: Google Calendar didn't renew the sign-in. Try again in a few minutes."
  });
});

test("an approved change the app answered with trouble isn't said not to have happened: the line says to look first", async (context) => {
  const { bot, as, start, approval, connected, integrationsWith } = await setup(context);
  await connected("google-calendar");
  googleAnswers(context, async (_url, options) => (options.method === "POST"
    ? new Response(JSON.stringify({ error: { message: "Backend Error" } }), { status: 503 })
    : new Response(JSON.stringify({ timeZone: "Australia/Perth" }), { status: 200 })));
  const integrations = await integrationsWith([{ id: "google-calendar", name: "Google Calendar" }], async () => accessOf("key"));
  const bots = start({ integrations, env: { ...testServerEnv(), APP_ENV: "test" } });
  const card = await approval({ id: "add_calendar_event", args: { title: "Lunch", start: "2026-12-08T13:00", end: "2026-12-08T14:00", timeZone: "Australia/Perth", attendees: [] } });
  const answered = await bots.chat.answerChoice(bot.conversation_id, card.id, ["Go ahead"], as());
  assert.deepEqual(lineOf(answered), {
    text: "It isn't known whether that was done",
    detail: "Google had a problem just now, so it isn't known whether this was done. Say so plainly, and look at it in Google " +
      "(read it again) before trying it again: trying again could do it twice."
  });
});

// Connect apps' per-app switches hold when the person says yes, not only when the bot asked: an action an owner switched
// off for the card's app since it was made isn't run, and its line says so, for the bot to tell the person.
test("an approved change switched off for its app in Connect accounts since its card was made isn't run, and its line says so", async (context) => {
  const { knex, bot, as, start, approval, connected, integrationsWith, cleanup } = await setup(context);
  await connected("google-calendar");
  await knex("plugin_actions_off").insert({ workspace_id: bot.workspace_id, plugin_id: "google-calendar", action_id: "add_calendar_event" });
  cleanup.after(() => knex("plugin_actions_off").where({ workspace_id: bot.workspace_id, plugin_id: "google-calendar" }).del());
  const asked = [];
  googleAnswers(context, async (url, options) => {
    asked.push(`${options.method || "GET"} ${new URL(url).pathname}`);
    return new Response(JSON.stringify({ timeZone: "Australia/Perth" }), { status: 200 });
  });
  const catalogue = [{ id: "google-calendar", name: "Google Calendar", actions: [{ id: "add_calendar_event", name: "Add events" }] }];
  const integrations = await integrationsWith(catalogue, async () => accessOf("key"));
  const bots = start({ integrations, env: { ...testServerEnv(), APP_ENV: "production" } });
  const card = await approval({ id: "add_calendar_event", args: { title: "Lunch", start: "2026-12-08T13:00", end: "2026-12-08T14:00", timeZone: "Australia/Perth", attendees: [] } });
  const answered = await bots.chat.answerChoice(bot.conversation_id, card.id, ["Go ahead"], as());
  assert.deepEqual(lineOf(answered), {
    text: "That didn't work",
    detail: "That didn't work: This action is switched off for Google Calendar in this home's Connect accounts, so it wasn't run; " +
      "don't do it there, nor on its website. Say so plainly in one line, and that an owner or admin of the home can switch it " +
      "on in Connect accounts (the app's Tools). Don't blame the account and don't ask which account."
  });
  assert.deepEqual(asked, [], "nothing reached Google");
});

test("Send on an email draft whose mailbox's sending was switched off since it was written sends nothing, saying so", async (context) => {
  const { knex, bot, as, start, botPosts, connected, integrationsWith, cleanup } = await setup(context);
  await connected("gmail");
  await knex("plugin_actions_off").insert({ workspace_id: bot.workspace_id, plugin_id: "gmail", action_id: "send_draft" });
  cleanup.after(() => knex("plugin_actions_off").where({ workspace_id: bot.workspace_id, plugin_id: "gmail" }).del());
  const asked = [];
  googleAnswers(context, async (url) => {
    asked.push(new URL(url).host);
    return new Response(JSON.stringify({ id: "m1" }), { status: 200 });
  });
  const catalogue = [{ id: "gmail", name: "Gmail", actions: [{ id: "send_draft", name: "Send drafts" }] }];
  const integrations = await integrationsWith(catalogue, async () => accessOf("key"));
  const bots = start({ integrations, env: { ...testServerEnv(), APP_ENV: "production" } });
  const card = await botPosts("draft", { to: "ana@example.com", via: "Gmail", from: "pat@example.com", subject: "Lunch", text: "1pm?", status: "pending" });
  await assert.rejects(bots.chat.settleDraft(bot.conversation_id, card.id, { action: "send" }, as()), {
    statusCode: 403,
    code: "bots_draft_send_switched_off",
    message: "Sending drafts is switched off for Gmail in this home's Connect accounts, so it wasn't sent. An owner or admin can switch it on there."
  });
  assert.deepEqual(asked, [], "nothing reached Gmail");
  assert.equal((await knex("messages").where({ id: card.id }).first()).body.status, "pending", "the card waits to be sent once it's on again");
});

test("an approved web step whose computer didn't answer in time says it isn't known whether it was done, never fetch's words", async (context) => {
  const { bot, as, start, approval } = await setup(context);
  const computer = {
    status: async () => ({ state: "awake" }),
    hold: async () => {},
    act: async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }
  };
  const bots = start({ computer, env: { ...testServerEnv(), APP_ENV: "test" } });
  const card = await approval({ id: "use_web_page", args: { instruction: "Click Post" } });
  const answered = await bots.chat.answerChoice(bot.conversation_id, card.id, ["Go ahead"], as());
  assert.deepEqual(lineOf(answered), {
    text: "It isn't known whether that was done",
    detail: "The bot's computer didn't answer in time, so it isn't known whether this was done. Say so plainly, and look at it " +
      "in the bot's computer (read it again) before trying it again: trying again could do it twice."
  });
});

test("Send on an email draft whose mailbox didn't answer in time says to look before sending again, and the card waits marked so", async (context) => {
  const { knex, bot, as, start, botPosts, connected, integrationsWith } = await setup(context);
  await connected("gmail");
  googleAnswers(context, async () => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  });
  const integrations = await integrationsWith([{ id: "gmail", name: "Gmail" }], async () => accessOf("key"));
  const bots = start({ integrations, env: { ...testServerEnv(), APP_ENV: "production" } });
  const card = await botPosts("draft", { to: "ana@example.com", via: "Gmail", from: "pat@example.com", subject: "Lunch", text: "1pm?", status: "pending" });
  await assert.rejects(bots.chat.settleDraft(bot.conversation_id, card.id, { action: "send" }, as()), {
    statusCode: 502,
    code: "bots_draft_send_unsure",
    message: "Google didn't answer in time, so it isn't known whether this was done. Look in Google before trying again."
  });
  const { status, unsure } = (await knex("messages").where({ id: card.id }).first()).body;
  assert.deepEqual({ status, unsure }, { status: "pending", unsure: true });
});

// One address connected in two mail apps (Gmail and Outlook): the draft names the app it's from (`via`), so Send uses
// that mailbox, never refusing it as not connected (2026-12-06).
test("Send on an email draft from an address connected in two mail apps goes from the draft's own app", async (context) => {
  const { knex, bot, as, start, botPosts, connected, integrationsWith } = await setup(context);
  await connected("gmail");
  await connected("outlook");
  const asked = [];
  googleAnswers(context, async (url) => {
    asked.push(new URL(url).host);
    return new Response(JSON.stringify({ id: "m1" }), { status: 200 });
  });
  const integrations = await integrationsWith([{ id: "gmail", name: "Gmail" }, { id: "outlook", name: "Outlook" }], async () => accessOf("key"));
  const bots = start({ integrations, env: { ...testServerEnv(), APP_ENV: "production" } });
  const card = await botPosts("draft", { to: "ana@example.com", via: "Gmail", from: "pat@example.com", subject: "Lunch", text: "1pm?", status: "pending" });
  const sent = await bots.chat.settleDraft(bot.conversation_id, card.id, { action: "send" }, as());
  assert.equal(sent.messages[0].body.status, "sent");
  assert.deepEqual(asked, ["gmail.googleapis.com"], "from Gmail, never Outlook");
  assert.equal((await knex("messages").where({ id: card.id }).first()).body.status, "sent");
});
