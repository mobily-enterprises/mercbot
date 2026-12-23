import assert from "node:assert/strict";
import test from "node:test";
import { registerRoutes } from "../../packages/apps/src/server/registerRoutes.js";
import { createBotList } from "../../packages/bots/src/server/botList.js";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { statementsDuring } from "../support/queryCount.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { QUIET_CATALOGUE } from "../support/quietCatalogue.mjs";

// Ask Builder (D-41): an app has one chat with the home's Builder, made the first time anyone asks, Public, named after
// the app, with the Builder and the person who asked in it, and found again after that, also when two pages ask at
// once; when the home's Builder changes, the new one joins it beside the old one, with a line (O26). It replaces the
// shared Builder's rooms (builderRooms.integration.js). Through the apps' route as a member's request reaches it, on the
// bots' real records.

/**
 * A new home on the bots' real records (the test's own connection, closed when it ends), and `addBot`, which makes a bot
 * of its person's there by `name`: its id.
 */
async function homeWithBots(context, slug) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const home = await appsHome(cleanup, { slug, knex, records });
  const addBot = async (name) => {
    const [bot] = await knex("bots").insert({ workspace_id: home.workspaceId, made_by: home.userId, name, color: "#1E86FC" }).returning("id");
    return String(bot.id);
  };
  return { knex, records, home, addBot };
}

test("Ask Builder: the app's one chat with the Builder", async (context) => {
  const { knex, home, addBot } = await homeWithBots(context, "apps-chat");
  const { workspaceId, workspace, userId, options, apps: capability } = home;
  const { apps } = capability;
  const person = { type: "person", id: userId, name: "Pat" };
  const builderId = await addBot("Bea");
  const app = await apps.createApp(person, { name: "Stock tracker" }, options);

  // The route, as a member's request reaches it.
  const routes = registeredRoutes((http) => registerRoutes(http,
    { appsRuntime: capability, notices: { subscribe: () => () => {} }, streams: new Set(), catalogue: QUIET_CATALOGUE }));
  const ask = (slug) => callRoute(routes.get("POST /api/w/:workspaceSlug/apps/:slug/chat").handler,
    { params: { workspaceSlug: workspace.slug, slug }, body: {}, query: {}, user: { id: userId }, workspace, permissions: [], callOptions: async () => options });

  await apps.setBuilder(person, builderId, options);

  await context.test("an app the home doesn't have is a 404, and a view gets no Builder chat", async () => {
    const missing = await ask("no-such-app");
    assert.deepEqual({ status: missing.status, code: missing.body.code }, { status: 404, code: "apps_app_not_found" });
    // A view (D-66) is a bot's screen, not an app with a Builder: it has no Builder chat, and none is made.
    const view = await apps.createApp(person, { name: "Deals board", kind: "view", madeByBotId: builderId }, options);
    const ofView = await ask(view.slug);
    assert.deepEqual({ status: ofView.status, code: ofView.body.code, error: ofView.body.error }, { status: 409, code: "apps_view_refused", error: "A view can't have a Builder chat." });
    assert.equal((await knex("conversations").where({ workspace_id: workspaceId, app_id: view.id })).length, 0);
  });

  let chat = null;
  await context.test("the first ask makes the app's chat: Public, named after the app, with the Builder and the person", async () => {
    const first = await ask(app.slug);
    assert.equal(first.status, 200);
    chat = first.body.chat;
    const stored = await knex("conversations").where({ id: chat.id }).first("kind", "title", "app_id", "workspace_id");
    assert.deepEqual(stored, { kind: "public", title: "Stock tracker", app_id: app.id, workspace_id: String(workspaceId) });
    assert.deepEqual((await knex("chat_bots").where({ conversation_id: chat.id }).pluck("bot_id")).map(String), [builderId]);
    assert.deepEqual((await knex("chat_people").where({ conversation_id: chat.id }).pluck("user_id")).map(String), [userId]);
  });

  await context.test("asked again, also by two pages at once, it's the same one chat", async () => {
    const [again, twice] = await Promise.all([ask(app.slug), ask(app.id)]);
    assert.deepEqual([again.body.chat.id, twice.body.chat.id], [chat.id, chat.id]);
    assert.equal((await knex("conversations").where({ workspace_id: workspaceId, app_id: app.id })).length, 1);
  });

  // A new Builder (O26): seated in every app's chat after the bots there, each chat with a line; the old one stays a
  // member until someone removes it. The new one leads each app's chat (D-197), with the routines there. An app without a
  // chat yet gets none, and choosing the same Builder again changes nothing.
  const nextId = await addBot("Cleo");
  const lines = () => knex("messages").where({ conversation_id: chat.id, role: "system" }).orderBy("id").pluck("body");
  await context.test("a new Builder joins the app's chat after the old one, with a line, and leads it with its routines", async () => {
    const other = await apps.createApp(person, { name: "Orders" }, options);
    const beaSeat = String((await knex("chat_bots").where({ conversation_id: chat.id, bot_id: builderId }).first()).id);
    await knex("bot_routines").insert({ workspace_id: workspaceId, chat_bot_id: beaSeat, made_by: userId, name: "Stock check", schedule: "every day", instructions: "x" });
    const sent = await statementsDuring(knex, () => apps.setBuilder(person, nextId, options), /pg_notify/u);
    // The chat's people hear its members and its messages changed; the members' news names its home, so a page open in
    // another home leaves it alone.
    const told = sent.filter(({ bindings }) => bindings[1] === "bots").map(({ bindings }) => [bindings[2], bindings[3].map((event) => JSON.parse(event))]);
    assert.deepEqual(told, [[[userId, userId], [
      { type: "chat", chatId: chat.id, change: "members", homeId: String(workspaceId) },
      { type: "messages", chatId: chat.id }
    ]]]);
    const seated = await knex("chat_bots").where({ conversation_id: chat.id }).orderBy("position").pluck("bot_id");
    assert.deepEqual(seated.map(String), [builderId, nextId], "Cleo joins after Bea, who stays");
    assert.deepEqual((await lines()).map((body) => body.text), ["Cleo is the Builder now, and leads this chat: it uses its computer and runs its routines."]);
    const cleoSeat = String((await knex("chat_bots").where({ conversation_id: chat.id, bot_id: nextId }).first()).id);
    assert.equal(String((await knex("conversations").where({ id: chat.id }).first()).lead_chat_bot_id), cleoSeat, "Cleo leads the app's chat");
    assert.equal(String((await knex("bot_routines").where({ name: "Stock check", workspace_id: workspaceId }).first()).chat_bot_id), cleoSeat, "with its routines");
    assert.equal((await knex("conversations").where({ workspace_id: workspaceId, app_id: other.id })).length, 0, "no chat is made for an app");
  });

  await context.test("choosing the same Builder again adds no line, and Ask Builder still opens the one chat", async () => {
    await apps.setBuilder(person, nextId, options);
    assert.equal((await lines()).length, 1, "the same Builder again: no line");
    assert.equal((await ask(app.slug)).body.chat.id, chat.id);
  });
});

