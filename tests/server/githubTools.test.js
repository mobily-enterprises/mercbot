import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { activity } from "../../packages/bots/src/server/githubApps.js";
import { GITHUB_ACTIONS, buildGithubTools } from "../../packages/bots/src/server/githubTools.js";
import { accessOf, appKey } from "../support/appKey.mjs";

// The rest of the person's GitHub (D-42), against a stand-in for GitHub's API.
function fakeGithub(context, routes) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: decodeURIComponent(String(url)), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    const match = Object.entries(routes).find(([pattern]) => {
      const [method, part] = /^(GET|POST|PUT|PATCH|DELETE) /u.test(pattern) ? [pattern.split(" ")[0], pattern.slice(pattern.indexOf(" ") + 1)] : ["", pattern];
      return (!method || method === (options.method || "GET")) && decodeURIComponent(String(url)).includes(part);
    });
    const [status, body, headers = {}] = match ? match[1] : [404, { message: "Not Found" }];
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
  };
  context.after(() => { globalThis.fetch = original; });
  return calls;
}

// Each key handed out, with its own paced fetch (appKey.mjs, D-96).
const handed = [];
const integrations = {
  reachableAccounts: async () => [{ id: "4", pluginId: "github", name: "", label: "pat", status: "connected" }],
  connections: {
    accessToken: async () => {
      const access = accessOf("gh-key", { app: "GitHub" });
      handed.push(access.key);
      return access;
    }
  }
};
const shared = {
  appFor: () => ({ integrations, reach: { userId: 7 } }),
  failed: (error) => ({ error: error.message }),
  statusLine: z.string().optional(),
  personAsked: z.boolean().optional(),
  inTime: (work) => work,
  untrusted: (text) => `<<${text}>>`
};

test("reads: a file's text, a failed run's log, a pull request's changes, guarded as information", async (context) => {
  const calls = fakeGithub(context, {
    "/repos/pat/app/contents/src/main.js?ref=dev": [200, { path: "src/main.js", size: 9, content: Buffer.from("run();").toString("base64"), html_url: "https://github.com/pat/app/blob/dev/src/main.js" }],
    "/actions/runs/77/jobs": [200, { jobs: [{ id: 5, name: "test", conclusion: "failure", steps: [{ name: "npm test", conclusion: "failure" }] }] }],
    "/actions/jobs/5/logs": [200, "1 failing"],
    "/pulls/12/files": [200, [{ filename: "a.js", status: "modified", additions: 2, deletions: 1, patch: "@@ -1 +1 @@" }]]
  });
  const attempted = [];
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted, removed: [] });
  const file = await tools.githubCode.execute({ action: "file", repo: "pat/app", path: "src/main.js", branch: "dev" });
  assert.equal(file.result.text, "<<run();>>");
  const logs = await tools.githubCode.execute({ action: "run_logs", repo: "pat/app", runId: 77 });
  assert.deepEqual(logs.result.jobs, [{ name: "test", result: "failure", failedSteps: ["npm test"] }]);
  assert.equal(logs.result.logOfFailedJob, "<<1 failing>>");
  const diff = await tools.githubPulls.execute({ action: "diff", repo: "pat/app", number: 12 });
  assert.equal(diff.result[0].patch, "<<@@ -1 +1 @@>>");
  assert.deepEqual(attempted, ["github_code", "github_code", "github_pulls"]);
  assert.ok(calls.every((call) => call.url.startsWith("https://api.github.com/")));
  assert.equal((await tools.githubCode.execute({ action: "branches" })).error, "Give the repository as owner/name in repo.");
});

test("changes go through approvals, ask unless the person asked, and say what changed", async (context) => {
  const calls = fakeGithub(context, {
    "GET /repos/pat/app/git/ref/heads/main": [200, { object: { sha: "abc123" } }],
    "GET /repos/pat/app": [200, { default_branch: "main" }],
    "POST /repos/pat/app/git/refs": [201, { ref: "refs/heads/fix" }],
    "PUT /repos/pat/app/pulls/12/merge": [200, { merged: true, message: "Pull Request successfully merged" }]
  });
  const asked = [];
  const tools = buildGithubTools({ ...shared, attempt: async (id, args) => { asked.push([id, args.personAsked]); return { status: "done" }; }, attempted: [], removed: [] });
  await tools.githubChange.execute({ action: "pr_merge", repo: "pat/app", number: 12, personAsked: true });
  assert.equal((await tools.githubChange.execute({ action: "issue_create", repo: "pat/app" })).error, "Give title.");
  assert.deepEqual(asked, [["github_change.pr_merge", true]]);
  assert.equal(GITHUB_ACTIONS["github_change.pr_merge"].reversible({ personAsked: false }), false, "a change the bot thought of asks first");

  // The live copy's changes (a test copy's merge is only logged, D-69, D-87: testCopySends.test.js).
  const context2 = { integrations, reach: { userId: 7 }, env: { APP_ENV: "production" } };
  const branch = await GITHUB_ACTIONS["github_change.branch_create"].run(context2, { repo: "pat/app", name: "fix" });
  assert.equal(branch.body.text, "Made the branch fix in pat/app from main");
  assert.deepEqual(calls.find((call) => call.method === "POST").body, { ref: "refs/heads/fix", sha: "abc123" });
  const merged = await GITHUB_ACTIONS["github_change.pr_merge"].run(context2, { repo: "pat/app", number: 12, method: "squash" });
  assert.equal(merged.body.text, "Merged pull request pat/app#12");
  assert.deepEqual(calls.at(-1).body, { merge_method: "squash" });
});

