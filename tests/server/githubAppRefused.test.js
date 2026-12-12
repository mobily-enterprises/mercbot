import assert from "node:assert/strict";
import test from "node:test";
import { githubAppApi } from "../support/githubAppStandIn.mjs";

// GitHub failing a copy's GitHub App (D-128, githubApp.js) with an error of its own (not a key turned down, not a
// repository it can't see): each request says what GitHub didn't do, its status and GitHub's own words, as a 502, never
// an empty answer. GitHub is a stand-in answering as its API does; no request leaves this process.

const SERVER_ERROR = [500, { message: "Server Error" }];

/** GitHub's API as `routes` answers it, `[status, body]` by "METHOD path"; anything else a 500 with GitHub's words. */
function standInGithub(routes) {
  const github = githubAppApi(routes, { otherwise: SERVER_ERROR, record: ({ method }, url) => `${method} ${url.pathname}` });
  return { ...github, key: { token: "person-key-1", fetch: github.fetch } };
}

/** What a refusal says: its status, code, words and values. */
const refusal = (error) => [error?.statusCode, error?.code, error?.message, error?.params];

test("GitHub failing to list a person's installations says so, with its status and words", async () => {
  const github = standInGithub({});
  const error = await github.app.installations(github.key).then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), [502, "integrations_github_refused", "GitHub didn't list where Mercbot's GitHub App is installed (500: Server Error).", { status: 500 }]);
});

test("GitHub failing to list an installation's repositories says so, never an empty list", async () => {
  const github = standInGithub({});
  const installationsOf = async () => [{ id: "77", account: "pat", accountType: "person", all: false }];
  const error = await github.app.searchRepositories([github.key], { installationsOf }).then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), [502, "integrations_github_refused", "GitHub didn't list the repositories Mercbot's GitHub App reaches (500: Server Error).", { status: 500 }]);
});

test("GitHub failing to find a repository says so, never that there's no such repository", async () => {
  const github = standInGithub({});
  const error = await github.app.repository(github.key, "pat/site").then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), [502, "integrations_github_refused", "GitHub didn't find pat/site (500: Server Error).", { status: 500 }]);
});

test("GitHub failing to find the app's installation for a repository says so, never that it isn't installed", async () => {
  const github = standInGithub({});
  const error = await github.app.repositoryKey({ id: "101", fullName: "pat/site", write: true }).then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), [502, "integrations_github_refused", "GitHub didn't find Mercbot's GitHub App's installation for pat/site (500: Server Error).", { status: 500 }]);
});

test("GitHub failing to make a command's key says so, and nothing more is asked", async () => {
  const github = standInGithub({ "GET /repos/pat/site/installation": [200, { id: 77 }] });
  const error = await github.app.repositoryKey({ id: "101", fullName: "pat/site", write: true }).then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), [502, "integrations_github_refused", "GitHub didn't make a key for pat/site (500: Server Error).", { status: 500 }]);
  assert.deepEqual(github.calls, ["GET /repos/pat/site/installation", "POST /app/installations/77/access_tokens"]);
});

test("GitHub failing to withdraw a command's key says so", async () => {
  const github = standInGithub({});
  const error = await github.app.revoke("command-key-1").then(() => null, (caught) => caught);
  assert.deepEqual(refusal(error), [502, "integrations_github_refused", "GitHub didn't withdraw a command's key (500: Server Error).", { status: 500 }]);
});
