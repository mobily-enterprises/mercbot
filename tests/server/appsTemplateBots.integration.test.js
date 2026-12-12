import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, botsOf } from "../support/appsHome.mjs";
import { NO_CONNECTED_APPS, membersOn } from "../support/appsFeatures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { __testables, useTemplate } from "../../packages/apps/src/server/templates.js";

// Templates come with their natural bot from the library (D-148), the apps' side, on the test database: installing a
// template asks the bots for the home's bot on its library template and keeps the one it's given; an app that follows
// its template takes the bot the template now comes with, once, and the home's Activity says so; and the app's own bot
// introduces itself in a person's chat with it when it joins that chat. The bots' side is a stand-in here, answering as
// the bots do: the home's bot on a library template, made the first time (botTeams.appBot, teams.integration.test.js), and
// whether the app's bot joined the person's chat now (records.chats.appBotChat, appBotChats.integration.test.js).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const NAMES = Object.freeze({ "weekly-meal-planner": "Pantry", "money-check-in": "Nest Egg" });

/**
 * A home with Otto (its main bot); the bots' answer for an app's bot, kept to be read (`asked`), and the person's chat
 * with an app's bot answering `joined` as `chat.joined` says, with the messages put in it kept (`said`).
 */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const bots = botsOf(knex);
  const asked = [];
  const said = [];
  const chat = { joined: null };
  let home = null;
  const appBot = async (slug) => {
    asked.push(slug);
    const had = await knex("bots").where({ workspace_id: home.workspaceId, library_template: slug }).first("id", "name");
    if (had) return { id: String(had.id), name: had.name };
    const [made] = await knex("bots").insert({ workspace_id: home.workspaceId, made_by: home.userId, name: NAMES[slug], color: "#0B7A5B", library_template: slug }).returning("id");
    return { id: String(made.id), name: NAMES[slug], made: true };
  };
  const faces = async () => (await knex("bots").where({ workspace_id: home.workspaceId }).orderBy("id"))
    .map((row) => ({ id: String(row.id), name: row.name, color: row.color, shape: row.shape, main: row.name === "Otto", archived: false }));
  const records = {
    ...bots,
    directory: { ...bots.directory, homeBotFaces: faces },
    chats: { ...membersOn(knex), appBotChat: async (input) => ({ id: "900", ...input, joined: chat.joined }) },
    messages: { append: async (chatId, messages) => said.push(...messages.map((message) => ({ chatId, ...message }))) }
  };
  home = await appsHome(cleanup, { slug: "apps-tpl-bots", knex, records, extras: { inputs: { "mercbot.app-connected": { ...NO_CONNECTED_APPS, appBot } } } });
  const otto = String((await knex("bots").insert({ workspace_id: home.workspaceId, made_by: home.userId, name: "Otto", color: "#1E86FC" }).returning("id"))[0].id);
  const actor = { type: "person", id: home.userId, name: "Pat" };
  return { knex, home, asked, said, chat, otto, actor };
}

const botOfApp = async (knex, appId) => String((await knex("apps").where({ id: appId }).first("bot_id")).bot_id ?? "");

test("Recipes and Meal planner each ask for Pantry by its library template and keep the home's one Pantry", async (context) => {
  const { knex, home, asked, actor } = await setup(context);
  const recipes = await home.apps.installTemplate(home.ctx(actor), "recipes", {});
  const meals = await home.apps.installTemplate(home.ctx(actor), "meal_planner", {});
  assert.deepEqual([recipes.errors, meals.errors], [[], []]);
  assert.deepEqual(asked, ["weekly-meal-planner", "weekly-meal-planner"]);
  const pantry = await knex("bots").where({ workspace_id: home.workspaceId, library_template: "weekly-meal-planner" }).pluck("id");
  assert.equal(pantry.length, 1, "one Pantry in the home");
  assert.deepEqual([await botOfApp(knex, recipes.app.id), await botOfApp(knex, meals.app.id)], [String(pantry[0]), String(pantry[0])]);
  // The install names the bot it came with, so the page can say so (UX pass).
  assert.deepEqual([recipes.bot, meals.bot], [{ id: String(pantry[0]), name: "Pantry" }, { id: String(pantry[0]), name: "Pantry" }]);
});

// Since D-162 an app takes its template's update when an owner or admin presses Update, so the note is theirs.
test("an app updated to its template's new version takes the bot the template now comes with, once, and the home's Activity says so", async (context) => {
  const { knex, home, asked, actor } = await setup(context);
  const { apps } = home.apps;
  const { app } = await home.apps.installTemplate(home.ctx(actor), "budget", {});
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, home.options);
  // Made before Budget came with Nest Egg: no bot, at the version the template had then.
  const { bot: _bot, ...before } = __testables.TEMPLATES.find((template) => template.key === "budget");
  await knex("apps").where({ id: app.id }).update({ bot_id: null, template_version: __testables.templateVersionOf(before) });
  asked.length = 0;

  assert.deepEqual(await home.apps.takeTemplateUpdate(app.slug, actor, home.options), { updated: true, forked: false });
  const nestEgg = String((await knex("bots").where({ workspace_id: home.workspaceId, library_template: "money-check-in" }).first("id")).id);
  assert.deepEqual([asked, await botOfApp(knex, app.id)], [["money-check-in"], nestEgg], "it has the home's Nest Egg");
  const notes = () => knex("audit_events").where({ workspace_id: home.workspaceId, action: "app" }).whereRaw("jsonb_exists(changes, 'appBot')").select("actor", "via", "changes");
  assert.deepEqual(await notes(), [{
    actor: { type: "person", id: String(home.userId), name: "Pat" },
    via: { kind: "app", appId: app.id },
    changes: { appBot: { app: "Budget", bot: "Nest Egg", botId: nestEgg } }
  }]);

  // A later version of the template doesn't add it again, nor say so again.
  await knex("apps").where({ id: app.id }).update({ template_version: "older" });
  await home.apps.takeTemplateUpdate(app.slug, actor, home.options);
  assert.deepEqual([asked, (await notes()).length], [["money-check-in"], 1]);
});

