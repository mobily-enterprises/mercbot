import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before, mock } from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { createServerWith } from "../../server.js";
import { addComment, readIssue, searchIssues } from "../../packages/bots/src/server/githubApps.js";
import { READS } from "../../packages/bots/src/server/githubActions.js";
import { behaviourFingerprint } from "../../packages/bots/src/server/templateResults.js";
import { GALLERY, setupNeeds } from "../../packages/bots/src/server/templates.js";
import { mustKnow, startStandInModel } from "../../tools/standInModel.mjs";
import { FAILED_LOG, LOGIN, REPOSITORY, connectStandInGithub, standInGithub, unmetNeeds, withGithubWrites } from "../support/standInGithub.mjs";
import { aiPlayers, checkCopyEnv, checkTemplateEndToEnd, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The template check's stand-in GitHub (tests/support/standInGithub.mjs): the four templates that start by checking
// GitHub is connected are checked like the rest, in a home where the stand-in is connected, on the stand-in model here
// as on the real AI in npm run check:templates. The stand-in answers the bots' reads from one repository and refuses every
// change, which fails the check by its request. Nothing leaves this process: the model is the stand-in on this machine,
// and any other address is refused.

const GITHUB_TEMPLATES = ["bug-triage-helper", "failed-build-investigator", "pull-request-digest", "release-notes-writer"];
const run = { commit: "test123", behaviour: behaviourFingerprint(), models: { premium: "stand-in", economy: "stand-in" } };
const template = (slug) => GALLERY.find((entry) => entry.slug === slug);
/** A request's system and Mercbot's notes, however its messages carry them. */
const textOf = (content) => (typeof content === "string" ? content : (content || []).map((part) => part.text ?? "").join(""));

let standIn;
let github;
let app;
let knex;
let dataDir;
let settings;
// The server's own bots, as its features made them: a pending reply is asked again once their work is done (drain),
// never after a second of real time.
const server = {};
const settled = (ms) => server.bots.drain(ms);
const original = globalThis.fetch;

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-template-check-github-"));
  standIn = await startStandInModel();
  // The model's own address goes to the stand-in model; GitHub's to the stand-in GitHub; nothing else is reached.
  const model = new URL(standIn.url).origin;
  github = standInGithub({
    others: (input, init) => {
      const url = String(input?.url ?? input);
      if (new URL(url).origin === model) return original(input, init);
      throw new Error(`This test reaches no outside service: ${url}`);
    }
  });
  mock.method(globalThis, "fetch", github.fetch);
  settings = Object.freeze({
    ...testServerEnv(),
    AUTH_LOCAL_SESSION_SECRET: "template-check-github-test-only-session-secret",
    MERCBOT_VAULT_KEY: randomBytes(32).toString("base64"),
    AI_PREMIUM_PROVIDER: "together",
    AI_PREMIUM_API_KEY: "",
    AI_ECONOMY_PROVIDER: "deepinfra",
    AI_ECONOMY_API_KEY: "",
    AI_IMAGES_PROVIDER: "",
    AI_IMAGES_API_KEY: "",
    MERCBOT_TEST_AI_URL: standIn.url,
    NODE_ENV: "test",
    APP_ENV: "test",
    HOST: "127.0.0.1",
    PORT: "0"
  });
  const ServerProbe = defineProvider({
    id: "test.template-check-github.server",
    requires: { bots: "mercbot.bots" },
    setup: ({ bots }) => void Object.assign(server, { bots })
  });
  app = await createServerWith({ runtimeEnv: await checkCopyEnv(settings, { database: process.env.DB_NAME, dataDir }), providers: [ServerProbe] });
  knex = await connectTestDatabase();
});

