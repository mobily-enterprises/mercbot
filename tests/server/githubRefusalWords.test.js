import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { ConnectedAppError } from "../../packages/bots/src/server/connectedApps.js";
import { githubCall } from "../../packages/bots/src/server/githubApps.js";
import { buildGithubTools } from "../../packages/bots/src/server/githubTools.js";
import { accessOf, appKey } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// What a bot is told when GitHub refuses (githubApps.js call) or when it asked for the wrong thing (githubActions.js,
// githubTools.js): Mercbot's words, each for its own case.

/** GitHub's stand-in: `routes` by "METHOD path", the rest 404 with GitHub's words; keeps "METHOD path" of each request. */
const asked = ({ method, url }) => `${method} ${new URL(url).pathname}`;
const fakeGithub = (context, routes) => routeFetch(context, routes, {
  match: (pattern, request) => pattern === asked(request),
  record: asked,
  otherwise: [404, { message: "Not Found" }]
});

/** The GitHub tools as a turn builds them, with Pat's GitHub connected and every action on. */
const githubTools = () => buildGithubTools({
  appFor: () => ({
    integrations: {
      reachableAccounts: async () => [{ id: "4", pluginId: "github", name: "", label: "pat", status: "connected" }],
      connections: { accessToken: async () => accessOf("gh-key", { app: "GitHub" }) }
    },
    reach: { userId: 7 }
  }),
  failed: (error) => ({ error: error.message }),
  statusLine: z.string().optional(),
  personAsked: z.boolean().optional(),
  inTime: (work) => work,
  untrusted: (text) => text,
  attempt: async () => ({}),
  attempted: [],
  removed: []
});

const ISSUE = "/repos/pat/app/issues/12";
const refusedWith = (message) => (error) => {
  assert.ok(error instanceof ConnectedAppError, "the bot is told, in words");
  assert.equal(error.message, message);
  return true;
};

test("a GitHub 401 says the connection may need signing in again", async (context) => {
  fakeGithub(context, { [`GET ${ISSUE}`]: [401, { message: "Bad credentials" }] });
  await assert.rejects(githubCall(appKey("k"), ISSUE), refusedWith("GitHub refused: the connection may need signing in again in Connect accounts."));
});

test("a GitHub 403 or 404 with words of its own says them, and that the account may not see the repository", async (context) => {
  fakeGithub(context, {
    [`GET ${ISSUE}`]: [404, { message: "Not Found" }],
    "GET /repos/pat/secret/issues/1": [403, { message: "Resource not accessible by integration" }]
  });
  await assert.rejects(githubCall(appKey("k"), ISSUE), refusedWith("GitHub: Not Found. The repository may not exist, or this account can't see it."));
  await assert.rejects(
    githubCall(appKey("k"), "/repos/pat/secret/issues/1"),
    refusedWith("GitHub: Resource not accessible by integration. The repository may not exist, or this account can't see it.")
  );
});

test("a GitHub 403 or 404 without words says GitHub couldn't find it or the account can't see it", async (context) => {
  fakeGithub(context, { [`GET ${ISSUE}`]: [404, ""], "GET /repos/pat/secret/issues/1": [403, {}] });
  const said = "GitHub couldn't find that, or this account can't see it.";
  await assert.rejects(githubCall(appKey("k"), ISSUE), refusedWith(said));
  await assert.rejects(githubCall(appKey("k"), "/repos/pat/secret/issues/1"), refusedWith(said));
});

test("any other GitHub refusal says GitHub's own words", async (context) => {
  fakeGithub(context, { [`PATCH ${ISSUE}`]: [422, { message: "Validation Failed" }] });
  await assert.rejects(githubCall(appKey("k"), ISSUE, { method: "PATCH", body: "{}" }), refusedWith("Validation Failed"));
});

test("any other GitHub refusal without words says GitHub's answer", async (context) => {
  fakeGithub(context, { [`PATCH ${ISSUE}`]: [409, {}] });
  await assert.rejects(githubCall(appKey("k"), ISSUE, { method: "PATCH", body: "{}" }), refusedWith("GitHub answered 409."));
});

test("a failed job's log GitHub refuses is said in GitHub's refusal words", async (context) => {
  const calls = fakeGithub(context, {
    "GET /repos/pat/app/actions/runs/77/jobs": [200, { total_count: 1, jobs: [{ id: 5, name: "test", conclusion: "failure", steps: [] }] }],
    "GET /repos/pat/app/actions/jobs/5/logs": [404, { message: "Not Found" }]
  });
  const logs = await githubTools().githubCode.execute({ action: "run_logs", repo: "pat/app", runId: 77 });
  assert.deepEqual(logs, { error: "GitHub: Not Found. The repository may not exist, or this account can't see it." });
  assert.deepEqual(calls, [
    "GET /repos/pat/app/actions/runs/77/jobs",
    "GET /repos/pat/app/actions/jobs/5/logs",
    "GET /repos/pat/app/actions/jobs/5/logs"
  ]);
});

test("github_code's file on a folder says to use tree", async (context) => {
  fakeGithub(context, { "GET /repos/pat/app/contents/src": [200, [{ name: "main.js", type: "file", path: "src/main.js" }]] });
  assert.deepEqual(await githubTools().githubCode.execute({ action: "file", repo: "pat/app", path: "src" }), { error: "src is a folder; use tree." });
});

test("github_code's tree on a file says to use file", async (context) => {
  fakeGithub(context, { "GET /repos/pat/app/contents/README.md": [200, { name: "README.md", path: "README.md", type: "file", content: "" }] });
  assert.deepEqual(await githubTools().githubCode.execute({ action: "tree", repo: "pat/app", path: "README.md" }), { error: "README.md is a file; use file." });
});

test("github_find with no search words is refused before GitHub is asked", async (context) => {
  const calls = fakeGithub(context, {});
  const tools = githubTools();
  assert.deepEqual(await tools.githubFind.execute({ action: "code", words: "  " }), { error: "Give the search words in words." });
  assert.deepEqual(await tools.githubFind.execute({ action: "repos" }), { error: "Give the search words in words." });
  assert.deepEqual(calls, []);
});
