import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServer } from "../../server.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { firstDifference, renderedParts } from "../support/deepseekTemplate.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// One shared start for every home (D-274), as a real server sends it: two people, each in their own new home, each add
// Longhand from the library and say the same thing to it, through the routes, on the stand-in model, which keeps every
// request body. Rendered as DeepSeek's chat template orders a body (the first system text, the tools, then the
// messages), the two first requests are the same, byte for byte, up to where their messages begin: Mercbot's
// instructions and every tool, in order. Whatever is either home's comes after.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "shared-start-across-homes-test-only-secret",
  AI_PREMIUM_PROVIDER: "together",
  AI_PREMIUM_API_KEY: "",
  AI_ECONOMY_PROVIDER: "deepinfra",
  AI_ECONOMY_API_KEY: "",
  AI_IMAGES_PROVIDER: "",
  AI_IMAGES_API_KEY: "",
  NODE_ENV: "test",
  APP_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "0"
});
const REPLY_BOUND_MS = 60_000;
const LONGHAND = "blog-article-desk";

let app;
let standIn;
let dataDir;

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-shared-start-"));
  standIn = await startStandInModel();
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  app = await createServer({ runtimeEnv });
});

after(async () => {
  await app?.close();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/**
 * A new person's home with Longhand in it, after `furnish` made it theirs: the first request Longhand's reply to `text`
 * sends the fast AI.
 */
async function firstReplyRequest(text, furnish = async () => {}) {
  const person = await signUpPerson(app, { email: `shared-start-${randomUUID()}@example.test` });
  const base = `/api/w/${person.home}`;
  await furnish(person, base);
  const added = await person.request("POST", `${base}/bots/from-template`, { json: { slug: LONGHAND } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const direct = await person.request("POST", `${base}/bots/${added.body.bot.id}/direct`);
  assert.equal(direct.status, 200, JSON.stringify(direct.body));
  const chat = `${base}/chats/${direct.body.chat.id}`;
  const from = standIn.requests.length;
  const sent = await person.request("POST", `${chat}/messages`, { json: { text, clientId: randomUUID() } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const json = { afterMessageId: sent.body.messages.at(-1).id, timeZone: "Europe/London", language: "en" };
  for (const until = Date.now() + REPLY_BOUND_MS; ;) {
    const answer = await person.request("POST", `${chat}/reply`, { json });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    if (!answer.body.pending) break;
    assert.ok(Date.now() < until, "the reply came within a minute");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const request = standIn.requests.slice(from).find((asked) => asked.kind === "premium" && asked.tools?.length);
  assert.ok(request, "the reply asked the fast AI, with tools");
  return request;
}

/** Where a body's messages begin in its rendered prompt: the shared start is everything before. */
function messagesStart(body) {
  let at = 0;
  for (const part of renderedParts(body)) {
    if (part.label.startsWith("message ")) return at;
    at += part.text.length;
  }
  return at;
}

test("two homes' Longhand send the same start, byte for byte, up to where their messages begin", async () => {
  // The first home is lived in, as Staging's was: a Contacts app and another bot before Longhand.
  const one = await firstReplyRequest("Please draft a short post about our spring opening.", async (person, base) => {
    const installed = await person.request("POST", `${base}/apps-templates/contacts/install`, { json: {} });
    assert.ok(installed.status < 300, JSON.stringify(installed.body));
    const other = await person.request("POST", `${base}/bots/from-template`, { json: { slug: "brand-voice-editor" } });
    assert.equal(other.status, 200, JSON.stringify(other.body));
  });
  const two = await firstReplyRequest("Please draft a short post about our spring opening.");
  // And both ask their provider to route them as one group, so the second lands where the first cached that start.
  assert.ok(one.prompt_cache_key, "the request carries the key its provider routes shared starts by");
  assert.equal(two.prompt_cache_key, one.prompt_cache_key, "the same key, whatever the home");
  const difference = firstDifference(one, two);
  const start = messagesStart(one);
  assert.ok(
    difference.shared >= start,
    `the two homes' requests first differ at character ${difference.shared} of a ${start}-character shared start, in ` +
      `${difference.left} and ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
  );
});
