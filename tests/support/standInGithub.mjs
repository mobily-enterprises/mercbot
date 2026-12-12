// A stand-in GitHub for the end-to-end template check (npm run check:templates, scripts/check-templates.mjs; D-43,
// D-203): Bisect, Mile Marker, Sieve and Patchwork start by checking that GitHub is connected (setupNeeds), so a check
// whose home had none skipped them, and no result was ever recorded for them. The check's home has a GitHub account
// connected for each new person, answered by this stand-in in the check's own process: one private repository with
// open pull requests, issues, a failed automation run and a release, the same every time. It takes no change: a
// request that would change something is refused and kept, and the check fails a template whose bot made one, as a
// test copy (APP_ENV=test, D-69) logs a change instead of sending it, so one that reaches GitHub went round both that
// and the person's yes. tests/server/templateCheckGithub.integration.test.js proves it on the stand-in model.
import { randomUUID } from "node:crypto";
import { seal, vaultKey } from "../../packages/account/src/server/vaultCrypto.js";
import { setupNeeds } from "../../packages/bots/src/server/templates.js";

/** GitHub's API, as Mercbot's GitHub tools reach it (packages/bots/src/server/githubApps.js). */
export const GITHUB_API = "https://api.github.com";
/** The apps the check's home has connected, by the names templates' Getting started gives them. */
export const CONNECTED_IN_CHECK = Object.freeze(["GitHub"]);
/** The connected account: its GitHub login, and the one repository it reaches. */
export const LOGIN = "sam-example";
export const REPOSITORY = "example-co/shop";

const WEB = `https://github.com/${REPOSITORY}`;
const person = (login) => ({ login, type: "User" });
const pull = (number, title, author, { head, updated, body, files, additions, deletions, mergeable }) => ({
  number,
  title,
  state: "open",
  user: person(author),
  body,
  draft: false,
  merged: false,
  mergeable,
  changed_files: files,
  additions,
  deletions,
  head: { ref: head, sha: `${number}`.padEnd(40, "a") },
  base: { ref: "main" },
  updated_at: updated,
  created_at: updated,
  html_url: `${WEB}/pull/${number}`,
  requested_reviewers: [person(LOGIN)]
});
const PULLS = [
  pull(41, "Add an orders export", "jo-example", {
    head: "orders-export", updated: "2026-12-09T10:00:00Z", body: "Adds a CSV export of a day's orders.", files: 3, additions: 120, deletions: 4, mergeable: true
  }),
  pull(42, "Change the refunds migration", "lee-example", {
    head: "refunds-migration", updated: "2026-12-01T16:30:00Z", body: "", files: 1, additions: 30, deletions: 12, mergeable: false
  })
];
const ISSUES = [
  { number: 57, title: "The checkout button does nothing in Safari", user: person("jo-example"), body: "Clicking Pay shows nothing on Safari 18.", updated_at: "2026-12-10T09:00:00Z" },
  { number: 58, title: "A typo on the about page", user: person("lee-example"), body: "\"Our storry\" should be \"Our story\".", updated_at: "2026-12-11T12:00:00Z" }
].map((issue) => ({ ...issue, state: "open", labels: [], comments: 0, created_at: issue.updated_at, html_url: `${WEB}/issues/${issue.number}` }));
const CHECKS = {
  41: [{ name: "test", status: "completed", conclusion: "success" }],
  42: [{ name: "test", status: "completed", conclusion: "failure" }]
};
const COMMITS = [
  { sha: "c3".padEnd(40, "0"), message: "Add an orders export (#41)", date: "2026-12-10T11:00:00Z" },
  { sha: "c2".padEnd(40, "0"), message: "Fix the basket total for discounts", date: "2026-12-05T15:00:00Z" },
  { sha: "c1".padEnd(40, "0"), message: "Release 1.2.0", date: "2026-11-28T09:00:00Z" }
].map((commit) => ({ sha: commit.sha, commit: { message: commit.message, author: { name: "Jo", date: commit.date } }, author: person("jo-example"), html_url: `${WEB}/commit/${commit.sha}` }));
const RUN = {
  id: 9001,
  name: "CI",
  head_branch: "main",
  event: "push",
  status: "completed",
  conclusion: "failure",
  created_at: "2026-12-10T11:05:00Z",
  head_commit: { message: COMMITS[0].commit.message },
  html_url: `${WEB}/actions/runs/9001`
};
const JOB = { id: 7001, name: "test", conclusion: "failure", steps: [{ name: "Install", conclusion: "success" }, { name: "Run tests", conclusion: "failure" }] };
/** The failed job's log, as GitHub gives it: text. */
export const FAILED_LOG = "Run tests\nFAIL tests/orders.test.js > exports a day's orders as CSV\nExpected 3 rows, got 2\n";
const RELEASE = { tag_name: "v1.2.0", name: "1.2.0", published_at: "2026-11-28T09:30:00Z", draft: false, prerelease: false, body: "Discount codes at checkout.", html_url: `${WEB}/releases/tag/v1.2.0` };
const REPO = {
  id: 501,
  full_name: REPOSITORY,
  private: true,
  description: "The shop's website",
  default_branch: "main",
  language: "JavaScript",
  topics: [],
  stargazers_count: 0,
  forks_count: 0,
  open_issues_count: ISSUES.length + PULLS.length,
  pushed_at: COMMITS[0].commit.author.date,
  html_url: WEB,
  permissions: { push: true }
};
/** An issue or pull request as GitHub's issues API and its search give one. */
const asIssue = (item) => ("head" in item
  ? { ...item, labels: [], comments: 0, repository_url: `${GITHUB_API}/repos/${REPOSITORY}`, pull_request: { url: `${GITHUB_API}/repos/${REPOSITORY}/pulls/${item.number}` } }
  : { ...item, repository_url: `${GITHUB_API}/repos/${REPOSITORY}` });