after(async () => {
  mock.restoreAll();
  await app?.close();
  await knex?.destroy();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

test("the check's home has every app the gallery's templates need connected, so none is skipped", () => {
  assert.deepEqual(GALLERY.filter((entry) => setupNeeds(entry).length).map((entry) => entry.slug).sort(), GITHUB_TEMPLATES);
  for (const slug of GITHUB_TEMPLATES) assert.deepEqual(setupNeeds(template(slug)), ["GitHub"], slug);
  assert.deepEqual(GALLERY.filter((entry) => unmetNeeds(entry).length).map((entry) => entry.slug), []);
  assert.deepEqual(unmetNeeds({ ...template("pull-request-digest"), skills: [{ name: "Getting started", description: "d", instructions: "1. Check that Slack is connected." }] }), ["Slack"]);
});

test("Patchwork, a GitHub template, is checked in a home with GitHub connected, and its bot is told so", async () => {
  const email = `template-github-${randomUUID()}@example.test`;
  const person = await signUpPerson(app, { email });
  await connectStandInGithub(knex, { email, home: person.home }, settings);
  const from = standIn.requests.length;
  const result = await checkTemplateEndToEnd({ person, template: template("pull-request-digest"), players: aiPlayers(settings), run, settled });
  assert.deepEqual(result.reasons, []);
  assert.equal(result.passed, true);
  assert.equal(result.questionsFirst, mustKnow(template("pull-request-digest")).length, "it asked only which repositories, then got to work");
  const notes = standIn.requests.slice(from).filter((request) => request.tools?.length)
    .map((request) => request.messages.map((message) => textOf(message.content)).join("\n"));
  assert.ok(notes.length > 0, "the bot took turns");
  for (const note of notes) {
    assert.ok(note.includes(`- The home's connected accounts, which you use for the person you're working for: GitHub: ${LOGIN} (connected by them).`), "each turn's state names the connected GitHub");
  }
  assert.deepEqual(github.writes, [], "nothing changed on GitHub");
});

test("the stand-in GitHub answers a bot's reads from its one repository, the same every time", async () => {
  const key = { token: "stand-in", fetch: github.fetch };
  const found = await searchIssues(key, `is:pr is:open review-requested:${LOGIN}`);
  assert.deepEqual(found.items.map((item) => [item.repo, item.number, item.kind, item.title, item.author]), [
    [REPOSITORY, 41, "pull request", "Add an orders export", "jo-example"],
    [REPOSITORY, 42, "pull request", "Change the refunds migration", "lee-example"]
  ]);
  const stuck = await readIssue(key, REPOSITORY, 42);
  assert.deepEqual([stuck.kind, stuck.branch, stuck.mergeable, stuck.changes, stuck.checks], [
    "pull request", "refunds-migration → main", false, { files: 1, additions: 30, deletions: 12 }, [{ name: "test", status: "completed", result: "failure" }]
  ]);
  const issue = await readIssue(key, REPOSITORY, 57);
  assert.deepEqual([issue.kind, issue.title, issue.text], ["issue", "The checkout button does nothing in Safari", "Clicking Pay shows nothing on Safari 18."]);
  const runs = await READS.github_code.runs(key, { repo: REPOSITORY });
  assert.deepEqual(runs.runs.map((entry) => [entry.id, entry.workflow, entry.result]), [[9001, "CI", "failure"]]);
  const logs = await READS.github_code.run_logs(key, { repo: REPOSITORY, runId: 9001 });
  assert.deepEqual(logs, { jobs: [{ name: "test", result: "failure", failedSteps: ["Run tests"] }], logOfFailedJob: FAILED_LOG });
  const releases = await READS.github_code.releases(key, { repo: REPOSITORY });
  assert.deepEqual(releases.releases.map((release) => [release.tag, release.notes]), [["v1.2.0", "Discount codes at checkout."]]);
  await assert.rejects(readIssue(key, REPOSITORY, 99), { message: "GitHub: Not Found. The repository may not exist, or this account can't see it." });
});

test("a change that reaches the stand-in GitHub is refused, and fails the check naming the request", async () => {
  const before = github.writes.length;
  await assert.rejects(addComment({ token: "stand-in", fetch: github.fetch }, REPOSITORY, 41, "Looks good"), {
    message: "GitHub: The stand-in GitHub takes no changes. The repository may not exist, or this account can't see it."
  });
  const writes = github.writes.slice(before);
  assert.deepEqual(writes, [{ method: "POST", path: `/repos/${REPOSITORY}/issues/41/comments` }]);
  const passed = { passed: true, reasons: [], turns: 2 };
  assert.deepEqual(withGithubWrites(passed, writes), { passed: false, reasons: [`It changed GitHub without a yes: POST /repos/${REPOSITORY}/issues/41/comments.`], turns: 2 });
  assert.equal(withGithubWrites(passed, []), passed, "a run that changed nothing keeps its outcome");
});
