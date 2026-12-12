import assert from "node:assert/strict";
import test from "node:test";
import { CHANGES, READS } from "../../packages/bots/src/server/githubActions.js";
import { GITHUB_ACTIONS } from "../../packages/bots/src/server/githubTools.js";

// The words a GitHub change says on its card and in a test copy's log (D-42, D-69), and a pull request's changed files
// as the bot reads them, against a key whose fetch stands in for GitHub's API.

const args = (given) => ({ repo: "pat/app", number: 12, ...given });

test("an issue's change says closing, reopening or changing on its card and in a test copy's log", () => {
  const { question } = GITHUB_ACTIONS["github_change.issue_update"];
  const { sends } = CHANGES.github_change.issue_update;
  assert.deepEqual(
    [question(args({ state: "closed" })), question(args({ state: "open" })), question(args({ title: "Fix crash" }))],
    ["Shall I close pat/app#12?", "Shall I reopen pat/app#12?", "Shall I change pat/app#12?"]
  );
  assert.deepEqual(
    [sends(args({ state: "closed" })).summary, sends(args({ state: "open" })).summary, sends(args({ title: "Fix crash" })).summary],
    ["closing pat/app#12", "reopening pat/app#12", "changing pat/app#12"]
  );
});

test("a pull request's change says closing or changing, never reopening, on its card and in a test copy's log", () => {
  const { question } = GITHUB_ACTIONS["github_change.pr_update"];
  const { sends } = CHANGES.github_change.pr_update;
  assert.deepEqual(
    [question(args({ state: "closed" })), question(args({ state: "open" })), question(args({ title: "Fix crash" }))],
    ["Shall I close pull request pat/app#12?", "Shall I change pull request pat/app#12?", "Shall I change pull request pat/app#12?"]
  );
  assert.deepEqual(
    [sends(args({ state: "closed" })).summary, sends(args({ state: "open" })).summary, sends(args({ title: "Fix crash" })).summary],
    ["closing pull request pat/app#12", "changing pull request pat/app#12", "changing pull request pat/app#12"]
  );
});

test("a pull request's diff gives each changed file's name, status, lines added and removed, and its patch", async () => {
  const files = [
    { filename: "a.js", status: "modified", additions: 2, deletions: 1, patch: "@@ -1 +1 @@", sha: "abc", blob_url: "https://github.com/x" },
    { filename: "b.md", status: "added", additions: 4, deletions: 0 }
  ];
  const asked = [];
  const key = {
    token: "gh-key",
    fetch: async (url) => {
      asked.push(String(url));
      return new Response(JSON.stringify(files), { status: 200 });
    }
  };
  assert.deepEqual(await READS.github_pulls.diff(key, { repo: "pat/app", number: 12 }), {
    files: [
      { file: "a.js", status: "modified", added: 2, removed: 1, patch: "@@ -1 +1 @@" },
      { file: "b.md", status: "added", added: 4, removed: 0, patch: "" }
    ],
    page: 1
  });
  assert.deepEqual(asked, ["https://api.github.com/repos/pat/app/pulls/12/files?per_page=50&page=1"]);
});
