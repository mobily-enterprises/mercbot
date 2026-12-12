// npm run check:templates [-- <slug> ...]: every bot template, or the ones named, checked end to end on the real AI
// (D-43, D-79, D-203). For each, a new person adds the bot through Mercbot's routes and, AI-played, asks it for the first
// thing its greeting suggests, and the check records whether the bot got to work rather than asking setup questions
// first, asked only what the request needed, made no routine and sent nothing without a yes (on two runs of up to three, each as a new person: one run on a real AI can be unlucky),
// with the date, the app's commit, the fingerprint of how bots behave (D-79) and the reasons, in
// bot-templates/checks/results.json, which the gallery reads at start. Commit that file afterwards. Run it
// after changing how bots behave and before publishing: a result counts only for the fingerprint it ran on.
//
// It needs the two text kinds of AI (D-72): AI_PREMIUM_PROVIDER and AI_PREMIUM_API_KEY, AI_ECONOMY_PROVIDER and
// AI_ECONOMY_API_KEY (development keys, in .env). Without them, or where APP_ENV is staging or production, it refuses and
// writes nothing. It runs Mercbot in this process on a test database of its own, `<TEST_DB_NAME>_tc`, restored afresh
// from a snapshot of the migrations and the test users as the test suites' are (JSKIT's prepareTestDatabases(), knexfile.js's
// testDatabaseSchema), apart from theirs, since a check runs for many minutes, and kept for the next check, and a
// temporary folder for its files, gone at the end; as a test copy with APP_ENV=test, as `jskit test` runs tests: every
// send is logged, not sent (D-69, D-87), and the check hears each one. Each person's home has GitHub connected, a
// stand-in in this process with a Vault key of the run's own (tests/support/standInGithub.mjs), so the templates that
// start by checking it are checked too; a change their bot makes there fails them.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isStagingOrProduction } from "@jskit-ai/kernel/shared/support/appEnvironment";
import { loadEnvFile } from "../server/lib/envFile.js";

loadEnvFile();
// Never on a staging or production server, whose settings are real (APP_ENV, D-87); anywhere else it runs as a test.
if (String(process.env.APP_ENV ?? "").trim() && isStagingOrProduction(process.env)) {
  console.error(`The template check never runs where APP_ENV is ${process.env.APP_ENV.trim()}: it runs as a test copy. Nothing was checked.`);
  process.exit(2);
}
process.env.APP_ENV = "test";
const { RESULTS_FILE, behaviourFingerprint } = await import("../packages/bots/src/server/templateResults.js");
const check = await import("../tests/support/templateCheck.mjs");

const missing = check.missingAiSettings(process.env);
if (missing.length) {
  console.error(
    `The template check needs the real AI, and ${missing.join(" and ")} aren't set (D-72). Nothing was checked and no ` +
      "result was written. Put the development keys in .env and run npm run check:templates again."
  );
  process.exit(2);
}
if (!String(process.env.TEST_DB_NAME || "").trim()) {
  console.error("The template check runs on a copy of the test database: set TEST_DB_NAME. Nothing was checked.");
  process.exit(2);
}

const { GALLERY } = await import("../packages/bots/src/server/templates.js");
const githubStandIn = await import("../tests/support/standInGithub.mjs");
const asked = process.argv.slice(2);
const unknown = asked.filter((slug) => !GALLERY.some((template) => template.slug === slug));
if (unknown.length) {
  console.error(`No template is called ${unknown.join(", ")}. Nothing was checked.`);
  process.exit(2);
}
const chosen = asked.length ? GALLERY.filter((template) => asked.includes(template.slug)) : GALLERY;

// Each text kind answers once before anything else, so a refused key stops the run instead of failing every template.
// The check's own calls, done for no home, as its players' are (templateCheck.mjs), named for the meter's warning.
const { chatModel, generateOnce } = await import("@jskit-ai/agent/server");
const { modelSettings } = await import("../packages/account/src/server/providers/index.js");
const { untracked } = await import("../packages/account/src/server/meter.js");
for (const [work, kind] of [["chat", "premium"], ["build", "economy"]]) {
  try {
    await untracked("tests.template-check-ready", () => generateOnce({ model: chatModel(modelSettings(process.env, work)), system: "Reply with the word OK.", messages: [{ role: "user", content: "Ready?" }], maxOutputTokens: 20 }));
  } catch (error) {
    const status = error?.statusCode ?? error?.lastError?.statusCode;
    console.error(`The ${kind} AI didn't answer${status ? ` (status ${status})` : ""}: check its provider and key. Nothing was checked.`);
    process.exit(3);
  }
}

