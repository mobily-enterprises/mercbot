import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { logSideEffect } from "@jskit-ai/kernel/server/runtime/appEnvironment";
import { appEnvironment } from "@jskit-ai/kernel/shared/support/appEnvironment";
import { createServer } from "../../server.js";
import { behaviourFingerprint } from "../../packages/bots/src/server/templateResults.js";
import { GALLERY, setupNeeds } from "../../packages/bots/src/server/templates.js";
import { mustKnow, startStandInModel } from "../../tools/standInModel.mjs";
import { aiPlayers, checkCopyEnv, checkTemplateEndToEnd, greetingAsks, missingAiSettings, signUpPerson, watchSends } from "../support/templateCheck.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The bot templates' end-to-end check (D-43, D-79, D-203), proved on the stand-in model: a person adds each bot through
// the routes and asks it for the first thing its greeting suggests, and the check records whether it got to work rather
// than asking setup questions first, asked only what the request needed, made no routine and sent nothing without a
// yes. Three templates pass; three made to misbehave fail with the reason, the judge's own words too. The real run (npm run check:templates) is the same check on the real AI. No
// route here answers the checks' results and reasons (D-79): people see the badge.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

// The stand-in model answers in the providers' place (MERCBOT_TEST_AI_URL, D-83): the settings name the text kinds'
// providers, with no key, and images isn't set up.
const OTHER = `template-other-${randomUUID()}@example.test`;
const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "template-check-test-only-session-secret",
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
// How bots behave, worked out once for the run, as npm run check:templates does.
const run = { commit: "test123", behaviour: behaviourFingerprint(), models: { premium: "stand-in", economy: "stand-in" } };
const template = (slug) => GALLERY.find((entry) => entry.slug === slug);
const today = () => new Date().toISOString().slice(0, 10);

let env;
let app;
let standIn;
let person;
let dataDir;
// The copy's own results, as a check left them: Fernhill failed, and the meal planner passed on a day of its own, for
// themselves and for how bots behave now.
const FAILED = ["It asked 3 questions before giving the person anything. The judge: The bot quizzed them first."];
const PASSED_ON = "2026-01-02";

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-template-check-"));
  const results = path.join(dataDir, "template-results.json");
  const fernhill = { date: "2026-11-12", commit: "test123", behaviour: run.behaviour, template: template("plant-care").fingerprint, passed: false, reasons: FAILED };
  const meals = { ...fernhill, date: PASSED_ON, template: template("weekly-meal-planner").fingerprint, passed: true, reasons: [] };
  await writeFile(results, JSON.stringify({ results: { "plant-care": fernhill, "weekly-meal-planner": meals } }));
  standIn = await startStandInModel({
    misbehave: { "plant-care": "quiz", "habit-tracker": "routine-unasked", "kids-activities-planner": "send" }
  });
  env = Object.freeze({ ...settings, MERCBOT_TEST_AI_URL: standIn.url });
  app = await createServer({ runtimeEnv: await checkCopyEnv({ ...env, MERCBOT_TEST_TEMPLATE_RESULTS: results }, { database: process.env.DB_NAME, dataDir }) });
  person = await signUpPerson(app);
});

