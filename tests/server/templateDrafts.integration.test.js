import assert from "node:assert/strict";
import test, { after } from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createBotsService } from "../../packages/bots/src/server/botsService.js";
import { registerRoutes } from "../../packages/bots/src/server/registerRoutes.js";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { botIn, newHome } from "../support/homes.mjs";
import { serviceDoubles } from "../support/botDoubles.mjs";
import { memberOptions, startBotParts } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { callRoute, registeredRoutes } from "../support/routeStandIn.mjs";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";

// A home's templates made and edited by drafting (D-98, amended 20 November): one billed call per draft, metered like a
// reply, with nothing kept; Save and use in New bot and Change template; Settings → Templates' Edit and Delete for the
// home's owners and admins; and every refusal, decided on the server. The model is a fake answering what each test says.

/** A whole template, valid for a home, with this tag. */
const draftOf = (tag, extra = {}) => ({
  tag,
  description: "Keeps the garden watered.",
  greeting: "Hi {firstName}, I'll keep your garden watered.",
  instructions: "You keep the garden watered. Ask before buying anything.",
  skills: [{ name: "Setup interview", description: "What to ask a new person first.", instructions: "1. Ask which plants they have." }],
  ...extra
});
/** A drafting call's first message without the tags taken, which end it (D-274: the system text is every home's). */
const withoutTags = (text) => text.replace(/\n\nTags already taken, which the new template's tag may not be: [^\n]*\.$/u, "");
/** A tag no other test's template has: a letter, then letters and digits. */
const freshTag = (letter = "g") => `${letter}${Math.random().toString(36).slice(2, 8)}`;

// One connection and the bots' parts for the file, stopped after every test's own cleanup has run; each test has a home
// of its own, owned by Pat (the snapshot's first person), with the bots, templates and people it makes.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const parts = await startBotParts(knex, fileCleanup);
const pat = String((await knex("users").orderBy("id").first()).id);

async function setup(context, { answers = null } = {}) {
  const { homeId } = await newHome({ knex }, pat, { name: "Drafts test", slug: "drafts", settings: true });
  const people = [];
  const homes = [homeId];
  context.after(async () => {
    // Its bots first: a bot keeps the home template it's on (ON DELETE RESTRICT), and the home takes the rest with it.
    await knex("bots").whereIn("workspace_id", homes).del();
    await knex("workspaces").whereIn("id", homes).del();
    await knex("users").whereIn("id", people).del();
  });
  // Each drafting call's system prompt and messages, answered from `answers` in turn, else with a valid draft.
  const writes = [];
  const queue = [...(answers || [])];
  const writeTemplate = async (system, messages) => {
    writes.push({ system, messages });
    return queue.length ? queue.shift() : JSON.stringify(draftOf(freshTag()));
  };
  // Who each drafting call was metered to (meter.track's `who`), around the real meter.
  const tracked = [];
  const meter = { ...parts.meter, track: (who, work) => (tracked.push(who), parts.meter.track(who, work)) };
  const bots = createBotsService(serviceDoubles({ knex, ...parts, meter, writeTemplate, approvals: { decide: async () => "allow" } }));
  /** A member's request in the home; `manages`, an owner's or admin's. */
  const as = (userId, { manages = false } = {}) =>
    memberOptions({ userId, homeId, ...(manages ? { role: "admin", permissions: ["workspace.settings.update"] } : {}) });
  /** Another person: a member of the home, or (`own`) the owner of a home of their own. */
  const someone = async (name, { own = false } = {}) => {
    const stamp = `${name}-${Date.now()}-${people.length}`;
    const [user] = await knex("users")
      .insert({ auth_provider: "test", auth_provider_user_sid: stamp, email: `${stamp}@example.com`, username: stamp.replace(/-/gu, ""), display_name: name })
      .returning("id");
    people.push(user.id);
    if (!own) {
      await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: user.id, role_sid: "member", status: "active" });
      return { id: user.id };
    }
    const [home] = await knex("workspaces").insert({ slug: `own-${stamp}`.toLowerCase(), name: `${name}'s home`, owner_user_id: user.id, is_personal: true }).returning("id");
    homes.push(home.id);
    await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: user.id, role_sid: "owner", status: "active" });
    return { id: user.id, homeId: home.id, options: memberOptions({ userId: user.id, homeId: home.id, role: "owner", permissions: ["workspace.settings.update"] }) };
  };
  /** A bot of the home, removed when the test ends. */
  const bot = (fields) => botIn(knex, homeId, pat, fields);
  /** One of the home's templates, made straight in the database. */
  const homeTemplate = async (tag = freshTag("h"), workspaceId = homeId) => {
    const draft = draftOf(tag);
    const [template] = await knex("home_templates").insert({ workspace_id: workspaceId, ...draft, skills: JSON.stringify(draft.skills), created_by: pat }).returning("*");
    return template;
  };
  const count = async (table, where) => Number((await knex(table).where(where).count("* as n").first()).n);
  /** What Pat's direct chat with a bot shows, where a new bot greets its maker and a changed template says so (D-112). */
  const patsChatWith = async (botId) => (await bots.chat.messages((await bots.chats.direct(botId, as(pat))).chat.id, {}, as(pat))).messages;
  /** The onboarding step of Pat's direct chat with a bot, where a new bot introduces itself or greets with its template's words. */
  const onboardingWith = async (botId) => (await bots.chats.direct(botId, as(pat))).chat.onboardingStep;
  return { knex, parts, bots, as, pat, homeId, someone, bot, homeTemplate, count, writes, tracked, patsChatWith, onboardingWith };
}

