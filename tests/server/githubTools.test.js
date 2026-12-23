import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { ConnectedAppError } from "../../packages/bots/src/server/connectedApps.js";
import { activity, githubText } from "../../packages/bots/src/server/githubApps.js";
import { GITHUB_ACTIONS, buildGithubTools } from "../../packages/bots/src/server/githubTools.js";
import { accessOf, appKey } from "../support/appKey.mjs";
import { routeFetch, routeMatches } from "../support/routeFetch.mjs";

// The rest of the person's GitHub (D-42), against a stand-in for GitHub's API.
// Its routes match the decoded address, and each request is kept with it decoded and its JSON body read.
function fakeGithub(context, routes) {
  return routeFetch(context, routes, {
    match: (pattern, request) => routeMatches(pattern, { ...request, url: decodeURIComponent(request.url) }),
    record: ({ url, method, body }) => ({ url: decodeURIComponent(url), method, body: body ? JSON.parse(body) : null }),
    otherwise: [404, { message: "Not Found" }]
  });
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
  assert.equal(diff.result.files[0].patch, "<<@@ -1 +1 @@>>");
  assert.deepEqual(attempted, ["github_code", "github_code", "github_pulls"]);
  assert.ok(calls.every((call) => call.url.startsWith("https://api.github.com/")));
  assert.equal((await tools.githubCode.execute({ action: "branches" })).error, "Give the repository as owner/name in repo.");
});

// GitHub's jobs of a run, paged as GitHub pages them: 30 a page unless per_page asks (100 at most), with the run's total.
function githubJobs(context, jobs) {
  return routeFetch(context, {
    "/logs": (address) => [200, `log of ${address.pathname.split("/").at(-2)}`],
    "/jobs?": (address) => {
      const size = Math.min(Number(address.searchParams.get("per_page") || 30), 100);
      const page = Number(address.searchParams.get("page") || 1);
      return Response.json({ total_count: jobs.length, jobs: jobs.slice((page - 1) * size, page * size) });
    }
  }, { record: ({ url }) => `${new URL(url).pathname}${new URL(url).search}` });
}
const matrixJobs = (count, failed) => Array.from({ length: count }, (_, index) => ({
  id: index + 1,
  name: `test (${index + 1})`,
  conclusion: index + 1 === failed ? "failure" : "success",
  steps: [{ name: "npm test", conclusion: index + 1 === failed ? "failure" : "success" }]
}));

test("run_logs reads every job of a run of 120 jobs, and the log of a failed one past GitHub's first page", async (context) => {
  const calls = githubJobs(context, matrixJobs(120, 115));
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const logs = await tools.githubCode.execute({ action: "run_logs", repo: "pat/app", runId: 77 });
  assert.equal(logs.result.jobs.length, 120);
  assert.deepEqual(logs.result.jobs[114], { name: "test (115)", result: "failure", failedSteps: ["npm test"] });
  assert.equal(logs.result.logOfFailedJob, "<<log of 115>>");
  assert.equal(logs.result.more, undefined);
  assert.deepEqual(calls, [
    "/repos/pat/app/actions/runs/77/jobs?per_page=100&page=1",
    "/repos/pat/app/actions/runs/77/jobs?per_page=100&page=2",
    "/repos/pat/app/actions/jobs/115/logs"
  ]);
});

test("run_logs reads a run's first 300 jobs at most, and says how many more it has", async (context) => {
  const calls = githubJobs(context, matrixJobs(320, 0));
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const logs = await tools.githubCode.execute({ action: "run_logs", repo: "pat/app", runId: 77 });
  assert.equal(logs.result.jobs.length, 300);
  assert.equal(logs.result.more, "The run has 320 jobs; these are its first 300. A failed job among the other 20 isn't shown: see the run on GitHub.");
  assert.equal(logs.result.logOfFailedJob, undefined);
  assert.equal(calls.length, 3);
});

