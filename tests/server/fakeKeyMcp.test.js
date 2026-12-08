import assert from "node:assert/strict";
import test from "node:test";
import { startFakeKeyMcp } from "../support/fakeKeyMcp.mjs";

// The stand-in for an app whose MCP endpoint signs in with a key (tests/support/fakeKeyMcp.mjs) answers as
// docs/mcp-keys.md says such an app must: a user key acts only as the person who made it and names nobody, a super key
// names the person it acts as in Act-As-User, and every answer says who it acted as (Acting-As-User). Mercbot's tests of
// both kinds of key run against it, so these hold it to the contract.

/** One initialize request, with `key` and, when given, `actAs`: its status, Acting-As-User and body. */
async function initialize(fake, key, actAs = "") {
  const response = await fetch(fake.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(actAs ? { "act-as-user": actAs } : {})
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
  });
  return { status: response.status, actingAs: response.headers.get("acting-as-user"), body: await response.json() };
}

test("a user key that names nobody acts as the person who made it", async (context) => {
  const fake = await startFakeKeyMcp(context);
  const answer = await initialize(fake, "key-pat");
  assert.deepEqual([answer.status, answer.actingAs], [200, "17"]);
});

test("a user key may name the person who made it, by their address or id", async (context) => {
  const fake = await startFakeKeyMcp(context);
  assert.deepEqual([(await initialize(fake, "key-pat", "pat@example.com")).actingAs, (await initialize(fake, "key-pat", "17")).actingAs], ["17", "17"]);
});

test("a user key naming anyone else is refused with 403", async (context) => {
  const fake = await startFakeKeyMcp(context);
  const answer = await initialize(fake, "key-pat", "sam@example.com");
  assert.deepEqual([answer.status, answer.actingAs, answer.body], [403, null, { error: "This key acts only as the person who made it." }]);
});

test("a super key acts as the user it names, by address or id", async (context) => {
  const fake = await startFakeKeyMcp(context);
  assert.deepEqual([(await initialize(fake, "key-super", "sam@example.com")).actingAs, (await initialize(fake, "key-super", "17")).actingAs], ["23", "17"]);
});

test("a super key naming nobody is refused with 400", async (context) => {
  const fake = await startFakeKeyMcp(context);
  const answer = await initialize(fake, "key-super");
  assert.deepEqual([answer.status, answer.body], [400, { error: "Name the user to act as in Act-As-User." }]);
});

test("a super key naming a user the app doesn't have is refused with 403", async (context) => {
  const fake = await startFakeKeyMcp(context);
  const answer = await initialize(fake, "key-super", "lee@example.com");
  assert.deepEqual([answer.status, answer.body], [403, { error: "No such user." }]);
});

test("an unknown or revoked key is refused with 401, naming the bearer error", async (context) => {
  const fake = await startFakeKeyMcp(context);
  fake.revoke("key-sam");
  for (const key of ["key-wrong", "key-sam", ""]) {
    const response = await fetch(fake.url, { method: "POST", headers: key ? { authorization: `Bearer ${key}` } : {}, body: "{}" });
    assert.deepEqual([response.status, response.headers.get("www-authenticate")], [401, 'Bearer error="invalid_token"'], key || "no key");
  }
});

test("every request is kept with its key, the user it named and its method", async (context) => {
  const fake = await startFakeKeyMcp(context);
  await initialize(fake, "key-super", "sam@example.com");
  await initialize(fake, "key-pat");
  assert.deepEqual(fake.state.requests, [
    { key: "key-super", actAs: "sam@example.com", method: "initialize", tool: null },
    { key: "key-pat", actAs: "", method: "initialize", tool: null }
  ]);
});
