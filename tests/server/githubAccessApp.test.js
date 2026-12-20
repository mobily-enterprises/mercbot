import assert from "node:assert/strict";
import test from "node:test";
import { createGithubAccess } from "../../packages/integrations/src/server/githubAccess.js";
import { createGithubApp } from "../../packages/integrations/src/server/githubApp.js";

// What bots' commands and a bot's card read of the copy's GitHub App (D-128) through a person's GitHub: whether it's set
// up, where a person installs it, and the name its commits show. Nothing is asked of GitHub for any of it.

const APP_ENV = Object.freeze({
  APP_PUBLIC_URL: "https://mercbot.example",
  GITHUB_APP_ID: "1234567",
  GITHUB_APP_SLUG: "my-mercbot",
  GITHUB_APP_PRIVATE_KEY: "kept on the server"
});

/** A person's GitHub on a copy with these settings; any request to GitHub fails the test. */
function githubOf(env) {
  const fetch = async (url) => assert.fail(`nothing is asked of GitHub: ${url}`);
  const app = createGithubApp({ env, fetch });
  return createGithubAccess({ accounts: {}, connections: {}, app, tokens: { seal: async (_accountId, value) => value, open: async (_accountId, value) => value } });
}

test("with its GitHub App, a copy's bots can push, a person installs it at its own page, and its commits show its name", () => {
  const github = githubOf(APP_ENV);
  assert.equal(github.ready(), true);
  assert.equal(github.installUrl(), "https://github.com/apps/my-mercbot/installations/new");
  assert.equal(github.botLogin(), "my-mercbot[bot]");
});

test("without its GitHub App, a copy offers none of it: no install page and no name", () => {
  const github = githubOf({ ...APP_ENV, GITHUB_APP_SLUG: "" });
  assert.equal(github.ready(), false);
  assert.equal(github.installUrl(), "");
  assert.equal(github.botLogin(), "");
});