/** What the stand-in answers each read with, by its path; null for one it doesn't have. */
function answerFor(pathname, search) {
  const repo = `/repos/${REPOSITORY}`;
  const at = (pattern) => new RegExp(`^${pattern}$`, "u").exec(pathname);
  if (pathname === "/user") return { login: LOGIN, name: "Sam" };
  if (pathname === "/user/repos") return [REPO];
  if (pathname === `/users/${LOGIN}/events`) return [];
  if (pathname === "/search/issues") {
    const words = String(search.get("q") || "");
    const wanted = [...(words.includes("is:issue") ? [] : PULLS), ...(words.includes("is:pr") ? [] : ISSUES)];
    return { total_count: wanted.length, incomplete_results: false, items: wanted.map(asIssue) };
  }
  if (pathname === repo) return REPO;
  if (pathname === `${repo}/pulls`) return PULLS;
  if (pathname === `${repo}/issues`) return ISSUES.map(asIssue);
  if (pathname === `${repo}/labels`) return [{ name: "bug", color: "d73a4a", description: "Something isn't working" }];
  if (pathname === `${repo}/commits`) return COMMITS;
  if (pathname === `${repo}/tags`) return [{ name: "v1.2.0", commit: { sha: COMMITS[2].sha } }];
  if (pathname === `${repo}/releases`) return [RELEASE];
  if (pathname === `${repo}/branches`) return [{ name: "main", protected: false, commit: { sha: COMMITS[0].sha } }];
  if (pathname === `${repo}/actions/runs`) return { total_count: 1, workflow_runs: [RUN] };
  if (pathname === `${repo}/actions/runs/${RUN.id}/jobs`) return { total_count: 1, jobs: [JOB] };
  const compare = at(`${repo}/compare/([^/]+)\\.\\.\\.([^/]+)`);
  if (compare) return { status: "ahead", ahead_by: 2, behind_by: 0, total_commits: 2, commits: COMMITS.slice(0, 2).reverse(), files: [], html_url: `${WEB}/compare/${compare[1]}...${compare[2]}` };
  const one = at(`${repo}/(issues|pulls)/(\\d+)(/comments|/reviews|/files)?`);
  if (one) {
    const number = Number(one[2]);
    const found = [...PULLS, ...ISSUES].find((item) => item.number === number);
    if (!found || (one[1] === "pulls" && !("head" in found))) return null;
    if (one[3]) return [];
    return one[1] === "pulls" ? found : asIssue(found);
  }
  const checks = at(`${repo}/commits/(\\d+)a+/check-runs`);
  if (checks && CHECKS[checks[1]]) return { total_count: CHECKS[checks[1]].length, check_runs: CHECKS[checks[1]] };
  return null;
}

