import assert from "node:assert/strict";
import test from "node:test";
import { batchCalls, batchGet, call } from "../../packages/bots/src/server/googleApi.js";
import { paceOf, spacing } from "../../packages/integrations/src/server/appRequests.js";
import { appKey } from "../support/appKey.mjs";
import { GMAIL_BATCH, batchParts, gmailBatch } from "../support/gmailBatch.mjs";
import { installFetch } from "../support/routeFetch.mjs";

// Gmail's batch requests (googleApi.js `batchCalls`): at most 50 calls a request, the answers handed back in the order
// asked; a part Gmail left out of its answer, a part whose answer can't be read, or a batch it refused whole, said in
// words; and each call a request carries counted against the account's Request pace (D-96). And a 403 Google gives no
// words for, said plainly.

const paths = (count) => Array.from({ length: count }, (_, index) => `/gmail/v1/users/me/messages/m${index}?format=metadata`);

/** A key whose fetch answers Gmail's batches as `answer` does, keeping each batch's parts. */
function batchKey(answer = (path) => [200, { path }]) {
  const batches = [];
  return {
    batches,
    key: {
      token: "t",
      fetch: async (url, options) => {
        assert.equal(String(url), GMAIL_BATCH);
        batches.push(batchParts(options.body));
        return gmailBatch(options, answer);
      }
    }
  };
}

test("more than 50 of Gmail's calls go in batches of 50 at most, answered in the order asked", async () => {
  const { key, batches } = batchKey();
  const asked = paths(120);
  const answers = await batchGet(key, asked);
  assert.deepEqual(batches.map((parts) => parts.length), [50, 50, 20]);
  assert.deepEqual(batches.flat().map((part) => part.path), asked);
  assert.deepEqual(answers, asked.map((path) => ({ path })));
});

test("a call Gmail left out of a batch's answer is said in words, the others answered", async () => {
  const key = {
    token: "t",
    fetch: async () => new Response(
      "--b\r\nContent-Type: application/http\r\nContent-ID: <response-item-0>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"id\":\"m0\"}\r\n--b--\r\n",
      { status: 200, headers: { "content-type": "multipart/mixed; boundary=b" } }
    )
  };
  const [first, second] = await batchGet(key, paths(2));
  assert.deepEqual([first, second.constructor.name, second.message], [{ id: "m0" }, "ConnectedAppError", "Google left out part of its answer. Try again in a few minutes."]);
});

/** A key whose batch answer holds one part per path, the first with `text` as its body, the rest a 200 with their id. */
const garbledKey = (text) => ({
  token: "t",
  fetch: async (_url, options) => new Response(
    batchParts(options.body).map((_, index) =>
      `--b\r\nContent-Type: application/http\r\nContent-ID: <response-item-${index}>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${index ? `{"id":"m${index}"}` : text}\r\n`).join("") + "--b--\r\n",
    { status: 200, headers: { "content-type": "multipart/mixed; boundary=b" } }
  )
});

test("a read in a batch whose answer can't be read is Google's trouble, said in Mercbot's words, never an empty answer", async () => {
  const [first, second] = await batchGet(garbledKey("Backend Error"), paths(2));
  assert.deepEqual([first.constructor.name, first.message, first.status, second], ["ConnectedAppError", "Google had a problem just now. Try again in a few minutes.", 200, { id: "m1" }]);
});

test("a change in a batch whose answer can't be read may have been made: the person looks before it's tried again", async () => {
  const [first] = await batchCalls(garbledKey("<html>Backend Error</html>"), [{ method: "POST", path: "/gmail/v1/users/me/messages/m0/trash" }, { method: "POST", path: "/gmail/v1/users/me/messages/m1/trash" }]);
  assert.deepEqual([first.constructor.name, first.message, first.person, first.unsure], [
    "ConnectedAppError",
    "Google had a problem just now, so it isn't known whether this was done. Say so plainly, and look at it in Google (read it again) before trying it again: trying again could do it twice.",
    "Google had a problem just now, so it isn't known whether this was done. Look in Google before trying again.",
    true
  ]);
});

test("a call in a batch answered with nothing is an empty answer, as Gmail's 204s are", async () => {
  const [first] = await batchGet(garbledKey(""), paths(2));
  assert.deepEqual(first, {});
});

test("a batch Google refuses whole throws as one call would", async () => {
  const refusing = (status, body) => ({ token: "t", fetch: async () => new Response(JSON.stringify(body), { status }) });
  await assert.rejects(batchGet(refusing(401, {}), paths(2)), { message: "Google refused: the connection may need signing in again in Connect accounts." });
  await assert.rejects(batchGet(refusing(503, {}), paths(2)), { message: "Google had a problem just now. Try again in a few minutes.", status: 503 });
});

test("a batch takes a turn of the account's Request pace for each call it carries (D-96)", async (context) => {
  const NOW = Date.parse("2026-12-06T09:00:00Z");
  installFetch(context, async (_url, options) => gmailBatch(options, (path) => [200, { path }]));
  const limits = { requests: 6000, seconds: 60 };
  const key = appKey("k", { limits, now: () => NOW });
  await batchGet(key, paths(3));
  const { everyMs } = spacing(limits, paceOf({ pace: null }));
  assert.equal(key.turns.rows.get("k").nextAt, new Date(NOW + 3 * everyMs).toISOString());
});

test("a 403 Google gives no words for says it isn't allowed for this account", async () => {
  const key = { token: "t", fetch: async () => new Response("{}", { status: 403 }) };
  await assert.rejects(call(key, "https://gmail.googleapis.com/gmail/v1/users/me/profile"), { message: "Google refused: this isn't allowed for this account." });
});
