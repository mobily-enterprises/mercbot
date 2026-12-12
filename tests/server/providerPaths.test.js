import assert from "node:assert/strict";
import test from "node:test";
import { ConnectedAppError } from "../../packages/bots/src/server/connectedApps.js";
import { githubCall, readIssue } from "../../packages/bots/src/server/githubApps.js";
import { call as googleCall } from "../../packages/bots/src/server/googleApi.js";
import * as google from "../../packages/bots/src/server/googleDrive.js";
import * as microsoft from "../../packages/bots/src/server/microsoftApps.js";

// A bot's tools put ids, names and folders a model chose (and an email it read can steer) into the paths of the person's
// own GitHub and Microsoft Graph. A "." or ".." among them would be resolved away by the address, reaching another of
// the account's endpoints with its key, so it's refused before anything is sent.

// The refusals, in the words the bot reads: each names what can't be "." or "..".
const refusal = (words) => (error) => error instanceof ConnectedAppError && error.message === words;
const GITHUB_DOTS = refusal("A repository, path or id can't be \".\" or \"..\".");
const DOTS = refusal("An id, name or folder can't be \".\" or \"..\".");

/** A key whose fetch records each address and answers `{}`. */
function recordingKey() {
  const sent = [];
  const fetch = async (url) => {
    sent.push(String(url));
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  return { key: { token: "t", fetch }, sent };
}

test("a GitHub repository named . or .. is refused before anything is sent", async () => {
  const { key, sent } = recordingKey();
  await assert.rejects(readIssue(key, "../..", 1), GITHUB_DOTS);
  await assert.rejects(readIssue(key, "octocat/..", 1), GITHUB_DOTS);
  assert.deepEqual(sent, []);
});

test("a GitHub path with a . or .. segment is refused before anything is sent", async () => {
  const { key, sent } = recordingKey();
  await assert.rejects(githubCall(key, "/repos/octocat/hello/contents/../../../user/emails"), GITHUB_DOTS);
  await assert.rejects(githubCall(key, "/repos/octocat/hello/contents/%2E%2E/%2e%2e/x"), GITHUB_DOTS);
  await githubCall(key, "/repos/octocat/hello/contents/.github/workflows/ci.yml");
  assert.deepEqual(sent, ["https://api.github.com/repos/octocat/hello/contents/.github/workflows/ci.yml"]);
});

test("a OneDrive folder, item or mail id of . or .. is refused before anything is sent", async () => {
  const { key, sent } = recordingKey();
  await assert.rejects(microsoft.listFolder(key, "../../../users"), DOTS);
  await assert.rejects(microsoft.binFile(key, ".."), DOTS);
  await assert.rejects(microsoft.readEmail(key, ".."), DOTS);
  await assert.rejects(microsoft.downloadFile(key, "."), DOTS);
  await microsoft.listFolder(key, "Projects/..notes");
  assert.deepEqual(sent, ["https://graph.microsoft.com/v1.0/me/drive/root:/Projects/..notes:/children?$top=50"]);
});

test("a Google address with a . or .. segment is refused before anything is sent", async () => {
  const { key, sent } = recordingKey();
  await assert.rejects(googleCall(key, "https://www.googleapis.com/drive/v3/files/../../oauth2/v2/userinfo"), DOTS);
  await assert.rejects(googleCall(key, "https://www.googleapis.com/drive/v3/files/%2E%2E/about"), DOTS);
  await assert.rejects(google.fileDetails(key, ".."), DOTS);
  await googleCall(key, "https://www.googleapis.com/drive/v3/files?q=name%20%3D%20'..'");
  assert.deepEqual(sent, ["https://www.googleapis.com/drive/v3/files?q=name%20%3D%20'..'"]);
});