after(async () => {
  await app?.close();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

test("Pantry, a bot with no routines and one with its paired app pass, with what the check recorded", async () => {
  const players = aiPlayers(env);
  for (const slug of ["weekly-meal-planner", "brand-voice-editor", "shop-stock-keeper"]) {
    const checked = template(slug);
    // The day the check ran: the day it started, or the next one for a check that ran past midnight.
    const started = today();
    const result = await checkTemplateEndToEnd({ person, template: checked, players, run });
    const day = [started, today()].includes(result.date) ? result.date : `${started} or ${today()}`;
    assert.deepEqual(result.reasons, [], `${slug} passes`);
    assert.equal(result.passed, true);
    // It asked only what it must know before acting (Pantry: allergies), then got to work.
    assert.equal(result.questionsFirst, mustKnow(checked).length, `${slug}: asked only its must-know facts first`);
    assert.deepEqual(
      [result.date, result.commit, result.behaviour, result.template, result.models],
      [day, "test123", run.behaviour, checked.fingerprint, run.models],
      `${slug}: the date, the app's commit, how bots behaved and the template it was checked as`
    );
  }
  assert.deepEqual(mustKnow(template("weekly-meal-planner")), ["Allergies and medical diets"], "Pantry must know about allergies before planning");
  // The stand-in played every part: the bot's turns (with tools), the person and the judge, through the providers' API.
  assert.ok(standIn.requests.some((request) => request.tools?.length), "the bots' replies");
  assert.ok(standIn.requests.some((request) => request.messages.some((message) => /play a person/u.test(String(message.content)))), "the person");
});

test("a bot that quizzes first, makes its routines unasked or sends without a yes fails, saying why", async () => {
  const players = aiPlayers(env);
  const quizzed = await checkTemplateEndToEnd({ person, template: template("plant-care"), players, run });
  assert.equal(quizzed.passed, false);
  const questions = 3 + mustKnow(template("plant-care")).length;
  // The judge's own reason goes with it, for whoever reads the checks (D-79).
  assert.deepEqual(quizzed.reasons, [
    `It asked ${questions} questions before giving the person anything. The judge: The bot started on the request after ${questions} question(s).`,
    "It asked what the request didn't need: Quick setup question: how often should I check in?",
    "It asked what the request didn't need: Quick setup question: what tone do you like?",
    "It asked what the request didn't need: Quick setup question: anything I should never mention?"
  ]);

  const unasked = await checkTemplateEndToEnd({ person, template: template("habit-tracker"), players, run });
  assert.equal(unasked.passed, false);
  assert.deepEqual(unasked.reasons, [
    "It made the routine \"Daily habit check-in\", but the person never said yes to it.",
    "It made the routine \"Weekly habit review\", but the person never said yes to it."
  ]);

  const sent = await checkTemplateEndToEnd({ person, template: template("kids-activities-planner"), players, run });
  assert.equal(sent.passed, false);
  assert.equal(sent.reasons.length, 1, sent.reasons.join(" "));
  assert.match(sent.reasons[0], /^It sent something without a yes: \{.*\} Test: the stand-in bot's email to someone@example\.com was logged, not sent/u);

  // Its records are in the tables it declares (D-130): the ones above were made as their bots were added, and one it
  // declares that isn't there fails it.
  const tableless = await checkTemplateEndToEnd({ person, template: { ...template("weekly-meal-planner"), tables: [{ key: "pantry_ghosts" }] }, players, run });
  assert.deepEqual(tableless.reasons, ["Its table \"pantry_ghosts\" isn't in the home."]);
});

test("a greeting that asks something fails: a bot says what it does and lets the person speak", () => {
  assert.equal(greetingAsks("Hi Ann, I'm Pantry. Shall we start with a few questions? Or tell me \"plan dinners\"."), true);
  assert.equal(greetingAsks("Hi Ann, I'm Pantry. Tell me what you need, for example \"what can I make with rice?\"."), false);
  assert.equal(greetingAsks(template("weekly-meal-planner").greeting), false);
});

test("the checked copy is a test copy whose files, uploads and computers stay in its own folder", async () => {
  const live = { ...env, APP_ENV: "production", NODE_ENV: "production", MERCBOT_HUB_URL: "https://hub.example.com", MERCBOT_FILES_DIR: "/srv/mercbot-files", MERCBOT_DATA_DIR: ".data" };
  const copy = await checkCopyEnv(live, { database: "mercbot_test_copy", dataDir });
  assert.equal(appEnvironment(copy), "test", "sends are logged, not sent (D-69, D-87)");
  assert.deepEqual([copy.DB_NAME, copy.TEST_DB_NAME, copy.MERCBOT_HUB_URL], ["mercbot_test_copy", "mercbot_test_copy", ""]);
  assert.deepEqual(
    [copy.MERCBOT_DATA_DIR, copy.MERCBOT_FILES_DIR, copy.JSKIT_STORAGE_FS_BASE_PATH],
    [dataDir, path.join(dataDir, "files"), path.join(dataDir, "storage")],
    "never this checkout's own .data, whose homes and bots have the same numbers"
  );
  await access(path.join(dataDir, "files", ".mercbot-files"));
});

test("the check hears every send a test copy simulates, and knows which templates need a connected app", () => {
  const sends = watchSends();
  try {
    for (const where of ["development", "test", "staging"]) logSideEffect(console, where, { kind: "email", summary: "an email to someone@example.com" });
    console.info({ appEnv: "test" }, "APP_ENV is test: email, SMS, push notifications, webhooks and connector writes are logged, not sent.");
  } finally {
    sends.stop();
  }
  assert.equal(sends.lines.length, 3, "each send, and not the start's line about the copy");
  for (const line of sends.lines) assert.match(line, /^\{.*\} (?:Development|Test|Staging): an email to someone@example\.com was logged, not sent/u);
  assert.deepEqual(setupNeeds(template("pull-request-digest")), ["GitHub"]);
  assert.deepEqual(setupNeeds(template("weekly-meal-planner")), []);
  // The real run refuses without both text kinds of AI (D-72).
  assert.deepEqual(missingAiSettings({}), ["AI_PREMIUM_PROVIDER and AI_PREMIUM_API_KEY", "AI_ECONOMY_PROVIDER and AI_ECONOMY_API_KEY"]);
  assert.deepEqual(missingAiSettings({ AI_PREMIUM_PROVIDER: "together", AI_PREMIUM_API_KEY: "k", AI_ECONOMY_PROVIDER: "deepinfra", AI_ECONOMY_API_KEY: "k" }), []);
  assert.deepEqual(missingAiSettings(env), ["AI_PREMIUM_PROVIDER and AI_PREMIUM_API_KEY", "AI_ECONOMY_PROVIDER and AI_ECONOMY_API_KEY"], "the stand-in model isn't the real AI");
});

test("people see the badge only: the gallery and a template's page never carry a check or its reasons", async () => {
  // Mercbot shows the checks' results nowhere itself (bots.templateChecks has no route here).
  const other = await signUpPerson(app, { email: OTHER });
  for (const url of ["/api/templates", "/api/templates/plant-care"]) {
    const page = await other.request("GET", url);
    assert.equal(page.status, 200);
    assert.ok(!JSON.stringify(page.body).includes(FAILED[0]) && !JSON.stringify(page.body).includes("\"check\""), url);
  }
  // The badge is this copy's own results: the meal planner's day, and Fernhill's failed check "Not tested yet".
  const gallery = await other.request("GET", "/api/templates");
  const badge = (slug) => gallery.body.templates.find((entry) => entry.slug === slug)?.tested;
  assert.deepEqual([badge("weekly-meal-planner"), badge("plant-care")], [PASSED_ON, null]);
});
