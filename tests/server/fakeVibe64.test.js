import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { startFakeVibe64 } from "../support/fakeVibe64.mjs";

// The stand-in Vibe64 workspace (tests/support/fakeVibe64.mjs) signs in as the workspace does: each approval's code is
// its own, so a test that has two sign-ins under way exchanges each for its own key.

const RETURN = "http://127.0.0.1/back";
const challenge = (verifier) => createHash("sha256").update(verifier).digest("base64url");

test("the stand-in never hands out a sign-in code twice: one still waiting is exchanged after another was refused", async (context) => {
  const fake = await startFakeVibe64(context);
  const registered = await (await fetch(`${fake.base}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "Mercbot", redirect_uris: [RETURN] })
  })).json();
  const approve = async (verifier) => {
    const asked = new URL(`${fake.base}/oauth/authorize`);
    for (const [name, value] of Object.entries({ client_id: registered.client_id, redirect_uri: RETURN, code_challenge_method: "S256", code_challenge: challenge(verifier), resource: fake.url, state: verifier })) {
      asked.searchParams.set(name, value);
    }
    return (await fake.consent(asked.href)).searchParams.get("code");
  };
  const exchange = async (code, verifier) => (await fetch(`${fake.base}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: registered.client_id, code, code_verifier: verifier, redirect_uri: RETURN, resource: fake.url })
  })).status;

  const first = await approve("first-verifier");
  const second = await approve("second-verifier");
  assert.equal(await exchange(first, "not-its-verifier"), 400, "the first is refused, and gone");
  const third = await approve("third-verifier");
  assert.equal(new Set([first, second, third]).size, 3, "three codes, each its own");
  assert.equal(await exchange(second, "second-verifier"), 200, "the second, still waiting, is exchanged");
});
