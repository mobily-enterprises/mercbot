import assert from "node:assert/strict";
import test from "node:test";
import { ConnectedAppError } from "../../packages/bots/src/server/connectedApps.js";
import { call, graphBatch } from "../../packages/bots/src/server/graphApi.js";
import { appKey } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// Microsoft Graph's one way in (graphApi.js, D-31): an address that isn't Graph's never gets the person's key, and each
// refusal Graph gives is said in Mercbot's words.

/** Graph's stand-in: `answer(method, url)` gives [status, body]; every request is kept as "METHOD url". */
function fakeGraph(context, answer) {
  return routeFetch(context, {}, {
    record: ({ method, url }) => `${method} ${url}`,
    otherwise: (_url, { method, url, options }) => answer(method, url, options)
  });
}

test("an address of anywhere but Graph is refused before the person's key is sent with it", async (context) => {
  const calls = fakeGraph(context, () => [200, { value: [] }]);
  const key = appKey("k");
  for (const address of ["https://evil.example/v1.0/me/messages", "https://graph.microsoft.com.evil.example/v1.0/me/messages"]) {
    await assert.rejects(call(key, address), (error) => {
      assert.ok(error instanceof ConnectedAppError, "the bot is told, in words");
      assert.equal(error.message, "That isn't an address Microsoft gave: start again with none.");
      return true;
    });
  }
  assert.deepEqual([calls, key.sent], [[], 0]);
  // A next page Graph gave is Graph's own, and is asked.
  await call(key, "https://graph.microsoft.com/v1.0/me/messages?$skiptoken=p2");
  assert.deepEqual(calls, ["GET https://graph.microsoft.com/v1.0/me/messages?$skiptoken=p2"]);
});

test("a Graph 401 says the connection may need signing in again", async (context) => {
  fakeGraph(context, () => [401, { error: { code: "InvalidAuthenticationToken", message: "Access token has expired." } }]);
  await assert.rejects(call(appKey("k"), "/messages/m1"), {
    message: "Microsoft refused: the connection may need signing in again in Connect accounts."
  });
});

test("a Graph refusal with no words of its own is said plainly, keeping its status", async (context) => {
  fakeGraph(context, () => [409, {}]);
  await assert.rejects(call(appKey("k"), "/messages/m1"), (error) => {
    assert.ok(error instanceof ConnectedAppError);
    assert.deepEqual([error.message, error.status], ["Microsoft refused this without saying why.", 409]);
    return true;
  });
});

test("a Graph refusal with words of its own is said in them, keeping its status", async (context) => {
  fakeGraph(context, () => [400, { error: { code: "ErrorInvalidRecipients", message: "At least one recipient isn't valid." } }]);
  await assert.rejects(call(appKey("k"), "/messages/m1"), (error) => {
    assert.ok(error instanceof ConnectedAppError);
    assert.deepEqual([error.message, error.status], ["At least one recipient isn't valid.", 400]);
    return true;
  });
});

test("a $batch answer that leaves out a part answers that call with a refusal to try again later", async (context) => {
  const calls = fakeGraph(context, () => [200, { responses: [{ id: "0", status: 200, body: { id: "a", subject: "Lunch" } }] }]);
  const answers = await graphBatch(appKey("k"), [
    { method: "GET", url: "/messages/a" },
    { method: "GET", url: "/messages/b" }
  ]);
  assert.deepEqual(calls, ["POST https://graph.microsoft.com/v1.0/$batch"]);
  assert.deepEqual(answers[0], { id: "a", subject: "Lunch" });
  assert.ok(answers[1] instanceof ConnectedAppError);
  assert.equal(answers[1].message, "Microsoft left out part of its answer. Try again in a few minutes.");
  assert.equal(answers.length, 2);
});