test("compare says how many of a long range's commits it leaves out, so a release's 30 newest aren't taken for all of them", async (context) => {
  const commits = Array.from({ length: 120 }, (_, index) => ({ sha: `${String(index).padStart(7, "0")}abc`, commit: { message: `change ${index + 1}` } }));
  fakeGithub(context, { "/compare/v1...v2": [200, { status: "ahead", ahead_by: 120, behind_by: 0, total_commits: 120, commits, files: [] }] });
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const found = await tools.githubCode.execute({ action: "compare", repo: "pat/app", base: "v1", head: "v2" });
  assert.equal(found.result.commits.length, 30);
  assert.equal(found.result.commits[0].message, "change 91");
  assert.equal(found.result.more, "The range has 120 commits; these are its newest 30, and the 90 before them aren't listed.");
});

test("compare of a short range lists every commit and says nothing more", async (context) => {
  const commits = Array.from({ length: 4 }, (_, index) => ({ sha: `${index}000000abc`, commit: { message: `change ${index + 1}` } }));
  fakeGithub(context, { "/compare/v1...v2": [200, { status: "ahead", ahead_by: 4, behind_by: 0, total_commits: 4, commits, files: [] }] });
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const found = await tools.githubCode.execute({ action: "compare", repo: "pat/app", base: "v1", head: "v2" });
  assert.equal(found.result.commits.length, 4);
  assert.equal(found.result.more, undefined);
});

// A list GitHub pages (pull requests, a branch's commits): 30 a page unless per_page asks, the page asked for by page.
function githubList(context, rows) {
  return routeFetch(context, {
    "https://api.github.com/repos/": (address) => {
      const size = Math.min(Number(address.searchParams.get("per_page") || 30), 100);
      const page = Number(address.searchParams.get("page") || 1);
      return Response.json(rows.slice((page - 1) * size, page * size));
    }
  }, { record: ({ url }) => `${new URL(url).pathname}${new URL(url).search}` });
}
const pulls = (count) => Array.from({ length: count }, (_, index) => ({
  number: count - index,
  title: `Change ${count - index}`,
  user: { login: "pat" },
  head: { ref: `change-${count - index}` },
  base: { ref: "main" },
  draft: false,
  updated_at: "2026-11-01T00:00:00Z",
  html_url: `https://github.com/pat/app/pull/${count - index}`
}));

test("pull requests: a release's 45 merged ones are read page by page, each full page saying to ask for the next", async (context) => {
  const calls = githubList(context, pulls(45));
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const first = await tools.githubPulls.execute({ action: "list", repo: "pat/app", state: "closed" });
  assert.deepEqual(first.result.pulls.map((pull) => pull.number), Array.from({ length: 20 }, (_, index) => 45 - index));
  assert.deepEqual(first.result.pulls[0], { number: 45, title: "Change 45", author: "pat", branch: "change-45 → main", draft: false, updated: "2026-11-01T00:00:00Z", link: "https://github.com/pat/app/pull/45" });
  assert.equal(first.result.page, 1);
  assert.equal(first.result.more, "This is page 1, a full page of 20: there may be more on page 2.");
  const second = await tools.githubPulls.execute({ action: "list", repo: "pat/app", state: "closed", page: 2 });
  assert.deepEqual(second.result.pulls.map((pull) => pull.number), Array.from({ length: 20 }, (_, index) => 25 - index));
  assert.equal(second.result.more, "This is page 2, a full page of 20: there may be more on page 3.");
  const last = await tools.githubPulls.execute({ action: "list", repo: "pat/app", state: "closed", page: 3 });
  assert.deepEqual(last.result.pulls.map((pull) => pull.number), [5, 4, 3, 2, 1]);
  assert.equal(last.result.page, 3);
  assert.equal(last.result.more, undefined);
  assert.deepEqual(calls, [
    "/repos/pat/app/pulls?state=closed&per_page=20&page=1",
    "/repos/pat/app/pulls?state=closed&per_page=20&page=2",
    "/repos/pat/app/pulls?state=closed&per_page=20&page=3"
  ]);
});

