import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServerWith } from "../../server.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { browser } from "../support/browser.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// When the apps tour shows (D-278), through the routes of a real server: a person who joined after it came sees the
// welcome tour once their welcome chat's script has said all it says, never before; once seen or skipped it never shows
// again, for them alone; signed out, both routes are refused. The tour due for people from before it (the migration's
// backfill) is appsTourBackfill.integration.test.js's.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "apps-tour-test-only-secret",
  AI_PREMIUM_PROVIDER: "together",
  AI_PREMIUM_API_KEY: "",
  AI_ECONOMY_PROVIDER: "deepinfra",
  AI_ECONOMY_API_KEY: "",
  AI_IMAGES_PROVIDER: "",
  AI_IMAGES_API_KEY: "",
  NODE_ENV: "test",
  APP_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "0"
});
const TOUR = "/api/tours/apps";
const SEEN = "/api/tours/apps/seen";

let app;
let standIn;
let dataDir;
let knex;

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-apps-tour-"));
  standIn = await startStandInModel();
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  app = await createServerWith({ runtimeEnv });
  knex = await connectTestDatabase();
});

after(async () => {
  await knex?.destroy();
  await app?.close();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/** A route's status and body. */
const answer = async (who, method, url) => {
  const { status, body } = await who.request(method, url);
  return { status, body };
};

/** A new person, signed up with their own home, and their email. */
async function person() {
  const email = `apps-tour-${randomUUID()}@example.test`;
  return { ...(await signUpPerson(app, { email })), email };
}

/** Opens the person's welcome chat (their first visit), at its first step: its id. */
async function openWelcome(who) {
  const welcome = await answer(who, "POST", `/api/w/${who.home}/chats/welcome`);
  assert.equal(welcome.status, 200, JSON.stringify(welcome.body));
  return String(welcome.body.chat.id);
}

/** Puts the welcome chat at a step of its script, as its steps would have moved it. */
const atStep = (chatId, step) => knex("conversations").where({ id: chatId }).update({ onboarding_step: step });

/** A new person whose welcome is over. */
async function welcomed() {
  const who = await person();
  await atStep(await openWelcome(who), null);
  return who;
}

test("a new person isn't shown the tour before their welcome chat, nor while its script runs", async () => {
  const who = await person();
  assert.deepEqual(await answer(who, "GET", TOUR), { status: 200, body: { show: null } });
  const chatId = await openWelcome(who);
  assert.deepEqual(await answer(who, "GET", TOUR), { status: 200, body: { show: null } });
  await atStep(chatId, "connect");
  assert.deepEqual(await answer(who, "GET", TOUR), { status: 200, body: { show: null } });
});

test("a new person is shown the welcome tour once their welcome chat's script has ended", async () => {
  const who = await person();
  await atStep(await openWelcome(who), null);
  assert.deepEqual(await answer(who, "GET", TOUR), { status: 200, body: { show: "welcome" } });
});

test("a new person is shown the welcome tour once only the Gmail nudge is left in their welcome chat", async () => {
  const who = await person();
  await atStep(await openWelcome(who), "await-nudge");
  assert.deepEqual(await answer(who, "GET", TOUR), { status: 200, body: { show: "welcome" } });
});

test("once seen, the welcome tour isn't shown again", async () => {
  const who = await welcomed();
  assert.deepEqual(await answer(who, "POST", SEEN), { status: 200, body: { show: null } });
  assert.deepEqual(await answer(who, "GET", TOUR), { status: 200, body: { show: null } });
});

test("seen twice is the same as seen once", async () => {
  const who = await welcomed();
  assert.deepEqual(await answer(who, "POST", SEEN), { status: 200, body: { show: null } });
  assert.deepEqual(await answer(who, "POST", SEEN), { status: 200, body: { show: null } });
  assert.deepEqual(await answer(who, "GET", TOUR), { status: 200, body: { show: null } });
  const { id } = await knex("users").where({ email: who.email }).first();
  assert.equal(Number((await knex("person_tours").where({ user_id: id }).count("* as n").first()).n), 1, "one row for the person");
});

test("another person's seen tour doesn't change this person's", async () => {
  const [one, other] = [await welcomed(), await welcomed()];
  assert.deepEqual(await answer(other, "POST", SEEN), { status: 200, body: { show: null } });
  assert.deepEqual(await answer(one, "GET", TOUR), { status: 200, body: { show: "welcome" } });
});

test("signed out, both of the tour's routes are refused as JSKIT refuses a signed-out request", async () => {
  const anonymous = browser(app);
  await anonymous("GET", "/api/session");
  // JSKIT's own refusal of a signed-out request, the same for any signed-in route.
  const { status, body } = await anonymous("GET", "/api/push");
  assert.equal(status, 401);
  for (const [method, url] of [["GET", TOUR], ["POST", SEEN]]) {
    const refused = await anonymous(method, url);
    assert.deepEqual({ status: refused.status, body: refused.body }, { status, body }, `${method} ${url}`);
  }
});