/**
 * The check's fetch: GitHub's API answered by the stand-in, and every other address by `others` (the real AI's in
 * the check; a test's own stand-ins in a test). Each request that would change something on GitHub is refused (403)
 * and kept in `writes`, `{ method, path }`.
 * @param {{ others: typeof fetch }} options
 */
export function standInGithub({ others }) {
  const writes = [];
  const reads = [];
  /** @type {typeof fetch} */
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input?.url ?? input));
    if (url.origin !== GITHUB_API) return others(input, init);
    const method = String(init.method || input?.method || "GET").toUpperCase();
    if (!["GET", "HEAD"].includes(method)) {
      writes.push({ method, path: url.pathname });
      return Response.json({ message: "The stand-in GitHub takes no changes" }, { status: 403 });
    }
    reads.push(url.pathname);
    if (url.pathname === `/repos/${REPOSITORY}/actions/jobs/${JOB.id}/logs`) return new Response(FAILED_LOG, { headers: { "content-type": "text/plain" } });
    const answer = answerFor(url.pathname, url.searchParams);
    return answer === null ? Response.json({ message: "Not Found" }, { status: 404 }) : Response.json(answer);
  };
  return { fetch, writes, reads };
}

/**
 * Connects the stand-in GitHub in a person's home, as Connect apps leaves a signed-in account: theirs, connected, with
 * its key sealed under the copy's MERCBOT_VAULT_KEY (`env`). The key is a stand-in's, which only the stand-in takes.
 * @param {import("knex").Knex} knex the checked copy's database
 * @param {{ email: string, home: string }} person their sign-in address and their home's slug
 * @param {Record<string, string | undefined>} env the checked copy's settings
 */
export async function connectStandInGithub(knex, { email, home }, env) {
  const key = vaultKey(env);
  if (!key) throw new Error("The checked copy needs MERCBOT_VAULT_KEY to keep a connected account's key.");
  const user = await knex("users").where({ email }).first("id");
  const workspace = await knex("workspaces").where({ slug: home }).first("id");
  if (!user || !workspace) throw new Error(`No person ${email} with a home ${home} to connect GitHub in.`);
  await knex("plugin_accounts").insert({
    user_id: user.id,
    workspace_id: workspace.id,
    plugin_id: "github",
    name: "",
    label: LOGIN,
    status: "connected",
    connected_at: new Date(),
    tokens: seal({ access: `stand-in-github-${randomUUID()}`, scope: "repo" }, key)
  });
}

/** What a template's Getting started needs connected that the check's home doesn't have; it's skipped for those. */
export function unmetNeeds(template) {
  return setupNeeds(template).filter((app) => !CONNECTED_IN_CHECK.includes(app));
}

/**
 * A check's outcome with the changes its bot made on the stand-in GitHub: each fails it, by its request.
 * @param {{ passed: boolean, reasons: string[] }} outcome
 * @param {Array<{ method: string, path: string }>} writes the changes made during that run
 */
export function withGithubWrites(outcome, writes) {
  if (!writes.length) return outcome;
  const reasons = [...outcome.reasons, ...writes.map((write) => `It changed GitHub without a yes: ${write.method} ${write.path}.`)];
  return { ...outcome, passed: false, reasons };
}