test("commits: a long branch's commits are read page by page, each full page saying to ask for the next", async (context) => {
  const commits = Array.from({ length: 30 }, (_, index) => ({
    sha: `${String(30 - index).padStart(7, "0")}abc`,
    commit: { message: `change ${30 - index}\n\ndetail`, author: { name: "Pat", date: "2026-11-01T00:00:00Z" } },
    author: { login: "pat" },
    html_url: `https://github.com/pat/app/commit/${30 - index}`
  }));
  const calls = githubList(context, commits);
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const first = await tools.githubCode.execute({ action: "commits", repo: "pat/app", branch: "main" });
  assert.equal(first.result.commits.length, 20);
  assert.deepEqual(first.result.commits[0], { sha: "0000030", message: "change 30", author: "pat", date: "2026-11-01T00:00:00Z", link: "https://github.com/pat/app/commit/30" });
  assert.equal(first.result.more, "This is page 1, a full page of 20: there may be more on page 2.");
  const last = await tools.githubCode.execute({ action: "commits", repo: "pat/app", branch: "main", page: 2 });
  assert.deepEqual(last.result.commits.map((commit) => commit.message), Array.from({ length: 10 }, (_, index) => `change ${10 - index}`));
  assert.equal(last.result.page, 2);
  assert.equal(last.result.more, undefined);
  assert.deepEqual(calls, ["/repos/pat/app/commits?sha=main&per_page=20&page=1", "/repos/pat/app/commits?sha=main&per_page=20&page=2"]);
});

test("the pull request and commit lists take the page to read, which their tools say", () => {
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  assert.equal(tools.githubPulls.inputSchema.safeParse({ action: "list", repo: "pat/app", page: 3 }).success, true);
  assert.equal(tools.githubPulls.inputSchema.safeParse({ action: "list", repo: "pat/app", page: 0 }).success, false);
  assert.match(tools.githubPulls.description, /list them in a repository \(state open, closed or all; 20 a page, page for the next\)/u);
  assert.match(tools.githubCode.description, /commits \(of a branch, a path, since a date; 20 a page, page for the next\)/u);
});

/** The change tool, its every call routed to approvals as `asked` keeps them: [the action, whether the person asked]. */
function changeTool() {
  const asked = [];
  const tools = buildGithubTools({ ...shared, attempt: async (id, args) => { asked.push([id, args.personAsked]); return { status: "done" }; }, attempted: [], removed: [] });
  return { asked, change: tools.githubChange };
}

test("a change the person asked for goes through approvals as theirs", async () => {
  const { asked, change } = changeTool();
  await change.execute({ action: "pr_merge", repo: "pat/app", number: 12, personAsked: true });
  assert.deepEqual(asked, [["github_change.pr_merge", true]]);
});

test("a change missing what it needs is refused in words before approvals", async () => {
  const { asked, change } = changeTool();
  assert.equal((await change.execute({ action: "issue_create", repo: "pat/app" })).error, "Give title.");
  assert.deepEqual(asked, [], "nothing went to approvals");
});

test("a change the bot thought of isn't reversible, so it asks first", () => {
  assert.equal(GITHUB_ACTIONS["github_change.pr_merge"].reversible({ personAsked: false }), false);
});

test("a release's question says it publishes the release", () => {
  assert.equal(GITHUB_ACTIONS["github_change.release_create"].question({ repo: "pat/app", tag: "v1.2" }), "Shall I publish the release v1.2 of pat/app?");
});

test("a draft release's question says it drafts the release, not publishes it", () => {
  assert.equal(GITHUB_ACTIONS["github_change.release_create"].question({ repo: "pat/app", tag: "v1.2", draft: true }), "Shall I draft the release v1.2 of pat/app?");
});

// The live copy's changes (a test copy's merge is only logged, D-69, D-87: testCopySends.test.js).
const LIVE = { integrations, reach: { userId: 7 }, env: { APP_ENV: "production" } };

test("a branch is made from the head of the repository's default branch, and says so", async (context) => {
  const calls = fakeGithub(context, {
    "GET /repos/pat/app/git/ref/heads/main": [200, { object: { sha: "abc123" } }],
    "GET /repos/pat/app": [200, { default_branch: "main" }],
    "POST /repos/pat/app/git/refs": [201, { ref: "refs/heads/fix" }]
  });
  const branch = await GITHUB_ACTIONS["github_change.branch_create"].run(LIVE, { repo: "pat/app", name: "fix" });
  assert.equal(branch.body.text, "Made the branch fix in pat/app from main");
  assert.deepEqual(calls.find((call) => call.method === "POST").body, { ref: "refs/heads/fix", sha: "abc123" });
});

