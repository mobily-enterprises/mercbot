import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { templateDescription } from "../../packages/apps/src/server/templates.js";
import { appsHome, botDirectoryOf } from "../support/appsHome.mjs";
import { membersOn } from "../support/appsFeatures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";

// Every app has a bot to talk to (D-147), the apps' side, on the test database: the app guide kept with each version as
// it's saved and published, never written per turn; the bot an app's chat is with; the brief it's told; and the
// person's chat with it. The bots' chats are a stand-in here (appBotChats.integration.test.js has the real ones).

// A template with neither a brief nor a bot of its own: its app is told the brief written from its name and purpose.
const PLAIN_TEMPLATES = new URL("../../packages/apps/templates/", import.meta.url);
const PLAIN = readdirSync(PLAIN_TEMPLATES).filter((name) => name.endsWith(".json")).sort()
  .map((name) => JSON.parse(readFileSync(new URL(name, PLAIN_TEMPLATES), "utf8")))
  .find((template) => !template.bot && !template.definition.brief);

/** A home with Otto (its main bot) and Coach, and the chats the app's chat button asks for, kept to be read. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const bots = botDirectoryOf(knex);
  const ids = {};
  const asked = [];
  const faces = async () => [
    { id: ids.otto, name: "Otto", color: "#1E86FC", shape: "cloud", main: true, archived: false },
    { id: ids.coach, name: "Coach", color: "#0B8043", shape: "tuft", main: false, archived: Boolean(ids.coachArchived) }
  ];
  const records = {
    ...bots,
    directory: { ...bots.directory, homeBotFaces: faces },
    chats: { ...membersOn(knex), appBotChat: async (input) => (asked.push(input), { id: "900", ...input }) }
  };
  const home = await appsHome(cleanup, { slug: "apps-bot", knex, records });
  for (const name of ["Otto", "Coach"]) {
    ids[name.toLowerCase()] = String((await knex("bots").insert({ workspace_id: home.workspaceId, made_by: home.userId, name, color: "#1E86FC" }).returning("id"))[0].id);
  }
  const actor = { type: "person", id: home.userId, name: "Pat" };
  return { knex, home, ids, asked, actor };
}

const versionRow = (knex, id) => knex("app_versions").where({ id }).first("guide", "published_at");

test("saving and publishing keep the version's app guide, and an app chat's turn reads it, never writing it again", async (context) => {
  const { knex, home, actor } = await setup(context);
  const { apps, appBots } = home.apps;
  const { app, errors } = await home.apps.installTemplate(home.ctx(actor), "learn_to_program", {});
  assert.deepEqual(errors, []);
  const draftId = (await knex("apps").where({ id: app.id }).first("draft_version_id")).draft_version_id;
  const drafted = (await versionRow(knex, draftId)).guide;
  // Saving the draft wrote its guide (appGuide.test.js proves the rest of what it says), with the draft's scripts, each
  // job's table named by its key though the scripts keep it by id.
  const lines = drafted.split("\n");
  assert.deepEqual(lines.slice(0, 5), [
    "# The app guide of \"Learn to program\"",
    "Written by Mercbot from the app itself: its screens, tables and scripts as they are in this version.",
    "What it's for: Learn Python or JavaScript your way: say what you want to learn, how much you know and what you'd like to make, and its coach writes you a course of short lessons, quizzes and exercises. Your code is checked by tests on a real computer, and when it fails the coach explains why. Comes with Make your own LLM, a ready-made course that builds a tiny language model by hand.",
    "It opens on Courses (screen learn).",
    "Its navigation (a bottom bar on a phone, a rail wider): Courses (learn), Make an LLM (llm)."
  ]);
  assert.deepEqual(lines.slice(lines.indexOf("## Scripts")), [
    "## Scripts",
    "- answer (action, a button runs it): Keeps the person's own answer to a quiz question, and whether it's right.",
    "- build_course (job, when prog_courses records change (update), if =\"plan\" in changed && row.plan != \"\"): Makes the bot's plan into units and lessons to write, keeping the lessons whose title stays the same with everyone's progress.",
    "- carry_on (action, a button runs it): Opens the lesson the person carries on with: the first ready one they haven't done in the course they last finished a lesson in, else in the newest course.",
    "- check (action, a button runs it): Runs the person's code with the lesson's tests on the computer, keeps the attempt, celebrates a pass, and has the bot explain a failure in plain words.",
    "- llm_check (action, a button runs it): Runs the person's code with the lesson's checks on the computer, keeps what happened, and celebrates a pass.",
    "- llm_clear_chat (action, a button runs it): Clears the person's chat with their model.",
    "- llm_lessons (source, a screen reads what it answers): Lists the course's lessons with how far the person is in each, in their language.",
    "- llm_mine (action, a button runs it): Opens the person's own model: their book, its training and their chat with it.",
    "- llm_open (action, a button runs it): Opens a lesson (or the next one the person hasn't passed) with their own code for it, starting from the lesson's starting code.",
    "- llm_reply (action, a button runs it): Sends the person's words to their trained model on the computer and keeps its reply in their chat.",
    "- llm_start (action, a button runs it): Starts the person's course in the language they pick, or switches it to the other.",
    "- llm_train (job, when llm_learners records change (update), if =row.status == \"Training\" && \"status\" in changed): Trains a person's model on their book on the computer when they press Train, and keeps it on their record.",
    "- my_courses (source, a screen reads what it answers): The home's courses, newest first, each with how many of its lessons the person has done.",
    "- open (action, a button runs it): Opens a lesson (or the next one the person hasn't done) with their own code for it, starting from the lesson's starting code.",
    "- plan_course (job, when prog_courses records change (any), if =row.status == \"Planning\" && \"status\" in changed): When a course is new or planned again, has the app's bot plan its units and lessons from what the person wants, their language and level.",
    "- put_away_progress (job, when prog_lessons records change (update), if =row.status == \"Put away\" && \"status\" in changed): Puts away everyone's progress in the lessons a course's new plan put away, so a course counts only its lessons done.",
    "- quiz (action, a button runs it): Opens the person's next quiz question of a lesson, or the lesson once they've answered every one; again starts the quiz afresh.",
    "- quiz_choices (source, a screen reads what it answers): A question's answers to pick from, each with its letter, as the rows of a list.",
    "- rewrite (action, a button runs it): Writes a course's lessons that couldn't pass their own tests again, from the start.",
    "- up_next (source, a screen reads what it answers): The lesson the person carries on with: the first ready one they haven't done in the course they last finished a lesson in, else in the newest course.",
    "- verify_lessons (job, when prog_lessons records change (update), if =\"material\" in changed && row.material != \"\"): Runs each written lesson's solution against its tests on the computer: a lesson whose tests pass is ready, one that fails goes back to the bot to fix, at most t…",
    "- write_lessons (job, when prog_lessons records change (any), if =row.status == \"Writing\" && \"status\" in changed): Has the app's bot write each new lesson: its explanation, quiz, and an exercise with starting code, a solution and tests."
  ]);

  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, home.options);
  const published = await versionRow(knex, draftId);
  assert.ok(published.published_at instanceof Date, "it's published");
  assert.equal(String((await knex("apps").where({ id: app.id }).first("live_version_id")).live_version_id), String(draftId), "it's the live version now");
  assert.equal(published.guide, drafted, "publishing kept the same guide, with the scripts that went live");

  // A turn reads what's kept: a guide changed in the database comes back as it is, so nothing wrote it per turn.
  await knex("app_versions").where({ id: draftId }).update({ guide: "KEPT GUIDE" });
  const turn = await appBots.forTurn(app.id, home.options);
  const { brief } = JSON.parse(readFileSync(new URL("../../packages/apps/templates/learn_to_program.json", import.meta.url), "utf8")).definition;
  assert.deepEqual(turn, { name: "Learn to program", slug: app.slug, guide: "KEPT GUIDE", brief }, "its brief is its template's");

  // A version from before guides were kept gets one the first time a turn needs it, written once, the same as publishing's.
  await knex("app_versions").where({ id: draftId }).update({ guide: null });
  assert.equal((await appBots.forTurn(app.id, home.options)).guide, drafted);
  assert.equal((await versionRow(knex, draftId)).guide, drafted, "and kept");
});

test("an app's chat is with its own bot, else the home's main bot, and an app without a brief gets one from its name and purpose", async (context) => {
  const { knex, home, ids, asked, actor } = await setup(context);
  const { apps, appBots } = home.apps;
  const { app } = await home.apps.installTemplate(home.ctx(actor), PLAIN.key, {});
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, home.options);
  const answered = await appBots.botChat(app.slug, home.options);
  assert.deepEqual(answered.bot, { id: ids.otto, name: "Otto", color: "#1E86FC", shape: "cloud" }, "no bot of its own: the main bot");
  assert.deepEqual(asked, [{ appId: app.id, botId: ids.otto, title: app.name }], "the person's chat with it, named after the app");
  const { brief } = await appBots.forTurn(app.id, home.options);
  assert.equal(brief, `You're the bot of the app "${app.name}", which is for this: ${templateDescription(PLAIN.key)}. ` +
    "Help the person with what they're doing in it: answer questions about what's on their screen, explain how the app works, and look up or change its records for them when they ask.");

  await knex("apps").where({ id: app.id }).update({ bot_id: ids.coach });
  assert.equal((await appBots.botChat(app.slug, home.options)).bot.name, "Coach", "its own bot");
  ids.coachArchived = true;
  assert.equal((await appBots.botChat(app.slug, home.options)).bot.name, "Otto", "an archived bot gives way to the main bot");

  const view = await apps.createApp(actor, { name: "A view", kind: "view" }, home.options);
  await assert.rejects(appBots.botChat(view.slug, home.options), { statusCode: 409, code: "apps_view_refused", message: "A view can't have a bot to talk to." });
});