/**
 * The template `key` coming with `bots` (D-297) for this test, in place of its own, which comes back when the test ends:
 * the test's process reads the templates as the server does.
 */
function withBots(context, key, bots) {
  const own = __testables.TEMPLATES.find((template) => template.key === key);
  const { bot: _bot, bots: _bots, ...rest } = own;
  useTemplate({ ...rest, bots });
  context.after(() => useTemplate(own));
}
const botIdsOn = async (knex, home, slug) => (await knex("bots").where({ workspace_id: home.workspaceId, library_template: slug }).pluck("id")).map(String);

// A ready-made app may come with several bots (D-297): installing it asks for each, in order, the home's one on each
// library template, and its own bot, the one answering in it, is the first.
test("a two-bot template installs both bots, its app's own bot the first, and later installs reuse the home's ones", async (context) => {
  const { knex, home, asked, actor } = await setup(context);
  withBots(context, "recipes", ["weekly-meal-planner", "money-check-in"]);
  const recipes = await home.apps.installTemplate(home.ctx(actor), "recipes", {});
  assert.deepEqual(recipes.errors, []);
  assert.deepEqual(asked, ["weekly-meal-planner", "money-check-in"]);
  const [pantry] = await botIdsOn(knex, home, "weekly-meal-planner");
  const [nestEgg] = await botIdsOn(knex, home, "money-check-in");
  assert.equal(await botOfApp(knex, recipes.app.id), pantry, "its own bot is the first");
  assert.deepEqual([recipes.bot, recipes.bots], [{ id: pantry, name: "Pantry" }, [{ id: pantry, name: "Pantry" }, { id: nestEgg, name: "Nest Egg" }]]);

  const budget = await home.apps.installTemplate(home.ctx(actor), "budget", {});
  const meals = await home.apps.installTemplate(home.ctx(actor), "meal_planner", {});
  assert.deepEqual([await botIdsOn(knex, home, "weekly-meal-planner"), await botIdsOn(knex, home, "money-check-in")], [[pantry], [nestEgg]], "one of each in the home");
  assert.deepEqual([await botOfApp(knex, budget.app.id), await botOfApp(knex, meals.app.id)], [nestEgg, pantry]);
});

// An app following its template takes a bot the template now lists after its own (D-297): the home's, made if it hasn't
// one and then told once in its Activity; the app's own bot stays the one answering in it.
test("an app updated to a template that lists a second bot brings it to the home, keeps its own bot, and says so once", async (context) => {
  const { knex, home, asked, actor } = await setup(context);
  const { apps } = home.apps;
  const { app } = await home.apps.installTemplate(home.ctx(actor), "budget", {});
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, home.options);
  const [nestEgg] = await botIdsOn(knex, home, "money-check-in");
  withBots(context, "budget", ["money-check-in", "weekly-meal-planner"]);
  asked.length = 0;

  assert.deepEqual(await home.apps.takeTemplateUpdate(app.slug, actor, home.options), { updated: true, forked: false });
  const pantry = await botIdsOn(knex, home, "weekly-meal-planner");
  assert.equal(pantry.length, 1, "the home has Pantry");
  assert.deepEqual([asked, await botOfApp(knex, app.id)], [["weekly-meal-planner"], nestEgg], "its own bot is still Nest Egg");
  const notes = () => knex("audit_events").where({ workspace_id: home.workspaceId, action: "app" }).whereRaw("jsonb_exists(changes, 'appBot')").pluck("changes");
  assert.deepEqual(await notes(), [{ appBot: { app: "Budget", bot: "Pantry", botId: pantry[0] } }]);

  // A later version asks for it again and finds the home's: no second Pantry, no second note.
  await knex("apps").where({ id: app.id }).update({ template_version: "older" });
  await home.apps.takeTemplateUpdate(app.slug, actor, home.options);
  assert.deepEqual([asked, await botIdsOn(knex, home, "weekly-meal-planner"), (await notes()).length], [["weekly-meal-planner", "weekly-meal-planner"], pantry, 1]);
});

test("an app's own bot introduces itself in a person's chat with it as it joins, and the home's main bot doesn't", async (context) => {
  const { knex, home, said, chat, actor } = await setup(context);
  const { apps, appBots } = home.apps;
  const { app } = await home.apps.installTemplate(home.ctx(actor), "budget", {});
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, home.options);
  const nestEgg = await botOfApp(knex, app.id);

  chat.joined = "made";
  await appBots.botChat(app.slug, home.options);
  chat.joined = "seated";
  await appBots.botChat(app.slug, home.options);
  chat.joined = null;
  await appBots.botChat(app.slug, home.options);
  assert.deepEqual(said, [
    { chatId: "900", kind: "text", role: "bot", authorBotId: nestEgg, body: { text: "I'm Nest Egg, and I come with Budget: ask me anything about it, or about what's on your screen." } },
    { chatId: "900", kind: "text", role: "bot", authorBotId: nestEgg, body: { text: "I'm Nest Egg: I come with Budget now. Ask me anything about it, or about what's on your screen." } }
  ], "a new chat, then a chat it joined, then nothing once it's there");

  // An app without a bot of its own talks with the home's main bot, which needs no introduction.
  const { app: journal } = await home.apps.installTemplate(home.ctx(actor), "journal", {});
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, journal.slug, {}, home.options);
  chat.joined = "made";
  await appBots.botChat(journal.slug, home.options);
  assert.equal(said.length, 2);
});
