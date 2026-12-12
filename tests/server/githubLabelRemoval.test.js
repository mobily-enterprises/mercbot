import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { CHANGES } from "../../packages/bots/src/server/githubActions.js";
import { buildGithubTools } from "../../packages/bots/src/server/githubTools.js";
import { accessOf, appKey } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// github_change's issue_labels taking labels off an issue (githubActions.js): each label named is deleted by its own
// name, as GitHub's API takes them off, so a label someone put on the issue meanwhile stays, and the requests are the
// labels named in one change, which the tool's input holds to 20 (githubTools.js), never the issue's or the
// repository's labels.

const LABELS = Array.from({ length: 21 }, (_, index) => `area ${index + 1}`);

/** GitHub's stand-in for issue 12 of pat/app: each label deleted answers the labels left; keeps "METHOD path" asked. */
function fakeGithub(context) {
  return routeFetch(context, { "DELETE https://api.github.com/repos/pat/app/issues/12/labels/": [200, []] }, {
    record: ({ method, url }) => `${method} ${new URL(url).pathname}`,
    otherwise: [404, { message: "Not Found" }],
    headers: { "content-type": "application/json" }
  });
}

const takeOff = (labels) => CHANGES.github_change.issue_labels.run(appKey("k"), { repo: "pat/app", number: 12, labels, remove: true });

test("taking labels off an issue deletes each by its own name, and asks nothing else", async (context) => {
  const calls = fakeGithub(context);
  const done = await takeOff(["area 1", "good first issue"]);
  assert.deepEqual(calls, ["DELETE /repos/pat/app/issues/12/labels/area%201", "DELETE /repos/pat/app/issues/12/labels/good%20first%20issue"]);
  assert.deepEqual(done, { text: "Took off the labels area 1, good first issue on pat/app#12" });
});

test("taking 20 labels off an issue sends one request a label, 20 at most", async (context) => {
  const calls = fakeGithub(context);
  await takeOff(LABELS.slice(0, 20));
  assert.deepEqual(calls, LABELS.slice(0, 20).map((label) => `DELETE /repos/pat/app/issues/12/labels/${encodeURIComponent(label)}`));
});

test("a change naming more than 20 labels isn't taken by github_change", () => {
  const { githubChange } = buildGithubTools({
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
  const change = (labels) => githubChange.inputSchema.safeParse({ action: "issue_labels", repo: "pat/app", number: 12, labels, remove: true }).success;
  assert.deepEqual([change(LABELS.slice(0, 20)), change(LABELS)], [true, false]);
});