// A home whose owners haven't chosen a Builder has its main bot, its first, as the Builder (the owner, 23 Nov: "The first
// bot should automatically be the builder"); a Builder chosen in Settings wins over it, and a home without a main bot
// gets one, made then (D-169, the owner on a home without a Builder: "This should be impossible."), in Mercbot's orange
// (its logo's look, 6ed35208).
test("a home's main bot is its Builder until another is chosen", async (context) => {
  const { knex, home, addBot } = await homeWithBots(context, "apps-main-builder");
  const { workspaceId, userId, options, apps: { apps } } = home;
  const person = { type: "person", id: userId, name: "Pat" };
  const made = await apps.builder(options);
  const main = await knex("bots").where({ workspace_id: workspaceId }).first("id", "name", "color", "is_main", "library_template", "made_by");
  assert.deepEqual(made, { id: String(main.id), name: "Mercbot", color: "#FD690F" }, "no main bot: it's made, and builds");
  assert.deepEqual([main.is_main, main.library_template, String(main.made_by)], [true, "general", userId], "as the welcome chat makes it");
  const other = await addBot("Bea");
  assert.deepEqual(await apps.builder(options), made, "the main bot builds");
  assert.deepEqual(await apps.builderShown(options), { ...made, main: true }, "BotApp Center reads it as the main bot too (Making apps)");
  await apps.setBuilder(person, other, options);
  assert.equal((await apps.builder(options)).name, "Bea", "a chosen Builder wins");
  const shown = await apps.builderShown(options);
  assert.deepEqual([shown.name, shown.main], ["Bea", false], "a chosen Builder isn't the main bot");
});

