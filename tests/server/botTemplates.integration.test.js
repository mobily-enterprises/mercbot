import assert from "node:assert/strict";
import test, { after } from "node:test";
import { templateOf } from "../../packages/bots/src/server/botTemplate.js";
import { GALLERY, LIBRARY } from "../../packages/bots/src/server/templates.js";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { queriesAndAnswer, queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// Bot templates (D-43, D-98) on chats (D-112): the curated gallery, a bot made with New bot or added from a template,
// a template a link opens, and changing the template a bot points at. A new bot is a member of the home that greets
// its maker in their direct chat with it; a changed one says so in the changer's.

const knex = await connectTestDatabase();
after(() => knex.destroy());

// Two of Connect apps' entries, as the catalogue gives them: one with an open-set logo, one with its maker's own icon.
const APPS = {
  "google-calendar": { id: "google-calendar", name: "Google Calendar", logo: "googlecalendar" },
  outlook: { id: "outlook", name: "Outlook", logoImage: "/api/plugins/outlook/logo.png" }
};
const integrations = { app: (id) => APPS[id] || null };
// A template's page is public: a visitor who hasn't signed in reads it too.
const visitor = requestContextOptions({});
// What Pantry's template says it does, after its greeting's "Hi {firstName}, I'm {name}.": the test database's first
// person is Test User 1.
const PANTRY_DOES = "I plan the week's dinners and write the shopping list, grouped by aisle. Tell me what you need, for example \"plan dinners for this week\", \"what can I make with chicken and rice?\" or \"we're vegetarian on Mondays\".";

// A shared bot's Getting started skill, which a home template needs (D-203).
const GETTING_STARTED = { name: "Getting started", description: "What to know first.", instructions: "There is no interview. Ask what you need." };

/** The person's direct chat with a bot and its messages, oldest first. */
async function directOf(person, botId) {
  const chat = await knex("conversations").where({ direct_user_id: person, direct_bot_id: botId }).first();
  const messages = chat ? await knex("messages").where({ conversation_id: chat.id }).orderBy("id") : [];
  return { chat, messages };
}

test("the gallery lists Mercbot's own templates, and a template's page shows all it gives a bot", async (context) => {
  const kit = await startSurfaces(knex, context, { integrations });
  const gallery = kit.templates.templateGallery();
  assert.deepEqual(gallery.templates.map((entry) => entry.slug), GALLERY.map((template) => template.slug), "every one of Mercbot's own, in its order");
  assert.ok(gallery.templates.every((entry) => entry.creator === "the Mercbot team" && entry.team === true), "curated: the team's only");
  assert.equal(gallery.templates.some((entry) => "instructions" in entry), false, "the list carries summaries only");
  const planner = await kit.templates.templateDetails("weekly-meal-planner", visitor);
  assert.equal(planner.name, "Pantry");
  const meals = LIBRARY.get("weekly-meal-planner");
  assert.equal(planner.instructions, meals.instructions, "its instructions, whole");
  assert.deepEqual(planner.skills, meals.skills.map(({ name, description, instructions }) => ({ name, description, steps: instructions })), "every skill's full steps (D-43)");
  assert.deepEqual(planner.apps, [{ id: "google-calendar", name: "Google Calendar" }, { id: "outlook", name: "Outlook", logoImage: "/api/plugins/outlook/logo.png" }]);
  await assert.rejects(kit.templates.templateDetails("no-such-template", visitor), { statusCode: 404, code: "bots_template_not_found", message: "There's no bot template at that link." });
});

test("adding from a template makes a member of the home pointing at it, greeting its maker in their direct chat", async (context) => {
  const kit = await startSurfaces(knex, context, { integrations });
  const { homeId, anna, ben, as } = await seedHome(knex, context);
  // The server's clock, which the bot's template_since is taken from, held at a moment of the test's.
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-01T09:00:00.000Z") });
  const bot = await kit.templates.addFromTemplate("weekly-meal-planner", "Anna Rossi", as("anna"));
  context.mock.timers.reset();
  assert.equal(bot.name, "Pantry");
  assert.deepEqual(bot.template, { tag: "meals", source: "library", description: bot.template.description });
  assert.deepEqual([bot.hasAdditions, bot.madeBy, bot.madeByName, bot.isMain, bot.archivedAt], [false, anna, "you", false, null]);
  const row = await knex("bots").where({ id: bot.id }).first();
  assert.equal(bot.createdAt, row.created_at.toISOString(), "when it was made, for the sidebar's N more");
  assert.deepEqual([row.library_template, row.home_template_id, row.additions], ["weekly-meal-planner", null, ""], "it points at the template; nothing is copied");
  assert.equal(row.template_since.toISOString(), "2026-12-01T09:00:00.000Z", "on its template since it was added");
  assert.deepEqual((await templateOf(row, kit.records.homeTemplates, as("anna"))).skills.map((skill) => skill.name), LIBRARY.get("weekly-meal-planner").skills.map((skill) => skill.name));

  const { chat, messages } = await directOf(anna, bot.id);
  assert.deepEqual([chat.kind, chat.onboarding_step, String(chat.workspace_id)], ["private", null, homeId], "its direct chat: Private, no generic script");
  assert.deepEqual(messages.map((message) => message.kind), ["timestamp", "text"]);
  assert.equal(messages[1].body.text, `Hi Test, I'm Pantry. ${PANTRY_DOES}`, "the template's greeting, with the person's first name");
  assert.equal(String(messages[1].author_bot_id), bot.id, "the bot's own message");
  assert.equal((await knex("chat_bots").where({ bot_id: bot.id })).length, 1, "it's in no other chat");
  assert.equal(await knex("conversations").where({ direct_user_id: ben, direct_bot_id: bot.id }).first(), undefined, "Ben's chat with it comes on his [Message]");
  const heard = kit.calls.told.find((notice) => notice.event.type === "bot");
  assert.deepEqual([heard.event, heard.keys.sort()], [{ type: "bot", botId: bot.id, change: "created" }, [anna, ben].sort()]);
  // Anna's other pages hear of her new chat, and no one else's.
  const opened = kit.calls.told.filter((notice) => notice.event.type === "chat");
  assert.deepEqual(opened.map((notice) => [notice.event, notice.keys]), [[{ type: "chat", chatId: String(chat.id), change: "created", homeId }, [anna]]]);
});

test("New bot makes a general bot that introduces itself, or one on the template chosen, greeting", async (context) => {
  const kit = await startSurfaces(knex, context, { integrations });
  const { homeId, anna, as } = await seedHome(knex, context);
  const general = await kit.templates.createBot({ name: "Juno", shape: "cloud", color: "#14C16F" }, as("anna"));
  assert.deepEqual([general.name, general.template.tag, general.madeBy], ["Juno", "general", anna]);
  const first = await directOf(anna, general.id);
  assert.equal(first.chat.onboarding_step, "intro-greet", "it introduces itself when Anna first opens it");
  assert.deepEqual(kit.calls.told.filter((notice) => notice.event.type === "chat").map((notice) => [notice.event, notice.keys]),
    [[{ type: "chat", chatId: String(first.chat.id), change: "created", homeId }, [anna]]], "her other pages hear of the new chat");
  assert.deepEqual(first.messages.map((message) => message.kind), ["timestamp"]);

  const chef = await kit.templates.createBot({ name: "Chef", shape: "cloud", color: "#14C16F", template: { library: "weekly-meal-planner" } }, as("anna"));
  const second = await directOf(anna, chef.id);
  assert.equal(second.chat.onboarding_step, null);
  assert.equal(second.messages.at(-1).body.text, `Hi Test, I'm Chef. ${PANTRY_DOES}`, "its template's greeting, as the bot it is");
  await assert.rejects(kit.templates.createBot({ name: "Odd", shape: "cloud", color: "#123456" }, as("anna")), { statusCode: 400, code: "bots_colour_unknown" });
  await assert.rejects(kit.templates.createBot({ name: " ", shape: "cloud", color: "#14C16F" }, as("anna")), { statusCode: 400, code: "bots_name_missing" });
});

test("a template a link opens is found through the templates links open, and adding from it makes a home template", async (context) => {
  const asked = [];
  const linked = {
    slug: "a1b2c3", name: "Pantry", color: "#14C16F", shape: "puff", description: "Plans meals.", creator: "The Mercbot Team",
    greeting: "", instructions: "Plan the evening meals.", skills: [GETTING_STARTED], routines: [], apps: [], updatedAt: "2026-11-12T10:00:00.000Z"
  };
  const templateLinks = { find: async (code, options) => (asked.push([code, Boolean(options.context)]), code === linked.slug ? linked : null) };
  const kit = await startSurfaces(knex, context, { integrations, templateLinks });
  const { anna, as } = await seedHome(knex, context);
  assert.equal((await kit.templates.templateDetails("pantry", visitor)).slug, "weekly-meal-planner", "a template's bot name works in its address");
  const shown = await kit.templates.templateDetails("a1b2c3", visitor);
  assert.deepEqual([shown.name, shown.creator, "team" in shown, shown.tested, shown.updatedAt], ["Pantry", "The Mercbot Team", false, null, linked.updatedAt]);
  assert.equal(kit.templates.templateGallery().templates.some((entry) => entry.slug === "a1b2c3"), false, "never listed in the gallery");
  await assert.rejects(kit.templates.templateDetails("no-such-link", visitor), { statusCode: 404, code: "bots_template_not_found" });
  const bot = await kit.templates.addFromTemplate("a1b2c3", "Anna", as("anna"));
  assert.deepEqual([bot.name, bot.template.source, bot.template.tag, bot.template.description], ["Pantry", "home", "pantry", "Plans meals."]);
  assert.deepEqual(asked, [["a1b2c3", true], ["no-such-link", true], ["a1b2c3", true]], "asked only for codes that aren't Mercbot's own");
  const row = await knex("bots").where({ id: bot.id }).first();
  const home = await knex("home_templates").where({ id: row.home_template_id }).first();
  assert.deepEqual([String(home.workspace_id), home.tag, home.instructions, String(home.created_by)], [String(row.workspace_id), "pantry", "Plan the evening meals.", anna]);
  const again = await kit.templates.addFromTemplate("a1b2c3", "Anna", as("anna"));
  assert.equal(again.template.tag, "pantry2", "a second one gets a free tag of its own");
  const listed = (await kit.templates.homeTemplates(as("anna"))).templates.filter((entry) => ["pantry", "pantry2"].includes(entry.tag));
  assert.deepEqual(listed.map((entry) => [entry.tag, entry.usedBy]), [["pantry", 1], ["pantry2", 1]]);
});

// A shared bot is held to a home template's rules when it's added (D-98, amended 2026-12-16): one that isn't good enough
// is refused, saying why in plain words and to ask whoever shared it, and nothing of it is added.
test("a link whose bot isn't good enough is refused with why, and nothing is added", async (context) => {
  const linked = {
    slug: "d4e5f6", name: "Scribe", color: "#14C16F", shape: "puff", description: "Writes things down.", creator: "Pat",
    greeting: "", instructions: `Keep a Scribe notes document. ${"Write it all down. ".repeat(500)}`.trim(), skills: [],
    routines: [], apps: [], updatedAt: "2026-11-12T10:00:00.000Z"
  };
  const templateLinks = { find: async (code) => (code === linked.slug ? linked : null) };
  const kit = await startSurfaces(knex, context, { integrations, templateLinks });
  const { homeId, anna, as } = await seedHome(knex, context);
  const before = await Promise.all([knex("bots").where({ workspace_id: homeId }).count({ n: "*" }), knex("home_templates").where({ workspace_id: homeId }).count({ n: "*" })]);
  await assert.rejects(kit.templates.addFromTemplate("d4e5f6", "Anna", as("anna")), {
    statusCode: 422,
    code: "bots_template_link_invalid",
    message: "Scribe can't be added. Its instructions are 9,529 characters; a shared bot can have at most 8,000. It has no skills yet. " +
      "It tells the bot to keep notes in a file (\"Keep a Scribe notes document\"); bots keep what they learn in their own notes now. " +
      "Ask the person who shared it to update it."
  });
  const after = await Promise.all([knex("bots").where({ workspace_id: homeId }).count({ n: "*" }), knex("home_templates").where({ workspace_id: homeId }).count({ n: "*" })]);
  assert.deepEqual(after, before, "no bot and no home template");
  assert.equal((await knex("conversations").where({ direct_user_id: anna }).whereNotNull("direct_bot_id").count({ n: "*" }))[0].n, before[0][0].n, "no direct chat");
});

// A good link's bot greets the person by name: with its template's greeting, or the default one, which its home template keeps.
test("a good link adds its bot, which greets the person by name", async (context) => {
  const linked = {
    slug: "f6e5d4", name: "Pantry", color: "#14C16F", shape: "puff", description: "Plans meals.", creator: "Pat",
    greeting: "", instructions: "Plan the evening meals.", skills: [GETTING_STARTED], routines: [], apps: [], updatedAt: "2026-11-12T10:00:00.000Z"
  };
  const templateLinks = { find: async (code) => (code === linked.slug ? linked : null) };
  const kit = await startSurfaces(knex, context, { integrations, templateLinks });
  const { anna, as } = await seedHome(knex, context);
  const bot = await kit.templates.addFromTemplate("f6e5d4", "Anna", as("anna"));
  const { messages } = await directOf(anna, bot.id);
  assert.equal(messages.at(-1).body.text, "Hi Test, I'm Pantry. Plans meals.");
  const row = await knex("bots").where({ id: bot.id }).first("home_template_id");
  assert.equal((await knex("home_templates").where({ id: row.home_template_id }).first("greeting")).greeting, "Hi {firstName}, I'm Pantry. Plans meals.");
});

test("without the templates links open, a code that's none of Mercbot's own is no template", async (context) => {
  const kit = await startSurfaces(knex, context, { integrations });
  await assert.rejects(kit.templates.templateDetails("a1b2c3", visitor), { statusCode: 404, code: "bots_template_not_found" });
});

test("changing a bot's template keeps its name, look and additions, and the bot says so in the changer's chat with it", async (context) => {
  const kit = await startSurfaces(knex, context, { integrations });
  const { homeId, anna, ben, as, bot } = await seedHome(knex, context);
  const helper = await bot("Kitchen helper", { additions: "We're vegetarian.", made_by: ben });
  const kitchen = await seedChat(knex, { homeId, title: "Kitchen", people: [anna, ben], bots: [helper] });

  const changed = await kit.templates.changeTemplate(helper, { library: "weekly-meal-planner" }, "Ben Rossi", as("ben"));
  assert.deepEqual([changed.name, changed.color, changed.template.tag, changed.template.source, changed.hasAdditions], ["Kitchen helper", "#1E86FC", "meals", "library", true]);
  const row = await knex("bots").where({ id: helper }).first();
  assert.deepEqual([row.library_template, row.home_template_id, row.additions], ["weekly-meal-planner", null, "We're vegetarian."], "its additions stay");
  const { chat: direct, messages } = await directOf(ben, helper);
  const [event, greeting] = messages.slice(-2);
  assert.deepEqual([event.kind, event.body.text], ["event", "Now on the meals template"]);
  assert.equal(event.body.detail, "Kitchen helper now follows Mercbot's meals template, with its own additions on top.");
  assert.equal(greeting.body.text, `Hi Test, I'm Kitchen helper. ${PANTRY_DOES}`, "the new template's greeting, as the bot it is");
  assert.equal((await knex("messages").where({ conversation_id: kitchen.id })).length, 0, "the home's other chats are left alone");
  assert.deepEqual(kit.calls.told.filter((notice) => notice.event.type === "bot" && notice.event.botId === helper).map((notice) => notice.event.change), ["changed"]);
  // The chat's people hear of its new messages, so the chat open on Ben's page shows the line and the greeting.
  assert.deepEqual(
    kit.calls.told.filter((notice) => notice.event.type === "messages" && notice.event.chatId === String(direct.id)).map((notice) => notice.keys),
    [[String(ben)]]
  );
  const read = await kit.templates.instructionsOf(helper, as("ben"));
  assert.deepEqual([read.template.tag, read.template.slug, read.additions, read.canChange], ["meals", "weekly-meal-planner", "We're vegetarian.", true]);

  // Choosing the template it has changes nothing and says nothing.
  const count = messages.length;
  await kit.templates.changeTemplate(helper, { library: "weekly-meal-planner" }, "Ben Rossi", as("ben"));
  assert.equal((await directOf(ben, helper)).messages.length, count);

  // A home template, by its id.
  const [home] = await knex("home_templates")
    .insert({ workspace_id: homeId, tag: `kit${Date.now() % 100000}`, description: "Our kitchen.", instructions: "Plan our dinners.", created_by: anna })
    .returning("*");
  const toHome = await kit.templates.changeTemplate(helper, { home: String(home.id) }, "Anna", as("anna"));
  assert.deepEqual([toHome.template.source, toHome.template.tag], ["home", home.tag]);
  assert.equal((await kit.templates.homeTemplate(String(home.id), as("anna"))).usedBy, 1);
});

test("Change template refuses another member, another home's template or bot, a template that isn't there and no choice", async (context) => {
  const kit = await startSurfaces(knex, context, { integrations });
  const { as, bot } = await seedHome(knex, context);
  const guarded = await bot("Guarded");
  await assert.rejects(kit.templates.changeTemplate(guarded, { library: "weekly-meal-planner" }, "Ben", as("ben")), (error) => {
    assert.deepEqual([error.statusCode, error.code], [403, "bots_template_forbidden"]);
    assert.equal(error.message, "Only the person who made Guarded and the home's owners and admins can change its template or additions.");
    return true;
  });
  assert.equal((await kit.templates.instructionsOf(guarded, as("ben"))).canChange, false);

  const other = await seedHome(knex, context);
  const [theirs] = await knex("home_templates")
    .insert({ workspace_id: other.homeId, tag: "theirs", description: "Theirs.", instructions: "Their rules.", created_by: other.anna })
    .returning("id");
  const theirsId = String(theirs.id);
  await assert.rejects(kit.templates.changeTemplate(guarded, { home: theirsId }, "Anna", as("anna")), { statusCode: 404, code: "bots_template_not_found" });
  await assert.rejects(kit.templates.homeTemplate(theirsId, as("anna")), { statusCode: 404, code: "bots_template_not_found" });
  await assert.rejects(kit.templates.changeTemplate(guarded, { library: "weekly-meal-planner" }, "Anna", other.as("anna")), { statusCode: 404, code: "bots_bot_not_found" });
  await assert.rejects(kit.templates.changeTemplate(guarded, { library: "no-such-template" }, "Anna", as("anna")), { statusCode: 404, code: "bots_template_not_found" });
  // Nor one another took over (D-212): no bot is newly made on it.
  await assert.rejects(kit.templates.changeTemplate(guarded, { library: "kids-activities-planner" }, "Anna", as("anna")), { statusCode: 404, code: "bots_template_not_found" });
  // Each says what isn't there in the words of where the person is, never "at that link".
  await assert.rejects(kit.templates.homeTemplate(theirsId, as("anna")), { message: "There's no such template in this home: someone may have deleted it. Reload to see the home's templates." });
  await assert.rejects(kit.templates.changeTemplate(guarded, { home: theirsId }, "Anna", as("anna")), { message: "There's no such template in this home: someone may have deleted it. Reload to see the home's templates." });
  await assert.rejects(kit.templates.changeTemplate(guarded, { library: "kids-activities-planner" }, "Anna", as("anna")), { message: "That template isn't offered for new bots any more. Choose another." });
  await assert.rejects(kit.templates.changeTemplate(guarded, {}, "Anna", as("anna")), { statusCode: 400, code: "bots_template_missing_choice" });
  // A body a client wrote is never a template: only a choice of one.
  await assert.rejects(kit.templates.changeTemplate(guarded, { instructions: "Mine." }, "Anna", as("anna")), { statusCode: 400, code: "bots_template_missing_choice" });
  assert.deepEqual(await knex("bots").where({ id: guarded }).first("library_template", "home_template_id"), { library_template: "general", home_template_id: null }, "nothing changed");
});

test("the Team list and one bot cost the same with 4 bots on templates as with 60", async (context) => {
  const kit = await startSurfaces(knex, context, { integrations });
  const { homeId, anna, as, bot } = await seedHome(knex, context);
  const made = [];
  const grow = async (size) => {
    const templates = await knex("home_templates")
      .insert(Array.from({ length: size - made.length }, (_, index) => ({
        workspace_id: homeId, tag: `n${String(made.length + index).padStart(3, "0")}`, description: "Counted.", instructions: "Count.", created_by: anna
      })))
      .returning("id");
    for (const [index, template] of templates.entries()) {
      // Every other one of Mercbot's library, the rest their home's own.
      const pointer = index % 2 ? { library_template: "weekly-meal-planner" } : { library_template: null, home_template_id: template.id };
      made.push(await bot(`Counted ${made.length}`, pointer));
    }
  };
  const measured = async (size) => {
    await grow(size);
    const { answer: list, queries: all } = await queriesAndAnswer(knex, () => kit.botList.listBots(as("anna")));
    const one = await queriesDuring(knex, () => kit.botList.listedBot(made.at(-2), as("anna")));
    assert.equal(list.bots.length, size);
    assert.ok(list.bots.every((entry) => entry.template?.tag), "every one shows its template's tag");
    return { all, one };
  };
  await measured(3);
  const few = await measured(4);
  const many = await measured(60);
  assert.deepEqual(many, few, `with 60 bots: ${JSON.stringify(many)} queries, with 4: ${JSON.stringify(few)}`);
});

// A template's tables (D-130): every way a bot is made on one of Mercbot's templates asks for the tables it declares,
// once the bot is made, and a template declaring none asks for nothing.
test("adding, making, changing to or adding a team of templates asks for the tables they declare", async (context) => {
  const kit = await startSurfaces(knex, context, { integrations });
  const { as, anna: annaId } = await seedHome(knex, context);
  await kit.templates.addFromTemplate("household-bills-tracker", "Anna", as("anna"));
  // Billfold keeps its records in the tables of the app it comes with, Bills and subscriptions (D-148).
  assert.deepEqual(kit.calls.tables.splice(0), ["organisations", "bills", "subscriptions"]);
  // As the person adding the bot, by name, as the Activity shows who made each change.
  // Anna is the test database's first user (tests/support/testUsers.mjs).
  assert.deepEqual(kit.calls.tableActors.splice(0), [1, 2, 3].map(() => ({ type: "person", id: annaId, name: "Test User 1" })));
  // Pantry keeps its records in its apps' tables too: Meal planner's Meals, Family recipes' Recipes and the Shopping list.
  await kit.templates.addFromTemplate("weekly-meal-planner", "Anna", as("anna"));
  assert.deepEqual(kit.calls.tables.splice(0), ["meals", "recipes", "shopping_wants"]);
  await kit.templates.addFromTemplate("appointment-bookings", "Anna", as("anna"));
  assert.deepEqual(kit.calls.tables.splice(0), [], "none declared, none asked for");
  const made = await kit.templates.createBot({ name: "Chase", shape: "cloud", color: "#14C16F", template: { library: "customer-follow-up" } }, as("anna"));
  assert.deepEqual(kit.calls.tables.splice(0), ["contacts", "organisations", "crm_contacts", "deals"]);
  await kit.templates.changeTemplate(made.id, { library: "household-bills-tracker" }, "Anna", as("anna"));
  assert.deepEqual(kit.calls.tables.splice(0), ["organisations", "bills", "subscriptions"]);
  await kit.teams.addTeam("front-desk", ["customer-follow-up", "quote-writer"], as("ben"));
  const quotes = LIBRARY.get("quote-writer").tables.map((table) => (typeof table === "string" ? table : table.key));
  assert.deepEqual(kit.calls.tables.splice(0), [...quotes, "contacts", "organisations", "crm_contacts", "deals"], "each template's, in the team's order");
});
