import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { createServer } from "../../server.js";
import { browser } from "../support/browser.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The home's recurring tasks through the app's real route (GET /api/w/<home>/recurring-tasks, D-132) on the disposable
// test database: nobody signed out or outside the home reads them; a member reads only the tasks of the chats they can
// open and the costs of their own, whatever the request says; and the routes the list's switches and menus call keep
// their own rules.
for (const name of ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "TEST_DB_NAME"]) {
  assert.ok(process.env[name]?.trim(), `${name} must explicitly identify a disposable test database.`);
}

const runtimeEnv = {
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "recurring-tasks-route-test-only-secret",
  AUTH_LOCAL_EMAIL_CONFIRMATION: "false",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  PORT: "0",
  SERVER_SURFACE: "all"
};
const JSON_API = "application/vnd.api+json";
const PASSWORD = "Recurring-tasks-route-test-password-2026!";

/** Someone registered and signed in: their session and id. */
async function person(app, knex, label) {
  const request = browser(app);
  const email = `${label}-${randomUUID()}@example.test`;
  assert.equal((await request("GET", "/api/session")).status, 200);
  const registered = await request("POST", "/api/register", { json: { email, password: PASSWORD } });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  return { request, id: String((await knex("users").where({ email }).first()).id) };
}

const SIGNED_OUT = Object.freeze({ status: 401, body: { error: "Authentication required.", code: "auth.session.required", params: {} } });
const NO_HOME = Object.freeze({ status: 404, body: { error: "Workspace not found.", code: "workspaces.workspace.notFound", params: {} } });
const NOT_THEIRS_TO_RESUME = Object.freeze({
  status: 403,
  body: { error: "Only the person who made this routine can resume it: it runs as them.", code: "bots_routine_resume_forbidden", params: {} }
});
const NO_ROUTINE = Object.freeze({ status: 404, body: { error: "Routine not found.", code: "bots_routine_not_found", params: {} } });

// One server, home and set of routines for the file, made before its tests; no test changes them (each change it asks
// for is refused). Usage is keyed to today: the route adds up the last 30 days from its own today, with no upper
// bound, so a run across midnight still counts it.
let app;
let knex;
const made = [];
let ann;
let ben;
let cy;
let slug;
let weather;
let diary;

before(async () => {
  app = await createServer({ runtimeEnv });
  knex = await connectTestDatabase();
  ann = await person(app, knex, "ann");
  ben = await person(app, knex, "ben");
  cy = await person(app, knex, "cy");
  const created = await ann.request("POST", "/api/workspaces", { json: { data: { type: "workspaces", attributes: { name: "Routines home" } } }, headers: { "content-type": JSON_API } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  slug = encodeURIComponent(created.body.data.attributes.slug);
  const homeId = String(created.body.data.id);
  made.push(homeId);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: ben.id, role_sid: "member", status: "active" });
  const [bot] = await knex("bots").insert({ made_by: ann.id, workspace_id: homeId, name: "Scout", color: "#1E86FC" }).returning("id");
  const botId = String(bot.id);
  const shared = await seedChat(knex, { homeId, kind: "private", title: "Team", people: [ann.id, ben.id], bots: [botId] });
  const annsOwn = await seedChat(knex, { homeId, kind: "private", title: "Ann's diary", people: [ann.id], bots: [botId] });
  const routine = async (chat, name, fields = {}) => String((await knex("bot_routines").insert({
    workspace_id: homeId, chat_bot_id: chat.chatBotIds.get(botId), made_by: ann.id, name, schedule: "Every day at 7:00 (UTC)",
    instructions: name, cron: "0 7 * * *", timezone: "UTC", ...fields
  }).returning("id"))[0].id);
  weather = await routine(shared, "Weather", { enabled: false });
  diary = await routine(annsOwn, "Diary");
  const today = new Date().toISOString().slice(0, 10);
  await knex("usage_tasks_daily").insert([weather, diary].map((id) => ({
    workspace_id: homeId, day: today, task_kind: "routine", task_id: id, user_id: ann.id, runs: 1, calls: 1, cost_nano: 4e6
  })));
});