test("issues: the list asks GitHub for issues only, so pull requests don't take places in it", async (context) => {
  const row = (number, pull) => ({ number, title: `#${number}`, state: "open", user: { login: "pat" }, labels: [{ name: "bug" }], updated_at: "2026-11-01T00:00:00Z", html_url: `https://github.com/pat/app/issues/${number}`, ...(pull ? { pull_request: {} } : {}) });
  const calls = fakeGithub(context, {
    "/search/issues": [200, { total_count: 40, items: Array.from({ length: 30 }, (_, index) => row(index + 1, false)) }],
    "/repos/pat/app/issues": [200, Array.from({ length: 30 }, (_, index) => row(index + 1, index > 0))]
  });
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const listed = await tools.githubIssues.execute({ action: "list", repo: "pat/app", labels: ["bug", "needs info"] });
  assert.equal(listed.result.length, 30);
  assert.deepEqual(listed.result[0], { number: 1, title: "#1", state: "open", author: "pat", labels: ["bug"], updated: "2026-11-01T00:00:00Z", link: "https://github.com/pat/app/issues/1" });
  const asked = new URL(calls.at(-1).url.replaceAll("+", "%20"));
  assert.equal(asked.pathname, "/search/issues");
  assert.equal(asked.searchParams.get("q"), 'repo:pat/app is:issue state:open label:"bug" label:"needs info"');
  assert.equal(asked.searchParams.get("per_page"), "30");
});

// The person's week: GitHub keeps up to 300 events, 100 a page, newest first.
const events = (count, at) => Array.from({ length: count }, () => ({ type: "PushEvent", created_at: at, repo: { name: "pat/app" }, payload: { size: 1, commits: [] } }));
function githubEvents(context, pages) {
  const asked = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const address = new URL(String(url));
    if (address.pathname === "/user") return new Response(JSON.stringify({ login: "pat" }), { status: 200 });
    if (address.pathname === "/search/issues") return new Response(JSON.stringify({ total_count: 0, items: [] }), { status: 200 });
    asked.push(Number(address.searchParams.get("page")));
    return new Response(JSON.stringify(pages[Number(address.searchParams.get("page")) - 1] || []), { status: 200 });
  };
  context.after(() => { globalThis.fetch = original; });
  return asked;
}

test("activity: a busy week reads further pages of events until one is older than the week", async (context) => {
  const asked = githubEvents(context, [events(100, "2026-11-28T00:00:00Z"), [...events(20, "2026-11-27T00:00:00Z"), ...events(80, "2026-11-01T00:00:00Z")], events(100, "2026-10-30T00:00:00Z")]);
  const week = await activity(appKey("gh"), { since: "2026-11-25T00:00:00Z" });
  assert.deepEqual(asked, [1, 2], "stops at the page that reaches past the week");
  assert.equal(week.commits, 120);
  assert.equal(week.incomplete, undefined);
});

test("activity: past GitHub's 300 events it stops and says the week was cut short", async (context) => {
  const asked = githubEvents(context, [events(100, "2026-11-28T00:00:00Z"), events(100, "2026-11-27T00:00:00Z"), events(100, "2026-11-26T00:00:00Z"), events(100, "2026-11-26T00:00:00Z")]);
  const week = await activity(appKey("gh"), { since: "2026-11-25T00:00:00Z" });
  assert.deepEqual(asked, [1, 2, 3]);
  assert.equal(week.commits, 300);
  assert.equal(week.incomplete, "GitHub keeps only a person's latest 300 events, and all of them are in this week: earlier activity in it isn't counted.");
});

test("each GitHub action is its own switch", () => {
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: ["github_change.pr_merge", "github_find.code", "github_find.repos", "github_find.commits", "github_find.users", "github_find.orgs"] });
  assert.equal(tools.githubFind, undefined, "every search action off: no search tool");
  assert.equal(tools.githubChange.inputSchema.shape.action.options.includes("pr_merge"), false);
  assert.equal(tools.githubChange.inputSchema.shape.action.options.length, 17);
  assert.deepEqual(Object.keys(tools), ["githubCode", "githubPulls", "githubIssues", "githubDiscussions", "githubChange"]);
});

// Every GitHub request waits its turn in the account's Request pace (D-96), and GitHub saying no requests are left until
// its window starts again stops the tool at once, saying when.
test("GitHub's requests go through the account's own paced fetch; out of requests, it says when to try again", async (context) => {
  // GitHub's window starts again ten minutes from now, on a clock the test holds still.
  const now = Date.UTC(2026, 10, 30, 12);
  context.mock.timers.enable({ apis: ["Date"], now });
  const reset = now / 1000 + 600;
  const calls = fakeGithub(context, {
    "/repos/pat/app/contents/src/main.js": [200, { path: "src/main.js", size: 6, content: Buffer.from("run();").toString("base64") }],
    "/pulls/12/files": [403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) }]
  });
  const tools = buildGithubTools({ ...shared, failed: (error) => ({ error: error.message, code: error.code }), attempt: async () => ({}), attempted: [], removed: [] });
  handed.length = 0;
  await tools.githubCode.execute({ action: "file", repo: "pat/app", path: "src/main.js" });
  assert.equal(calls.length, 1, "the file is one request");
  assert.equal(handed.reduce((sum, key) => sum + key.sent, 0), calls.length, "every request went through the account's paced fetch");
  const before = calls.length;
  const busy = await tools.githubPulls.execute({ action: "diff", repo: "pat/app", number: 12 });
  assert.equal(busy.code, "integrations_app_busy");
  assert.equal(busy.error, "GitHub is busy: try again in 600 s. Nothing was done.", "until GitHub's window starts again");
  assert.equal(calls.length - before, 1, "reported at once, not tried again");
});