// The owner, on a home without a Builder: "This should be impossible." (D-169). A home nobody has opened has no bots;
// Ask Builder, an app's Builder chat and a failed update's hand-off each need one, and each gets its main bot, made once
// however many ask at once.
test("a home with no bots gets its main bot as its Builder the first time one is needed, once", async (context) => {
  const { knex, home } = await homeWithBots(context, "apps-no-bots");
  const { workspaceId, userId, options, apps: { apps } } = home;
  const person = { type: "person", id: userId, name: "Pat" };
  const app = await apps.createApp(person, { name: "Recipes" }, options);
  const [first, second, chat] = await Promise.all([apps.builder(options), apps.builder(options), apps.appChat(app.slug, options)]);
  const bots = await knex("bots").where({ workspace_id: workspaceId }).select("id", "name", "is_main");
  assert.deepEqual(bots.map((bot) => [bot.name, bot.is_main]), [["Mercbot", true]], "one main bot, made once");
  assert.deepEqual([first.id, second.id], [String(bots[0].id), String(bots[0].id)]);
  assert.deepEqual((await knex("chat_bots").where({ conversation_id: chat.id }).pluck("bot_id")).map(String), [String(bots[0].id)], "the app's Builder chat has it");
});

// The main bot the Builder's read makes is news to the home's people, as the welcome chat's is: one "bots" notice for its
// members, however many reads made it at once.
test("the main bot the Builder's read makes is told to the home's members once", async (context) => {
  const { knex, home } = await homeWithBots(context, "apps-no-bots-told");
  const { workspaceId, userId, options, apps: { apps } } = home;
  const other = String((await knex("users").orderBy("id").offset(1).first()).id);
  await knex("workspace_memberships").insert([
    { workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" },
    { workspace_id: workspaceId, user_id: other, role_sid: "member", status: "active" }
  ]);
  const sent = await statementsDuring(knex, () => Promise.all([apps.builder(options), apps.builder(options), apps.builder(options)]), /pg_notify/u);
  const told = sent.filter(({ bindings }) => bindings[1] === "bots").map(({ bindings }) => [JSON.parse(bindings[2]), [...bindings[3]].sort()]);
  const main = String((await knex("bots").where({ workspace_id: workspaceId, is_main: true }).first("id")).id);
  assert.deepEqual(told, [[{ type: "bot", botId: main, change: "created" }, [userId, other].sort()]]);
});

// The Team list is a home's first read as often as Ask Builder is: it lists the main bot the Builder's read made, as the
// Builder, in its one answer.
test("a home whose first read is its Team list lists the main bot made then, marked as its Builder", async (context) => {
  const { knex, records, home } = await homeWithBots(context, "apps-team-first");
  const { workspaceId, options, apps } = home;
  const notices = { publishEach: async () => {} };
  const { bots } = await createBotList({ records, apps, notices, tones: { homeTone: async () => "neutral" } }).listBots(options);
  const main = await knex("bots").where({ workspace_id: workspaceId }).first("id");
  assert.deepEqual(bots.map((bot) => [bot.id, bot.name, bot.isBuilder]), [[String(main.id), "Mercbot", true]]);
});

test("a new Builder's line goes into 2 apps' chats and 12 apps' with the same statements, its notices included, one line in each", async (context) => {
  const { knex, home, addBot } = await homeWithBots(context, "apps-builder-lines");
  const { userId, options, apps: { apps } } = home;
  const person = { type: "person", id: userId, name: "Pat" };
  const builders = [await addBot("Bea"), await addBot("Cleo"), await addBot("Dot")];
  await apps.setBuilder(person, builders[0], options);
  const chats = [];
  const addChats = async (from, to) => {
    for (let index = from; index < to; index += 1) {
      const app = await apps.createApp(person, { name: `App ${index}` }, options);
      chats.push(String((await apps.appChat(app.slug, options)).id));
    }
  };
  // The work's own writes: the lines and the chats' activity; and the notices telling each chat's people (the "bots"
  // topic's, not the notices connection's own checks).
  const writes = /^\s*(insert into "messages"|update "conversations"|select pg_notify)/iu;
  const changing = async (builderId) => {
    const sent = await statementsDuring(knex, () => apps.setBuilder(person, builderId, options), writes);
    const notices = sent.filter(({ sql, bindings }) => /pg_notify/u.test(sql) && bindings[1] === "bots");
    return { writes: sent.length - sent.filter(({ sql }) => /pg_notify/u.test(sql)).length, notices: notices.length };
  };
  await addChats(0, 2);
  const few = await changing(builders[1]);
  await addChats(2, 12);
  const many = await changing(builders[2]);
  assert.deepEqual(many, few, `12 chats took ${JSON.stringify(many)}, 2 took ${JSON.stringify(few)}`);
  assert.equal(few.notices, 1, "every chat's people are told in one statement");
  const lines = await knex("messages").whereIn("conversation_id", chats).where({ role: "system" }).select("conversation_id", "body");
  const dot = "Dot is the Builder now, and leads this chat: it uses its computer and runs its routines.";
  assert.deepEqual(chats.map((chat) => lines.filter((line) => String(line.conversation_id) === chat && line.body.text === dot).length), Array(12).fill(1));
});