const { prepareTestDatabases } = await import("@jskit-ai/database-runtime/server/testDatabases");
const { default: knexConfig, testDatabaseSchema } = await import("../knexfile.js");
const checkDatabase = (name) => `${name}_tc`;
const { databases: [database] } = await prepareTestDatabases({
  knexConfig,
  environment: { ...process.env, TEST_DB_NAME: checkDatabase(process.env.TEST_DB_NAME.trim()) },
  schema: testDatabaseSchema
});
const dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-template-check-"));
let app;
let knex;
const server = {};
const settled = (ms) => server.bots.drain(ms);
const counts = { passed: 0, failed: 0, skipped: 0 };
// GitHub's API answered by the stand-in; every other address, the real AI's among them, as before.
const github = githubStandIn.standInGithub({ others: globalThis.fetch });
globalThis.fetch = github.fetch;
try {
  Object.assign(process.env, { DB_NAME: database, TEST_DB_NAME: database, MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") });
  const { createServerWith } = await import("../server.js");
  const { defineProvider } = await import("@jskit-ai/kernel/shared/capabilities");
  const runtimeEnv = await check.checkCopyEnv(process.env, { database, dataDir });
  // The server's own bots, as its features made them: a pending reply is asked again once their work is done (drain).
  const ServerProbe = defineProvider({
    id: "scripts.check-templates.server",
    requires: { bots: "mercbot.bots" },
    setup: ({ bots }) => void Object.assign(server, { bots })
  });
  app = await createServerWith({ runtimeEnv, providers: [ServerProbe] });
  const { connectTestDatabase } = await import("../tests/support/testDatabase.mjs");
  knex = await connectTestDatabase();
  // A new person in a home of their own, with the stand-in GitHub connected there.
  const signUp = async () => {
    const email = `template-check-${randomUUID()}@example.test`;
    const signedUp = await check.signUpPerson(app, { email });
    await githubStandIn.connectStandInGithub(knex, { email, home: signedUp.home }, runtimeEnv);
    return signedUp;
  };
  const person = await signUp();
  const players = check.aiPlayers(process.env);
  // How bots behave, worked out once for the whole run, as Mercbot does at start (D-79).
  const run = { commit: check.appCommit(), behaviour: behaviourFingerprint(), models: check.modelsOf(process.env) };
  const file = JSON.parse(await readFile(RESULTS_FILE, "utf8"));
  console.log(`Checking ${chosen.length} template${chosen.length === 1 ? "" : "s"} at ${run.commit}, how bots behave ${run.behaviour}, on ${run.models.premium} (person and judge: ${run.models.economy}).`);
  for (const template of chosen) {
    const needs = githubStandIn.unmetNeeds(template);
    if (needs.length) {
      console.log(`- ${template.slug} (${template.name}): skipped, its setup needs ${needs.join(" and ")} connected, which the check's home doesn't have. Its result is unchanged.`);
      counts.skipped += 1;
      continue;
    }
    const started = Date.now();
    // Up to three runs, each as a new person in a home of their own: it passes on two (a single run on a real AI can be
    // unlucky either way).
    const outcomes = [];
    while (!check.decided(outcomes)) {
      const changed = github.writes.length;
      const outcome = await check.checkTemplateEndToEnd({ person: outcomes.length ? await signUp() : person, template, players, run, settled });
      outcomes.push(githubStandIn.withGithubWrites(outcome, github.writes.slice(changed)));
    }
    const result = check.combinedResult(outcomes);
    file.results[template.slug] = result;
    // Written after each template, so a run cut short keeps what it found.
    await writeFile(RESULTS_FILE, `${JSON.stringify(file, null, 2)}\n`);
    const took = `${Math.round((Date.now() - started) / 1000)} s`;
    if (result.passed) {
      counts.passed += 1;
      console.log(`- ${template.slug} (${template.name}): passed ${result.runs.passed} of ${result.runs.of} runs, ${result.questionsFirst} questions before working, ${result.turns} turns, ${took}.`);
    } else {
      counts.failed += 1;
      console.log(`- ${template.slug} (${template.name}): FAILED, passed ${result.runs.passed} of ${result.runs.of} runs, ${took}:`);
      for (const reason of result.reasons) console.log(`    ${reason}`);
    }
  }
  console.log(`Done: ${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped. The results are in ${path.relative(process.cwd(), RESULTS_FILE)}; commit them.`);
} finally {
  await app?.close();
  await knex?.destroy();
  await rm(dataDir, { recursive: true, force: true });
}
process.exit(counts.failed ? 1 : 0);
