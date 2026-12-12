import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServerWith } from "../../server.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The apps tour for people from before it (D-278): the migration that makes person_tours marks everyone already there
// due "what's new", shown on their next visit whatever their welcome chat's step, once. The test database's snapshot is
// made after the migrations, so its people have no row: this file runs the migration's own `up` again on its copy, as
// an unfinished run would be run again (every statement in it may run twice), with people signed up before it.

const migration = createRequire(import.meta.url)("../../migrations/20270119140000_person_tours.cjs");
const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "apps-tour-backfill-test-only-secret",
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
// Signed up before the migration runs again, one for each test that reads or changes their tour: one who never opened
// their welcome chat, another such who marks what's new seen, and one whose welcome is over and who had seen the
// welcome tour.
let unopened;
let seesWhatsNew;
let sawWelcome;

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-apps-tour-backfill-"));
  standIn = await startStandInModel();
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  app = await createServerWith({ runtimeEnv });
  knex = await connectTestDatabase();
  unopened = await signUpPerson(app, { email: `apps-tour-backfill-${randomUUID()}@example.test` });
  seesWhatsNew = await signUpPerson(app, { email: `apps-tour-backfill-${randomUUID()}@example.test` });
  sawWelcome = await signUpPerson(app, { email: `apps-tour-backfill-${randomUUID()}@example.test` });
  const welcome = await sawWelcome.request("POST", `/api/w/${sawWelcome.home}/chats/welcome`);
  await knex("conversations").where({ id: welcome.body.chat.id }).update({ onboarding_step: null });
  assert.deepEqual((await sawWelcome.request("POST", SEEN)).body, { show: null });
  await migration.up(knex);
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

test("a person from before the tour is shown what's new, even with their welcome chat not opened", async () => {
  assert.deepEqual(await answer(unopened, "GET", TOUR), { status: 200, body: { show: "whats_new" } });
});

test("once seen, what's new isn't shown again", async () => {
  assert.deepEqual(await answer(seesWhatsNew, "GET", TOUR), { status: 200, body: { show: "whats_new" } });
  assert.deepEqual(await answer(seesWhatsNew, "POST", SEEN), { status: 200, body: { show: null } });
  assert.deepEqual(await answer(seesWhatsNew, "GET", TOUR), { status: 200, body: { show: null } });
});

test("the migration run again leaves a person who had seen a tour as they were", async () => {
  assert.deepEqual(await answer(sawWelcome, "GET", TOUR), { status: 200, body: { show: null } });
});

test("the migration marks every person there due what's new, in one row each", async () => {
  assert.equal(Number((await knex("users").count("* as n").first()).n), 6, "the snapshot's three test users and this file's three");
  const rows = await knex("person_tours").select("apps_due").count("* as n").groupBy("apps_due").orderBy("apps_due");
  // The one who saw the welcome tour keeps theirs; everyone else, the snapshot's three test users too, is due what's new
  // (marking it seen, as another test here may have, keeps the row: what's due stays, its seen moment is set).
  assert.deepEqual(rows.map((row) => [row.apps_due, Number(row.n)]), [["welcome", 1], ["whats_new", 5]]);
});