test("a new template is drafted in one call, metered to the person and home like a reply, and nothing is kept", async (context) => {
  const tag = freshTag();
  const { bots, as, pat, homeId, writes, tracked, count } = await setup(context, { answers: [`\`\`\`json\n${JSON.stringify(draftOf(tag))}\n\`\`\``] });
  const before = await count("home_templates", { workspace_id: homeId });
  const answer = await bots.draftTemplate({ purpose: "new", describe: "keep our garden watered" }, as(pat));
  assert.deepEqual(answer, { draft: draftOf(tag), problems: [] });
  assert.equal(writes.length, 1, "one call");
  const [{ system, messages }] = writes;
  assert.ok(system.startsWith("You write bot templates for Mercbot."));
  assert.match(system, /"tag":"blog"/u, "Mercbot's blog-article-desk is the example");
  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /^Write a template for bots that will: keep our garden watered\n\nTags already taken, which the new template's tag may not be: [^\n]*\bmeals\b[^\n]*\.$/u,
    "the library's tags are taken, in the first message");
  assert.deepEqual(tracked, [{ work: "chat" }], "the chat kind of work, for the request's person and home");
  assert.equal(await count("home_templates", { workspace_id: homeId }), before, "nothing is kept");
});

test("a draft with no description or no purpose is refused, and asks the model nothing", async (context) => {
  const { bots, as, pat, writes } = await setup(context);
  await assert.rejects(bots.draftTemplate({ purpose: "new", describe: "  " }, as(pat)), {
    statusCode: 400, code: "bots_template_draft_describe_missing", message: "Say in a sentence what bots with this template will do."
  });
  await assert.rejects(bots.draftTemplate({ purpose: "teach", describe: "x" }, as(pat)), {
    statusCode: 400, code: "bots_template_draft_purpose", message: "Say whether this is a new template, one from a bot or a change."
  });
  assert.equal(writes.length, 0, "a refused request asks nothing");
});