test("a pull request is merged the way asked, and says so", async (context) => {
  const calls = fakeGithub(context, { "PUT /repos/pat/app/pulls/12/merge": [200, { merged: true, message: "Pull Request successfully merged" }] });
  const merged = await GITHUB_ACTIONS["github_change.pr_merge"].run(LIVE, { repo: "pat/app", number: 12, method: "squash" });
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
  assert.equal(listed.result.issues.length, 30);
  assert.deepEqual(listed.result.issues[0], { number: 1, title: "#1", state: "open", author: "pat", labels: ["bug"], updated: "2026-11-01T00:00:00Z", link: "https://github.com/pat/app/issues/1" });
  const asked = new URL(calls.at(-1).url.replaceAll("+", "%20"));
  assert.equal(asked.pathname, "/search/issues");
  assert.equal(asked.searchParams.get("q"), 'repo:pat/app is:issue state:open label:"bug" label:"needs info"');
  assert.equal(asked.searchParams.get("per_page"), "30");
  assert.equal(asked.searchParams.get("page"), "1");
});

test("issues: a list of more issues than a page says how many and that the next page has more; the last page says none", async (context) => {
  const row = (number) => ({ number, title: `#${number}`, state: "open", user: { login: "pat" }, labels: [], updated_at: "2026-11-01T00:00:00Z", html_url: `https://github.com/pat/app/issues/${number}` });
  const calls = fakeGithub(context, { "/search/issues": [200, { total_count: 40, items: Array.from({ length: 30 }, (_, index) => row(index + 1)) }] });
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const first = await tools.githubIssues.execute({ action: "list", repo: "pat/app" });
  assert.deepEqual([first.result.page, first.result.total, first.result.more], [1, 40, "This is page 1 of 40 issues, newest first: page 2 has more."]);
  const second = await tools.githubIssues.execute({ action: "list", repo: "pat/app", page: 2 });
  assert.equal(new URL(calls.at(-1).url).searchParams.get("page"), "2");
  assert.deepEqual([second.result.page, second.result.total, second.result.more], [2, 40, undefined]);
});