after(async () => {
  if (knex) {
    await knex("usage_tasks_daily").whereIn("workspace_id", made).del();
    await knex("workspaces").whereIn("id", made).del();
    await knex.destroy();
  }
  await app?.close();
});

const list = (who, query = "") => who.request("GET", `/api/w/${slug}/recurring-tasks${query}`);
const answered = (answer) => ({ status: answer.status, body: answer.body });

test("someone signed out is refused the recurring tasks", async () => {
  const anonymous = browser(app);
  await anonymous("GET", "/api/session");
  assert.deepEqual(answered(await list({ request: anonymous })), SIGNED_OUT);
});

test("someone outside the home is refused its recurring tasks, as if it weren't there", async () => {
  assert.deepEqual(answered(await list(cy)), NO_HOME);
});

// A member: only the chats they can open, and no cost of a task that runs as someone else, whatever they ask for.
for (const query of ["", "?manages=true", "?scope=home&userId="]) {
  test(`a member reads only the tasks of the chats they can open and none of another's costs (${query || "plain"})`, async () => {
    const answer = await list(ben, query.endsWith("=") ? `${query}${ann.id}` : query);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.deepEqual(answer.body.tasks.map((task) => [task.name, task.cost]), [["Weather", null]]);
    assert.deepEqual([answer.body.costScope, answer.body.others, answer.body.notListedNano], ["own", null, 0], "Ann's diary's cost doesn't reach Ben");
  });
}

test("a member may do nothing to a paused routine that runs as someone else but see it", async () => {
  assert.deepEqual((await list(ben)).body.tasks[0].can, { pause: false, resume: false, edit: false, delete: false });
});

// The routes behind the list's controls keep their own rules.
test("a member can't resume a routine that runs as someone else", async () => {
  assert.deepEqual(answered(await ben.request("PATCH", `/api/w/${slug}/routines/${weather}`, { json: { enabled: true } })), NOT_THEIRS_TO_RESUME);
  assert.equal((await knex("bot_routines").where({ id: weather }).first()).enabled, false, "it stays paused");
});

test("a member can't change a routine in a chat they can't open: it isn't there for them", async () => {
  assert.deepEqual(answered(await ben.request("PATCH", `/api/w/${slug}/routines/${diary}`, { json: { enabled: false } })), NO_ROUTINE);
  assert.equal((await knex("bot_routines").where({ id: diary }).first()).enabled, true, "it stays on");
});

test("a member can't delete a routine in a chat they can't open: it isn't there for them", async () => {
  assert.deepEqual(answered(await ben.request("DELETE", `/api/w/${slug}/routines/${diary}`)), NO_ROUTINE);
  assert.equal(await knex("bot_routines").where({ id: diary }).first().then(Boolean), true, "her diary stays");
});

test("a member can't delete a routine that runs as someone else in a chat they can open: refused, and it stays", async () => {
  assert.deepEqual(answered(await ben.request("DELETE", `/api/w/${slug}/routines/${weather}`)), {
    status: 403,
    body: {
      error: "Only the person who made this routine, or an owner or admin of the home, can delete it. You can pause it.",
      code: "bots_routine_delete_forbidden",
      params: {}
    }
  });
  assert.equal(await knex("bot_routines").where({ id: weather }).first().then(Boolean), true, "Ann's routine stays");
});

test("the home's owner reads every recurring task, with its cost", async () => {
  const owner = await list(ann);
  assert.equal(owner.status, 200);
  assert.deepEqual(owner.body.tasks.map((task) => [task.name, task.cost?.nano]).sort(), [["Diary", 4e6], ["Weather", 4e6]]);
  assert.equal(owner.body.costScope, "home");
});