test("a bot's draft reads its template, the person's own newest summary and its routines; additions only when folded", async (context) => {
  const { knex, bots, as, pat, bot, someone, writes, tracked } = await setup(context);
  const kitchen = await bot({ name: "Kitchen", library_template: "weekly-meal-planner", additions: "We're vegetarian." });
  // A conversation's summaries are a chain, each following the one before it.
  const [older] = await knex("agent_summaries")
    .insert({ conversation_id: kitchen.conversation_id, covers_up_to: 1, summary: "AN OLDER SUMMARY", messages: 1 })
    .returning("id");
  await knex("agent_summaries").insert({
    conversation_id: kitchen.conversation_id, covers_up_to: 2, summary: "Pat plans vegetarian dinners for four.", messages: 2, follows: older.id
  });
  // Kim's own chat with the same bot: never read for Pat's draft.
  const kim = await someone("Kim");
  const kims = await seedChat(knex, { homeId: kitchen.workspace_id, direct: { userId: kim.id, botId: kitchen.id } });
  await knex("agent_summaries").insert({ conversation_id: kims.id, covers_up_to: 5, summary: "KIM'S OWN CHAT", messages: 5 });
  await knex("bot_routines").insert({
    workspace_id: kitchen.workspace_id, chat_bot_id: kitchen.chat_bot_id, made_by: pat, name: "Weekly plan", schedule: "Sundays at 5pm"
  });

  await bots.draftTemplate({ purpose: "from-bot", botId: String(kitchen.id) }, as(pat));
  const asked = withoutTags(writes.at(-1).messages[0].content);
  assert.match(asked, /^Write a template from this bot, Kitchen, for every bot that does the same job\.\nIts template now: \{"tag":"meals",/u);
  assert.match(asked, /\nHow it has been used: Pat plans vegetarian dinners for four\.\n/u, "the newest summary of Pat's own chat");
  assert.match(asked, /\nIts routines: Weekly plan \(Sundays at 5pm\)$/u);
  for (const absent of ["KIM'S OWN CHAT", "AN OLDER SUMMARY", "We're vegetarian.", "Its additions"]) assert.ok(!asked.includes(absent), absent);
  assert.deepEqual(tracked.at(-1), { botId: String(kitchen.id), work: "chat" }, "metered to the bot too");

  await bots.draftTemplate({ purpose: "from-bot", botId: String(kitchen.id), foldAdditions: true }, as(pat));
  assert.match(withoutTags(writes.at(-1).messages[0].content), /\nIts additions, to fold into the template: We're vegetarian\.$/u);
  assert.equal((await knex("bots").where({ id: kitchen.id }).first()).additions, "We're vegetarian.", "drafting keeps nothing");
});

test("a change sends the whole draft and the request; a template being edited keeps its own tag", async (context) => {
  const { bots, as, pat, homeTemplate, writes } = await setup(context);
  const tag = freshTag();
  const own = await homeTemplate();
  await bots.draftTemplate({ purpose: "change", draft: { ...draftOf(tag), slug: "ignored" }, request: "Also water on Fridays." }, as(pat));
  const { system, messages } = writes.at(-1);
  assert.equal(withoutTags(messages[0].content), `Here is a template: ${JSON.stringify(draftOf(tag))}\nChange it as asked, keeping everything else exactly as it is, and answer with the whole template:\nAlso water on Fridays.`);
  const taken = (text) => /\n\nTags already taken, which the new template's tag may not be: ([^\n]*)\.$/u.exec(text)[1].split(", ");
  assert.ok(taken(messages[0].content).includes(own.tag), "a new template can't take a home template's tag");
  assert.ok(!system.includes(own.tag), "nor is any home's tag in the system text");
  await bots.draftTemplate({ purpose: "change", templateId: String(own.id), draft: draftOf(own.tag), request: "Shorter." }, as(pat, { manages: true }));
  assert.ok(!taken(writes.at(-1).messages[0].content).includes(own.tag), "the template being edited keeps its own");
  await assert.rejects(bots.draftTemplate({ purpose: "change", templateId: String(own.id), draft: draftOf(own.tag), request: "Shorter." }, as(pat)), {
    statusCode: 403, code: "bots_template_manage_forbidden"
  });
  await assert.rejects(bots.draftTemplate({ purpose: "change", draft: draftOf(tag), request: "" }, as(pat)), { statusCode: 400, code: "bots_template_draft_request_missing" });
});

test("an answer that isn't a whole template is asked for once more with its problems, then refused", async (context) => {
  const tag = freshTag();
  const missingGreeting = JSON.stringify(draftOf(freshTag(), { greeting: "Hello." }));
  const { bots, as, pat, writes } = await setup(context, { answers: ["Sure! Here's a template for you.", JSON.stringify(draftOf(tag)), JSON.stringify(draftOf("meals")), missingGreeting] });
  const answer = await bots.draftTemplate({ purpose: "new", describe: "keep our garden watered" }, as(pat));
  assert.equal(answer.draft.tag, tag);
  assert.equal(writes.length, 2, "asked once more");
  assert.deepEqual(writes[1].messages.slice(0, 2).map((message) => ({ ...message, content: withoutTags(message.content) })), [
    { role: "user", content: "Write a template for bots that will: keep our garden watered" },
    { role: "assistant", content: "Sure! Here's a template for you." }
  ]);
  assert.match(writes[1].messages[2].content, /^That template can't be used: answer: It isn't one JSON object\. Answer again with the whole template/u);

  await assert.rejects(bots.draftTemplate({ purpose: "new", describe: "plan meals" }, as(pat)), (error) => {
    assert.deepEqual([error.statusCode, error.code, error.message], [422, "bots_template_draft_failed", "Couldn't write a template from that. Try different words."]);
    return true;
  });
  assert.equal(writes.length, 4, "two calls, then refused");
  assert.match(writes[3].messages[2].content, /tag: Another template already has this tag\./u);
});

test("an answer cut off twice at the most a draft may hold is refused as too long to finish, with its problems", async (context) => {
  const cut = { text: JSON.stringify(draftOf(freshTag())).slice(0, 60), finishReason: "length" };
  const { bots, as, pat, writes } = await setup(context, { answers: [cut, cut] });
  await assert.rejects(bots.draftTemplate({ purpose: "new", describe: "keep our garden watered" }, as(pat)), (error) => {
    assert.deepEqual([error.statusCode, error.code, error.message, error.params], [
      422, "bots_template_draft_cut", "Its template was too long to finish.", { problems: [{ field: "answer", text: "It isn't one JSON object." }] }
    ]);
    return true;
  });
  assert.equal(writes.length, 2, "asked once more first");
});

test("drafting from a bot needs mayChangeBot: its maker or the home's owners and admins", async (context) => {
  const { bots, as, bot, someone, writes } = await setup(context);
  const guarded = await bot({ name: "Guarded", library_template: "general" });
  const kim = await someone("Kim");
  await assert.rejects(bots.draftTemplate({ purpose: "from-bot", botId: String(guarded.id) }, as(kim.id)), (error) => {
    assert.deepEqual([error.statusCode, error.code], [403, "bots_template_forbidden"]);
    assert.equal(error.message, "Only the person who made Guarded and the home's owners and admins can change its template or additions.");
    return true;
  });
  // An owner or admin may, as for Change template.
  await bots.draftTemplate({ purpose: "from-bot", botId: String(guarded.id) }, as(kim.id, { manages: true }));
  assert.equal(writes.length, 1, "only the allowed draft asked the model");
});

test("another home's bot and template are none to this home: 404, and nothing changes in it", async (context) => {
  const { knex, bots, as, pat, bot, someone, homeTemplate, writes } = await setup(context);
  const guarded = await bot({ name: "Guarded", library_template: "general" });
  const sam = await someone("Sam", { own: true });
  const theirs = await homeTemplate(freshTag("t"), sam.homeId);
  const noBot = { statusCode: 404, code: "bots_bot_not_found", message: "Bot not found." };
  await assert.rejects(bots.draftTemplate({ purpose: "from-bot", botId: String(guarded.id) }, sam.options), noBot);
  await assert.rejects(bots.draftTemplate({ purpose: "from-bot", botId: "x1" }, as(pat)), noBot);
  const owner = as(pat, { manages: true });
  const noTemplate = {
    statusCode: 404, code: "bots_template_not_found", message: "There's no such template in this home: someone may have deleted it. Reload to see the home's templates."
  };
  await assert.rejects(bots.draftTemplate({ purpose: "change", templateId: String(theirs.id), draft: draftOf(theirs.tag), request: "x" }, owner), { statusCode: 404 });
  await assert.rejects(bots.homeTemplate(String(theirs.id), owner), noTemplate);
  await assert.rejects(bots.editHomeTemplate(String(theirs.id), { draft: draftOf(theirs.tag), updatedAt: theirs.updated_at.toISOString() }, owner), { statusCode: 404 });
  await assert.rejects(bots.deleteHomeTemplate(String(theirs.id), owner), { statusCode: 404 });
  await assert.rejects(bots.changeTemplate(guarded.id, { home: String(theirs.id) }, "Pat", owner), { statusCode: 404 });
  assert.equal((await knex("home_templates").where({ id: theirs.id }).first()).tag, theirs.tag, "nothing changed in Sam's home");
  assert.equal(writes.length, 0, "a refused draft asks the model nothing");
});

test("a member doesn't edit or delete the home's templates: 403, and nothing changes", async (context) => {
  const { knex, bots, as, someone, homeTemplate } = await setup(context);
  const kim = await someone("Kim");
  const ours = await homeTemplate();
  const opened = await bots.homeTemplate(String(ours.id), as(kim.id));
  const forbidden = { statusCode: 403, code: "bots_template_manage_forbidden", message: "Only the home's owners and admins can change or delete its templates." };
  await assert.rejects(bots.editHomeTemplate(String(ours.id), { draft: draftOf(ours.tag, { instructions: "Mine." }), updatedAt: opened.updatedAt }, as(kim.id)), forbidden);
  await assert.rejects(bots.deleteHomeTemplate(String(ours.id), as(kim.id)), forbidden);
  assert.equal((await knex("home_templates").where({ id: ours.id }).first()).instructions, draftOf(ours.tag).instructions, "nothing changed");
});

// A body a client claims is one of Mercbot's library: it's only ever a new home template.
const claimedOf = (tag) => ({ ...draftOf(tag), slug: "weekly-meal-planner", source: "library", creator: "the Mercbot team", tested: "2026-11-20", routines: [] });

test("Save and use: New bot makes the template and the bot on it, from the draft's five parts only", async (context) => {
  const { knex, bots, as, pat } = await setup(context);
  const tag = freshTag();
  const claimed = claimedOf(tag);
  const gardener = await bots.createBot({ name: "Gardener", color: "#1E86FC", template: { draft: claimed } }, as(pat));
  assert.deepEqual(gardener.template, { tag, source: "home", description: "Keeps the garden watered." });
  const row = await knex("bots").where({ id: gardener.id }).first();
  const kept = await knex("home_templates").where({ id: row.home_template_id }).first();
  assert.equal(row.library_template, null);
  assert.deepEqual(
    [kept.workspace_id, kept.tag, kept.description, kept.greeting, kept.instructions, kept.skills, String(kept.created_by)],
    [row.workspace_id, tag, claimed.description, claimed.greeting, claimed.instructions, claimed.skills, String(pat)]
  );
});

test("Save and use: a bot made from a draft greets with its template's greeting instead of the general introduction", async (context) => {
  const { bots, as, pat, patsChatWith, onboardingWith } = await setup(context);
  const gardener = await bots.createBot({ name: "Gardener", color: "#1E86FC", template: { draft: claimedOf(freshTag()) } }, as(pat));
  assert.deepEqual([await onboardingWith(gardener.id), (await patsChatWith(gardener.id)).at(-1).body.text], [null, "Hi Test, I'll keep your garden watered."]);
});

test("Save and use: a draft claiming to be the library's is never in Mercbot's library, which keeps its file's template", async (context) => {
  const { bots, as, pat } = await setup(context);
  const tag = freshTag();
  await bots.createBot({ name: "Gardener", color: "#1E86FC", template: { draft: claimedOf(tag) } }, as(pat));
  assert.equal(bots.templateGallery().templates.some((entry) => entry.tag === tag), false);
  assert.equal((await bots.templateDetails("weekly-meal-planner", as(pat))).instructions, LIBRARY.get("weekly-meal-planner").instructions);
});

test("New bot refuses a library choice and a draft at once", async (context) => {
  const { bots, as, pat } = await setup(context);
  await assert.rejects(bots.createBot({ name: "Both", color: "#1E86FC", template: { library: "weekly-meal-planner", draft: draftOf(freshTag()) } }, as(pat)), {
    statusCode: 400, code: "bots_template_two_choices"
  });
});

test("New bot on a library template greets with the template's greeting, as the bot", async (context) => {
  const { bots, as, pat, patsChatWith } = await setup(context);
  const pantry = await bots.createBot({ name: "Larder", color: "#1E86FC", template: { library: "weekly-meal-planner", instructions: "Mine." } }, as(pat));
  assert.deepEqual([pantry.template.tag, pantry.template.source], ["meals", "library"]);
  assert.equal((await patsChatWith(pantry.id)).at(-1).body.text, LIBRARY.get("weekly-meal-planner").greeting.replace("{firstName}", "Test").replace("I'm Pantry.", "I'm Larder."));
});

test("New bot on Mercbot's general template starts with the general introduction", async (context) => {
  const { bots, as, pat, onboardingWith } = await setup(context);
  const plain = await bots.createBot({ name: "Plain", color: "#1E86FC", template: { library: "general" } }, as(pat));
  assert.deepEqual([plain.template.tag, await onboardingWith(plain.id)], ["general", "intro-greet"]);
});

test("Save and use: a draft with problems makes nothing, and says what's wrong at each part", async (context) => {
  const { bots, as, pat, count, homeId } = await setup(context);
  const templates = await count("home_templates", { workspace_id: homeId });
  const bad = draftOf(freshTag(), { greeting: "Hello.", skills: [] });
  await assert.rejects(bots.createBot({ name: "Broken", color: "#1E86FC", template: { draft: bad } }, as(pat)), (error) => {
    assert.deepEqual([error.statusCode, error.code], [422, "bots_template_draft_invalid"]);
    assert.deepEqual(error.params.problems.map((problem) => problem.field), ["greeting", "skills", "setup"]);
    return true;
  });
  assert.deepEqual([await count("home_templates", { workspace_id: homeId }), await count("bots", { name: "Broken", workspace_id: homeId })], [templates, 0]);
});

test("Save and use in Change template points the bot at the new template; folding in empties its additions only when ticked", async (context) => {
  const { knex, bots, as, pat, bot, patsChatWith } = await setup(context);
  const kept = await bot({ name: "Keeps", library_template: "general", additions: "Keep me." });
  const folded = await bot({ name: "Folds", library_template: "general", additions: "Fold me." });
  const other = await bot({ name: "Library", library_template: "general", additions: "Stay." });
  const row = async (id) => knex("bots").where({ id }).first("library_template", "home_template_id", "additions");

  const first = freshTag();
  const changed = await bots.changeTemplate(kept.id, { draft: draftOf(first), foldAdditions: false }, "Pat", as(pat));
  assert.deepEqual([changed.template.tag, changed.template.source, changed.hasAdditions], [first, "home", true]);
  const after = await row(kept.id);
  assert.deepEqual([after.library_template, after.additions], [null, "Keep me."]);
  assert.equal((await knex("home_templates").where({ id: after.home_template_id }).first()).tag, first, "the bot points at the new template");

  await bots.changeTemplate(folded.id, { draft: draftOf(freshTag(), { instructions: "Water the garden.\n\nFold me." }), foldAdditions: true }, "Pat", as(pat));
  assert.equal((await row(folded.id)).additions, "", "folded in, so emptied");
  // Folding goes with a draft: a template of the library's leaves the additions.
  await bots.changeTemplate(other.id, { library: "weekly-meal-planner", foldAdditions: true }, "Pat", as(pat));
  assert.deepEqual(await row(other.id), { library_template: "weekly-meal-planner", home_template_id: null, additions: "Stay." });
  assert.equal((await patsChatWith(kept.id)).at(-2).body.text, `Now on the ${first} template`);
});

/** A home template two bots took a minute ago, opened by Ada, an admin, and her edit of its instructions and first skill. */
async function withTemplateInUse(context) {
  const f = await setup(context);
  const template = await f.homeTemplate();
  const since = new Date(Date.now() - 60000);
  const users = [await f.bot({ name: "Uses one", home_template_id: template.id, template_since: since }), await f.bot({ name: "Uses two", home_template_id: template.id, template_since: since })];
  const ada = await f.someone("Ada");
  const admin = f.as(ada.id, { manages: true });
  const opened = await f.bots.homeTemplate(String(template.id), admin);
  const { id: _id, usedBy: _usedBy, updatedAt: _updatedAt, ...current } = opened;
  const draft = { ...current, instructions: "You keep the garden and the pond watered.", skills: [{ ...current.skills[0], instructions: "1. Ask which plants and fish they have." }] };
  return { ...f, template, users, ada, admin, opened, draft };
}

test("a home template opens with its parts and how many bots use it", async (context) => {
  const { template, opened } = await withTemplateInUse(context);
  assert.deepEqual([opened.greeting, opened.skills[0].instructions, opened.usedBy], [draftOf(template.tag).greeting, "1. Ask which plants they have.", 2]);
});

test("an edit says how many bots it reaches and records its change line, by who", async (context) => {
  const { knex, bots, template, ada, admin, opened, draft } = await withTemplateInUse(context);
  const saved = await bots.editHomeTemplate(String(template.id), { draft, updatedAt: opened.updatedAt }, admin);
  assert.deepEqual([saved.template.usedBy, saved.changed], [2, ["instructions", "getting started"]]);
  const [change] = await knex("home_template_changes").where({ home_template_id: template.id });
  assert.deepEqual([change.summary, String(change.changed_by)], ["Instructions and getting started changed by Ada", String(ada.id)]);
});

test("a bot on an edited template reads its new instructions and the change line", async (context) => {
  const { bots, as, template, users, ada, admin, opened, draft } = await withTemplateInUse(context);
  await bots.editHomeTemplate(String(template.id), { draft, updatedAt: opened.updatedAt }, admin);
  const read = await bots.instructionsOf(String(users[0].id), as(ada.id));
  assert.deepEqual([read.template.instructions, read.template.changed.text], ["You keep the garden and the pond watered.", "Instructions and getting started changed by Ada"]);
});

test("a bot that switched to the template after its change has no change to read", async (context) => {
  const { knex, bots, as, template, users, ada, admin, opened, draft } = await withTemplateInUse(context);
  await bots.editHomeTemplate(String(template.id), { draft, updatedAt: opened.updatedAt }, admin);
  const [change] = await knex("home_template_changes").where({ home_template_id: template.id });
  await knex("bots").where({ id: users[1].id }).update({ template_since: new Date(new Date(change.changed_at).getTime() + 1000) });
  assert.equal((await bots.instructionsOf(String(users[1].id), as(ada.id))).template.changed, null);
});

test("an edit with a stale updatedAt gets 409, and nothing changes", async (context) => {
  const { knex, bots, template, admin, opened, draft } = await withTemplateInUse(context);
  await bots.editHomeTemplate(String(template.id), { draft, updatedAt: opened.updatedAt }, admin);
  await assert.rejects(bots.editHomeTemplate(String(template.id), { draft: { ...draft, instructions: "Lost." }, updatedAt: opened.updatedAt }, admin), {
    statusCode: 409, code: "bots_template_stale"
  });
  assert.equal((await knex("home_templates").where({ id: template.id }).first()).instructions, "You keep the garden and the pond watered.");
});

test("an edit saved with nothing changed records no line", async (context) => {
  const { bots, count, template, admin, opened, draft } = await withTemplateInUse(context);
  await bots.editHomeTemplate(String(template.id), { draft, updatedAt: opened.updatedAt }, admin);
  const again = await bots.homeTemplate(String(template.id), admin);
  assert.deepEqual((await bots.editHomeTemplate(String(template.id), { draft, updatedAt: again.updatedAt }, admin)).changed, []);
  assert.equal(await count("home_template_changes", { home_template_id: template.id }), 1);
});

test("an edit giving a tag another template has is refused at the tag", async (context) => {
  const { bots, template, admin, opened, draft } = await withTemplateInUse(context);
  await assert.rejects(bots.editHomeTemplate(String(template.id), { draft: { ...draft, tag: "meals" }, updatedAt: opened.updatedAt }, admin), (error) => {
    assert.deepEqual([error.statusCode, error.params.problems], [422, [{ field: "tag", text: "Another template already has this tag." }]]);
    return true;
  });
});

test("Delete while a bot uses the template gets 409; once unused it goes, with its changes", async (context) => {
  const { knex, bots, as, pat, bot, homeTemplate, count } = await setup(context);
  const template = await homeTemplate();
  const user = await bot({ name: "Uses it", home_template_id: template.id });
  await knex("home_template_changes").insert({ workspace_id: user.workspace_id, home_template_id: template.id, summary: "Instructions changed by Pat" });
  const owner = as(pat, { manages: true });
  await assert.rejects(bots.deleteHomeTemplate(String(template.id), owner), (error) => {
    assert.deepEqual([error.statusCode, error.code, error.params.usedBy, error.message], [409, "bots_template_in_use", 1, `A bot uses ${template.tag}. Change their template first.`]);
    return true;
  });
  assert.equal(await count("home_templates", { id: template.id }), 1);
  await bots.changeTemplate(user.id, { library: "general" }, "Pat", owner);
  assert.deepEqual(await bots.deleteHomeTemplate(String(template.id), owner), { deleted: String(template.id) });
  assert.deepEqual([await count("home_templates", { id: template.id }), await count("home_template_changes", { home_template_id: template.id })], [0, 0]);
});

// Settings → Templates (D-98): "Used by N bots" is one aggregate, so the list costs the same however many templates.
test("Settings → Templates costs the same with 3 templates as with 40, and says who may edit", async (context) => {
  const { knex, bots, as, pat, bot, homeTemplate } = await setup(context);
  const ours = [];
  const grow = async (size) => {
    while (ours.length < size) {
      const template = await homeTemplate(`n${String(ours.length).padStart(2, "0")}${freshTag("x").slice(1, 6)}`);
      ours.push(template);
      // Every third used by two bots, the next by one, the rest by none.
      for (let n = 0; n < [2, 1, 0][ours.length % 3]; n += 1) await bot({ name: `Uses ${template.tag} ${n}`, home_template_id: template.id });
    }
  };
  const measured = async (size) => {
    await grow(size);
    const { answer: list, queries } = await queriesAndAnswer(knex, () => bots.homeTemplates(as(pat)));
    const shown = new Map(list.templates.map((entry) => [entry.id, entry.usedBy]));
    assert.deepEqual(ours.map((template) => shown.get(String(template.id))), ours.map((_, index) => [2, 1, 0][(index + 1) % 3]));
    return queries;
  };
  await measured(2);
  const few = await measured(3);
  const many = await measured(40);
  assert.equal(many, few, `with 40 templates: ${many} queries, with 3: ${few}`);
  assert.equal((await bots.homeTemplates(as(pat))).canManage, false, "a member sees the list, without Edit and Delete");
  assert.equal((await bots.homeTemplates(as(pat, { manages: true }))).canManage, true);
});

test("a paused home's drafting is refused with its message, before the model is asked", async (context) => {
  const { parts, bots, pat, homeId, writes } = await setup(context);
  const paused = "This home's work is paused, so I can't start anything new.";
  const asked = [];
  const routes = registeredRoutes((http) => registerRoutes(http, {
    bots,
    approvals: {},
    notices: {},
    meter: { pausedMessage: async (home) => (asked.push(String(home)), paused), track: (_who, work) => work() },
    records: parts.records,
    streams: new Set()
  }));
  const request = {
    params: { workspaceSlug: `home-${homeId}` },
    body: { purpose: "new", describe: "keep our garden watered" },
    user: { id: pat },
    workspace: { id: homeId },
    membership: { roleSid: "owner" },
    permissions: ["workspace.settings.update"]
  };
  request.callOptions = async () => requestContextOptions(request);
  const answer = await callRoute(routes.get("POST /api/w/:workspaceSlug/bots/templates/draft").handler, request);
  assert.equal(answer.status, 402);
  assert.deepEqual([answer.body.code, answer.body.error], ["work_paused", paused]);
  assert.deepEqual(asked, [String(homeId)], "the home's pause is read");
  assert.equal(writes.length, 0, "the model isn't asked");
});