// The person's week: GitHub keeps up to 300 events, 100 a page, newest first.
const events = (count, at) => Array.from({ length: count }, () => ({ type: "PushEvent", created_at: at, repo: { name: "pat/app" }, payload: { size: 1, commits: [] } }));
function githubEvents(context, pages) {
  // The pages of events asked for, by number.
  const asked = [];
  routeFetch(context, { "/user": [200, { login: "pat" }], "/search/issues": [200, { total_count: 0, items: [] }] }, {
    match: (path, { url }) => new URL(url).pathname === path,
    otherwise: (address) => {
      asked.push(Number(address.searchParams.get("page")));
      return [200, pages[Number(address.searchParams.get("page")) - 1] || []];
    }
  });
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

test("activity: a since that isn't a date is refused saying how to give one, before GitHub is asked", async (context) => {
  const asked = githubEvents(context, []);
  await assert.rejects(activity(appKey("gh"), { since: "last monday!" }), (error) => error instanceof ConnectedAppError && error.message === "Give since as a date, e.g. 2026-10-20.");
  assert.deepEqual(asked, []);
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
  assert.equal(busy.error, "GitHub is busy: try again in 10 minutes. Nothing was done.", "until GitHub's window starts again");
  assert.equal(calls.length - before, 1, "reported at once, not tried again");
});

test("a run's log past 50 MB is read no further, and its answer says it stopped there", async () => {
  const read = { chunks: 0 };
  const chunk = new Uint8Array(1024 * 1024).fill(97);
  const key = {
    token: "t",
    fetch: async () => new Response(new ReadableStream({
      pull(controller) {
        if (read.chunks >= 80) return controller.close();
        read.chunks += 1;
        controller.enqueue(chunk);
      }
    }), { status: 200 })
  };
  const log = await githubText(key, "/repos/pat/app/actions/jobs/9/logs");
  assert.equal(read.chunks, 52, "it stops at the first MiB past 50");
  assert.equal(log, `[This log is over 50 MB, so only its first 50 MB were read; what follows is the end of those.]\n${"a".repeat(20000)}`);
});

/**
 * GitHub's lists as a stand-in: each answers as many rows as `per_page` asks (`held.full`) or fewer, a run list with its
 * total, and discussions through GraphQL; every address asked is kept.
 */
function githubLists(context, held) {
  const row = (n) => ({ id: n, number: n, name: `n${n}`, filename: `f${n}.js`, tag_name: `v${n}`, login: `u${n}`, title: `t${n}`, body: "", state: "open",
    patch: "", labels: [], user: { login: "pat" }, commit: { sha: "abcdef123" }, html_url: `https://github.com/pat/app/${n}` });
  const answer = (address) => {
    if (address.pathname === "/graphql") {
      const count = held.full ? 20 : 3;
      return Response.json({ data: { repository: { discussions: { totalCount: held.full ? 45 : 3, pageInfo: { hasNextPage: held.full, endCursor: "c20" },
        nodes: Array.from({ length: count }, (_, n) => ({ number: n, title: `d${n}`, url: "u" })) } } } });
    }
    const size = Number(address.searchParams.get("per_page"));
    const rows = Array.from({ length: held.full ? size : 2 }, (_, n) => row(n + 1));
    if (address.pathname.endsWith("/actions/runs")) return Response.json({ total_count: held.full ? 25 : 2, workflow_runs: rows });
    return Response.json(rows);
  };
  return routeFetch(context, { "https://api.github.com/": answer }, {
    record: ({ url, body }) => {
      const address = new URL(url);
      return { path: address.pathname, page: address.searchParams.get("page"), perPage: address.searchParams.get("per_page"), body: body ? JSON.parse(body) : null };
    }
  });
}

// Each list GitHub pages by number: [tool, action, what the answer holds, page size, extra input].
const PAGED = [
  ["githubCode", "repos", "repos", 30, {}],
  ["githubCode", "branches", "branches", 50, {}],
  ["githubCode", "tags", "tags", 30, {}],
  ["githubCode", "releases", "releases", 10, {}],
  ["githubCode", "collaborators", "collaborators", 50, {}],
  ["githubIssues", "labels", "labels", 100, {}],
  ["githubIssues", "sub_issues", "issues", 50, { number: 4 }],
  ["githubPulls", "diff", "files", 50, { number: 12 }]
];

test("GitHub's lists say a full page may have more and read the page asked for; a short page says nothing more", async (context) => {
  const held = { full: true };
  const asked = githubLists(context, held);
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  for (const [tool, action, name, size, extra] of PAGED) {
    const full = await tools[tool].execute({ action, repo: "pat/app", ...extra });
    assert.deepEqual([full.result[name].length, full.result.page, full.result.more],
      [size, 1, `This is page 1, a full page of ${size}: there may be more on page 2.`], action);
    await tools[tool].execute({ action, repo: "pat/app", page: 3, ...extra });
    assert.deepEqual([asked.at(-1).page, asked.at(-1).perPage], ["3", String(size)], action);
  }
  held.full = false;
  for (const [tool, action, name, , extra] of PAGED) {
    const short = await tools[tool].execute({ action, repo: "pat/app", ...extra });
    assert.deepEqual([short.result[name].length, short.result.more], [2, undefined], action);
  }
});

test("GitHub's runs say how many there are and that the next page has more; a pull request's reviews page as its lists do", async (context) => {
  const held = { full: true };
  const asked = githubLists(context, held);
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const runs = await tools.githubCode.execute({ action: "runs", repo: "pat/app" });
  assert.deepEqual([runs.result.runs.length, runs.result.total, runs.result.more], [10, 25, "This is page 1 of 25 runs, newest first: page 2 has more."]);
  const last = await tools.githubCode.execute({ action: "runs", repo: "pat/app", page: 3 });
  assert.deepEqual([asked.at(-1).page, last.result.more], ["3", undefined]);
  const reviews = await tools.githubPulls.execute({ action: "reviews", repo: "pat/app", number: 12, page: 2 });
  assert.deepEqual([reviews.result.reviews.length, reviews.result.lineComments.length, reviews.result.page, reviews.result.more],
    [50, 50, 2, "This is page 2, a full page of 50: there may be more on page 3."]);
  assert.deepEqual(asked.slice(-2).map((call) => call.page), ["2", "2"]);
  held.full = false;
  assert.equal((await tools.githubPulls.execute({ action: "reviews", repo: "pat/app", number: 12 })).result.more, undefined);
});

test("a repository's discussions say how many there are and give the cursor for the next 20, which reads them", async (context) => {
  const held = { full: true };
  const asked = githubLists(context, held);
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const first = await tools.githubDiscussions.execute({ action: "list", repo: "pat/app" });
  assert.deepEqual([first.result.discussions.length, first.result.total, first.result.more],
    [20, 45, "These are 20 of 45 discussions, the most recently updated first: ask again with after \"c20\" for the next ones."]);
  await tools.githubDiscussions.execute({ action: "list", repo: "pat/app", after: "c20" });
  assert.equal(asked.at(-1).body.variables.after, "c20");
  held.full = false;
  assert.equal((await tools.githubDiscussions.execute({ action: "list", repo: "pat/app" })).result.more, undefined);
});


test("a run's log GitHub first refuses is never read as the log, even when asking again is answered", async () => {
  const answers = [() => new Response("conflict", { status: 409 }), () => Response.json({})];
  const key = { token: "t", fetch: async () => answers.shift()() };
  await assert.rejects(githubText(key, "/repos/pat/app/actions/jobs/9/logs"), (error) => {
    assert.ok(error instanceof ConnectedAppError, "the bot is told, in words");
    assert.equal(error.message, "GitHub answered 409.");
    return true;
  });
  assert.equal(answers.length, 0);
});

/** `count` changed files of a commit or a range, as GitHub answers them. */
const changedFiles = (count) => Array.from({ length: count }, (_, index) => ({ filename: `f${index + 1}.js`, status: "modified", additions: 1, deletions: 0 }));

test("a commit with more than 50 changed files lists its first 50 and says how many it changed; a small one says nothing more", async (context) => {
  fakeGithub(context, {
    "/commits/big": [200, { sha: "abc1234def", commit: { message: "Big" }, files: changedFiles(60), html_url: "u" }],
    "/commits/small": [200, { sha: "abc1234def", commit: { message: "Small" }, files: changedFiles(3), html_url: "u" }]
  });
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const big = await tools.githubCode.execute({ action: "commit", repo: "pat/app", ref: "big" });
  assert.deepEqual([big.result.files.length, big.result.filesMore], [50, "The commit changed 60 files; these are its first 50."]);
  const small = await tools.githubCode.execute({ action: "commit", repo: "pat/app", ref: "small" });
  assert.deepEqual([small.result.files.length, small.result.filesMore], [3, undefined]);
});

test("compare of a range with more than 50 changed files lists its first 50 and says how many it changed", async (context) => {
  fakeGithub(context, { "/compare/v1...v2": [200, { status: "ahead", ahead_by: 1, behind_by: 0, total_commits: 1, commits: [], files: changedFiles(60) }] });
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const found = await tools.githubCode.execute({ action: "compare", repo: "pat/app", base: "v1", head: "v2" });
  assert.deepEqual([found.result.files.length, found.result.filesMore], [50, "The range changed 60 files; these are its first 50."]);
});

test("a discussion with more comments than it reads says how many it has; one with a few says nothing more", async (context) => {
  const held = { total: 45 };
  const calls = routeFetch(context, {
    "https://api.github.com/graphql": () => {
      const count = Math.min(held.total, 30);
      const nodes = Array.from({ length: count }, (_, n) => ({ id: `c${n}`, body: `comment ${n}`, author: { login: "kim" }, createdAt: "2026-12-01T09:00:00Z" }));
      return Response.json({ data: { repository: { discussion: { title: "Ideas", body: "", url: "u", comments: { totalCount: held.total, nodes } } } } });
    }
  }, { record: ({ body }) => JSON.parse(body).query });
  const tools = buildGithubTools({ ...shared, attempt: async () => ({}), attempted: [], removed: [] });
  const long = await tools.githubDiscussions.execute({ action: "read", repo: "pat/app", number: 4 });
  assert.deepEqual([long.result.comments.length, long.result.more], [30, "The discussion has 45 comments; these are its newest 30."]);
  held.total = 2;
  const short = await tools.githubDiscussions.execute({ action: "read", repo: "pat/app", number: 4 });
  assert.deepEqual([short.result.comments.length, short.result.more], [2, undefined]);
  assert.match(calls[0], /comments\(last:30\)\{totalCount nodes/u);
});
