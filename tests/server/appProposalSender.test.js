import assert from "node:assert/strict";
import test from "node:test";
import { createProposalSender, proposalProvider, PROPOSALS_ADDRESS } from "../../packages/apps/src/server/proposalSender.js";

// Mercbot's own way of proposing an app to BotApps (D-300): only production posts the proposal to the proposals address,
// without the proposer's email, and answers the link it gets; each refusal is said in words; development, staging and test
// log it and send nothing. The address's answer is a stand-in fetch recording what it was sent.

const ADDRESS = "https://proposals.example.com/api/app-proposals";
const URL = "https://github.com/mobily-enterprises/mercbot-botapps/pull/12";
const TEMPLATE = Object.freeze({ key: "shopping_list", name: "Shopping", tables: [], screens: [], scripts: [] });
const PROPOSAL = Object.freeze({
  kind: "improvement", key: "shopping_list", improves: "shopping_list", name: "Shopping", description: "Adds a list of shops, so each item says where it's bought.", template: TEMPLATE
});
const CONTEXT = Object.freeze({ homeId: "3", homeName: "The Smiths", by: { id: "2", name: "Ben", email: "ben@example.com" }, mercbotVersion: "0.2.0" });

/** A stand-in for the address: `calls` lists what it was sent; it answers `status` with `body`, or fails to connect. */
function standIn({ status = 200, body = { url: URL, number: 12 }, unreachable = false } = {}) {
  const calls = [];
  const fetch = async (address, request) => {
    calls.push({ address, method: request.method, type: request.headers["content-type"], body: JSON.parse(request.body), timed: request.signal instanceof AbortSignal });
    if (unreachable) throw new TypeError("fetch failed");
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetch };
}

/** A log recording each line `info` writes. */
function recordingLog() {
  const lines = [];
  return { lines, info: (details, message) => lines.push([details, message]) };
}

/** What `propose` threw, or a failure when it answered. */
async function refusal(proposing) {
  try {
    await proposing;
  } catch (error) {
    return error.message;
  }
  assert.fail("the sender didn't refuse");
}

const production = (fetch, log = recordingLog()) => createProposalSender({ address: ADDRESS, env: { APP_ENV: "production" }, fetch, log });

test("production posts exactly the proposal and its context, without the proposer's email, and answers the link", async () => {
  const { calls, fetch } = standIn();
  assert.deepEqual(await production(fetch).propose(structuredClone(PROPOSAL), structuredClone(CONTEXT)), { url: URL, number: 12 });
  const context = { homeId: "3", homeName: "The Smiths", by: { id: "2", name: "Ben" }, mercbotVersion: "0.2.0" };
  assert.deepEqual(calls, [{ address: ADDRESS, method: "POST", type: "application/json", body: { proposal: PROPOSAL, context }, timed: true }]);
});

test("a refusal that says why is told in the address's own words", async () => {
  const { fetch } = standIn({ status: 429, body: { error: "This copy sent too many proposals today. Try again tomorrow." } });
  assert.equal(await refusal(production(fetch).propose(PROPOSAL, CONTEXT)), "This copy sent too many proposals today. Try again tomorrow.");
});

test("a refusal that doesn't say why is told with its HTTP status", async () => {
  const { fetch } = standIn({ status: 503, body: "Service Unavailable" });
  assert.equal(await refusal(production(fetch).propose(PROPOSAL, CONTEXT)), "BotApps couldn't take the proposal (HTTP 503).");
});

test("an answer without an https link and a number is refused as unexpected", async () => {
  for (const body of [{ url: "http://example.com/pull/12", number: 12 }, { url: URL, number: "12" }, { url: URL }, "not json"]) {
    const { fetch } = standIn({ body });
    assert.equal(await refusal(production(fetch).propose(PROPOSAL, CONTEXT)), "BotApps didn't answer as expected.", JSON.stringify(body));
  }
});

test("an address that can't be reached is told so", async () => {
  const { fetch, calls } = standIn({ unreachable: true });
  assert.equal(await refusal(production(fetch).propose(PROPOSAL, CONTEXT)), "BotApps couldn't be reached. Try again later.");
  assert.equal(calls.length, 1);
});

test("development, staging and test log the proposal's key, kind, name and description, and send nothing", async () => {
  for (const environment of ["development", "staging", "test"]) {
    const { calls, fetch } = standIn();
    const log = recordingLog();
    const sender = createProposalSender({ address: ADDRESS, env: { APP_ENV: environment }, fetch, log });
    assert.deepEqual(await sender.propose(PROPOSAL, CONTEXT), { url: null, number: null, logged: true }, environment);
    assert.deepEqual(calls, [], environment);
    const details = { appEnv: environment, kind: "app-proposal", key: "shopping_list", proposalKind: "improvement", name: "Shopping", description: PROPOSAL.description };
    assert.equal(log.lines.length, 1, environment);
    assert.deepEqual(log.lines[0][0], details, environment);
  }
});

test("the sender posts to mercbot.ai's proposals address when the configuration names none", async () => {
  const { calls, fetch } = standIn();
  const sender = proposalProvider({ provided: null, config: {}, env: { APP_ENV: "production" }, fetch, log: recordingLog() });
  await sender.propose(PROPOSAL, CONTEXT);
  assert.equal(PROPOSALS_ADDRESS, "https://mercbot.ai/api/app-proposals");
  assert.deepEqual(calls.map((call) => call.address), [PROPOSALS_ADDRESS]);
});

test("the sender posts to the address the configuration names", async () => {
  const { calls, fetch } = standIn();
  const sender = proposalProvider({ provided: null, config: { appProposals: { address: ADDRESS } }, env: { APP_ENV: "production" }, fetch, log: recordingLog() });
  await sender.propose(PROPOSAL, CONTEXT);
  assert.deepEqual(calls.map((call) => call.address), [ADDRESS]);
});

test("an address of null gives the copy no way to propose", () => {
  const { fetch } = standIn();
  assert.equal(proposalProvider({ provided: null, config: { appProposals: { address: null } }, env: { APP_ENV: "production" }, fetch, log: recordingLog() }), null);
});

test("a copy's own provider wins over Mercbot's sender", () => {
  const provided = { propose: async () => ({ url: URL, number: 12 }) };
  const { fetch } = standIn();
  assert.equal(proposalProvider({ provided, config: { appProposals: { address: ADDRESS } }, env: { APP_ENV: "production" }, fetch, log: recordingLog() }), provided);
});
