import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { createServerWith } from "../../server.js";
import { THINKING, startStandInModel } from "../../tools/standInModel.mjs";
import { CHECKS, ONLY_WHAT_WAS_ASKED } from "../../packages/bots/src/server/replyChecks.js";
import { rendered } from "../support/deepseekTemplate.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A chat's next turn begins where its last request ended (D-190, amended 7 Dec 2026): a reply's stored transcript is
// replayed as the model read and wrote it (JSKIT 0.2.179's runLoop), so the provider's prompt cache, which matches a
// request from its start, already holds everything before the person's new message. Two real turns through the routes,
// on the stand-in model, which keeps every request body: Longhand's first reply reads its skill (a tool call whose
// arguments the model wrote as {"acknowledgement", "name"}) and then asks a question; its second reply's first request
// begins with the first reply's last request and that request's output, byte for byte, as the body's messages and as
// DeepSeek's chat template renders them, under the same routing key. A reply sent back for a second pass (D-48) stores
// the words that pass read, so the next turn begins with the second pass's last request and its output too; the second
// pass itself begins with the first pass's last request, through its last tool result, without the first answer's
// closing words (its reasoning and words), and then reads the check.

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "turn-replay-test-only-secret",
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

let app;
let knex;
let standIn;
let between;
let dataDir;
// The server's own bots, as its features made them: the test waits for their background work (its drain).
const server = {};

/**
 * The stand-in, reached through a pass-through of the test's own: every request goes on to the stand-in, which keeps it;
 * `between.instead`, while set, answers the first request it returns words for with those words, as the provider would
 * have streamed them, in place of the stand-in's answer; then it is unset, unless it set another `between.instead` to
 * answer a later request.
 */
async function startBetween(target) {
  const state = { instead: null, server: null };
  state.server = createServer((incoming, outgoing) => {
    const chunks = [];
    incoming.on("data", (chunk) => chunks.push(chunk));
    incoming.on("end", async () => {
      const body = Buffer.concat(chunks);
      const forwarded = await fetch(`${target}${incoming.url}`, { method: incoming.method, headers: { "content-type": "application/json" }, body: incoming.method === "POST" ? body : undefined });
      const asked = incoming.url.endsWith("/chat/completions") ? JSON.parse(body.toString("utf8")) : null;
      const answering = state.instead;
      const words = asked && answering?.(asked);
      if (!words) {
        outgoing.writeHead(forwarded.status, { "content-type": forwarded.headers.get("content-type") || "application/json" });
        outgoing.end(Buffer.from(await forwarded.arrayBuffer()));
        return;
      }
      if (state.instead === answering) state.instead = null;
      await forwarded.arrayBuffer();
      const chunk = (delta, finish = null, extra = {}) => ({ id: "between-1", object: "chat.completion.chunk", created: 0, model: "stand-in", choices: [{ index: 0, delta, finish_reason: finish }], ...extra });
      const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
      if (!asked.stream) {
        const message = { role: "assistant", reasoning_content: THINKING, content: words };
        outgoing.writeHead(200, { "content-type": "application/json" });
        outgoing.end(JSON.stringify({ id: "between-1", object: "chat.completion", created: 0, model: "stand-in", choices: [{ index: 0, message, finish_reason: "stop" }], usage }));
        return;
      }
      const parts = [chunk({ role: "assistant", reasoning_content: THINKING }), chunk({ role: "assistant", content: words }), chunk({}, "stop", { usage })];
      outgoing.writeHead(200, { "content-type": "text/event-stream" });
      outgoing.end(`${parts.map((part) => `data: ${JSON.stringify(part)}\n\n`).join("")}data: [DONE]\n\n`);
    });
  });
  await new Promise((resolve, reject) => state.server.once("error", reject).listen(0, "127.0.0.1", resolve));
  state.url = `http://127.0.0.1:${state.server.address().port}`;
  state.stop = () => new Promise((resolve) => {
    state.server.close(() => resolve());
    state.server.closeAllConnections();
  });
  return state;
}

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-turn-replay-"));
  standIn = await startStandInModel();
  between = await startBetween(standIn.url);
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: between.url }, { database: process.env.DB_NAME, dataDir });
  const ServerProbe = defineProvider({
    id: "test.turn-replay.server",
    requires: { bots: "mercbot.bots" },
    setup: ({ bots }) => void Object.assign(server, { bots })
  });
  app = await createServerWith({ runtimeEnv, providers: [ServerProbe] });
  knex = await connectTestDatabase();
});

after(async () => {
  await app?.close();
  await knex?.destroy();
  await between?.stop();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/**
 * The person's message `text` in their chat at `chat` and the bot's reply to it: its words and the fast AI's requests
 * with tools. `beforeReply(message)` runs once the message is stored, before the page asks for its reply.
 */
async function turn(person, chat, text, beforeReply = async () => {}) {
  const from = standIn.requests.length;
  const sent = await person.request("POST", `${chat}/messages`, { json: { text, clientId: randomUUID() } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  await beforeReply(sent.body.messages.at(-1));
  const json = { afterMessageId: sent.body.messages.at(-1).id, timeZone: "Europe/London", language: "en" };
  const ask = async () => {
    const answer = await person.request("POST", `${chat}/reply`, { json });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer;
  };
  // The reply runs in the server's background work, which the test waits for (its drain, bounded only for a hang); a
  // reply that was pending is there once it's done.
  let answer = await ask();
  await server.bots.drain(REPLY_BOUND_MS);
  if (answer.body.pending) answer = await ask();
  assert.equal(answer.body.pending, undefined, "the reply came within a minute");
  const reply = answer.body.messages.filter((message) => message.role === "bot" && message.kind === "text").at(-1);
  return { reply: reply?.body.text, requests: standIn.requests.slice(from).filter((asked) => asked.kind === "premium" && asked.tools?.length) };
}

/** The first character at which two texts differ, with a little of each from there. */
function divergence(one, two) {
  let at = 0;
  while (at < one.length && at < two.length && one[at] === two[at]) at += 1;
  return `at character ${at} of ${one.length}: ${JSON.stringify(one.slice(at, at + 160))} against ${JSON.stringify(two.slice(at, at + 160))}`;
}

/** A new person and their direct chat with Longhand (the blog article desk): them, their email, the bot, the chat and its route. */
async function longhandChat() {
  const email = `turn-replay-${randomUUID()}@example.test`;
  const person = await signUpPerson(app, { email });
  const base = `/api/w/${person.home}`;
  const added = await person.request("POST", `${base}/bots/from-template`, { json: { slug: "blog-article-desk" } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const direct = await person.request("POST", `${base}/bots/${added.body.bot.id}/direct`);
  assert.equal(direct.status, 200, JSON.stringify(direct.body));
  return { person, email, bot: added.body.bot.id, chatId: direct.body.chat.id, chat: `${base}/chats/${direct.body.chat.id}` };
}

/** Asserts that `next` begins with `last` and `output`, byte for byte, as the body's messages and as DeepSeek renders them. */
function assertBeginsWith(next, last, output) {
  const replayed = next.messages.slice(0, last.messages.length + 1);
  const expected = [...last.messages, output];
  const asSent = (messages) => JSON.stringify(messages);
  assert.equal(asSent(replayed), asSent(expected), `the next turn's messages begin with the last request and its output ${divergence(asSent(replayed), asSent(expected))}`);
  // The last request with its output, as the model's cache holds it once it answered: the request through the answer's
  // opening, then the answer.
  const through = rendered({ ...last, messages: expected });
  assert.ok(through.startsWith(rendered(last)), `the output goes on from the last request's opening of its answer ${divergence(rendered(last), through)}`);
  const nextText = rendered(next);
  assert.ok(nextText.startsWith(through), `the next turn's rendered request begins with the last one and its output ${divergence(through, nextText)}`);
  assert.ok(next.prompt_cache_key, "the request carries the key its provider routes by");
  assert.equal(next.prompt_cache_key, last.prompt_cache_key, "under the same key");
}

/**
 * Asserts that a second pass `again` begins with the first pass's last request `last`, which ended with its last tool
 * result, byte for byte, as the body's messages and as DeepSeek renders them, under the same key, and then reads its
 * check: never the first answer's closing words.
 */
function assertCarriesOn(again, last) {
  assert.equal(last.messages.at(-1).role, "tool", "the first pass's last request ends with its last tool result");
  const asSent = (messages) => JSON.stringify(messages);
  const replayed = asSent(again.messages.slice(0, last.messages.length));
  assert.equal(replayed, asSent(last.messages), `the second pass begins with the first pass's last request ${divergence(replayed, asSent(last.messages))}`);
  const following = again.messages[last.messages.length];
  assert.deepEqual([following.role, following.reasoning_content], ["user", undefined], `then the check, not the first answer's closing words: ${JSON.stringify(following).slice(0, 200)}`);
  const ending = "<｜Assistant｜><think>";
  const through = rendered(last).slice(0, -ending.length);
  const againText = rendered(again);
  assert.ok(againText.startsWith(`${through}\n\n(Check from`), `rendered, it begins with the first pass's last request, then the check ${divergence(`${through}\n\n(Check from`, againText)}`);
  assert.equal(again.prompt_cache_key, last.prompt_cache_key, "under the same key");
}

test("a chat's second turn begins with its first turn's last request and that request's output, byte for byte, under the same key", async () => {
  const { person, chat } = await longhandChat();

  const first = await turn(person, chat, "Please draft a short post about our spring opening.");
  assert.equal(first.requests.length, 2, "the first reply calls the model twice: to read its skill, then to answer");
  const call = first.requests[1].messages.at(-1);
  assert.equal(call.role, "tool", "the first reply's last request ends with its skill's result");
  const second = await turn(person, chat, "It's for our neighbours, in a friendly tone.");
  assert.equal(second.requests.length, 1, "the second reply asks the model once");

  const last = first.requests.at(-1);
  const next = second.requests[0];
  // The first reply's output, as the provider wrote it: the stand-in's one answering step.
  assertBeginsWith(next, last, { role: "assistant", content: first.reply, reasoning_content: THINKING });
  // The tool call keeps the model's own arguments, in the order it wrote them.
  const readSkill = last.messages.find((message) => message.tool_calls?.length)?.tool_calls[0];
  assert.equal(Object.keys(JSON.parse(readSkill.function.arguments)).join(","), "acknowledgement,name");
  assert.equal(next.messages.find((message) => message.tool_calls?.length)?.tool_calls[0].function.arguments, readSkill.function.arguments);
});

test("after a reply sent back for a second pass, the next turn begins with the second pass's last request and its output, byte for byte", async () => {
  const { person, chat } = await longhandChat();
  // Once it has read its skill, Longhand's first answer stops at "let me…" (D-47), so it is sent back once to carry on.
  const stopsShort = "Let me look at what you wrote first.";
  between.instead = (asked) => (asked.tools?.length && asked.messages.at(-1).role === "tool" ? stopsShort : null);
  const first = await turn(person, chat, "Please draft a short post about our spring opening.");
  assert.equal(between.instead, null, "the first answer stopped short");
  assert.equal(first.requests.length, 3, "the first reply reads its skill, stops short, and is sent back once");
  assert.equal(first.requests[2].messages.at(-2).content, `${CHECKS.stoppedShort}\n\n${ONLY_WHAT_WAS_ASKED}`, "the second pass reads the check, then the current state");
  assertCarriesOn(first.requests[2], first.requests[1]);
  const second = await turn(person, chat, "It's for our neighbours, in a friendly tone.");
  assert.equal(second.requests.length, 1, "the second reply asks the model once");

  assert.notEqual(first.reply, stopsShort, "only the second pass's answer is posted");
  assertBeginsWith(second.requests[0], first.requests.at(-1), { role: "assistant", content: first.reply, reasoning_content: THINKING });
});

test("a reply whose claims its tools don't back is sent back once, carrying on from its last tool result, and the next turn begins with that pass's last request and its output", async () => {
  const { person, chat } = await longhandChat();
  // Once it has read its skill, Longhand's first answer says it sent something no tool sent, and the claims check (the
  // agent's own model call, its system text asking for {"unsupported": [...]}) names that claim.
  const claim = "I've sent the draft to your editor";
  const asksForClaims = (asked) => asked.messages.some((message) => message.role === "system" && JSON.stringify(message.content).includes("unsupported"));
  const claimsCheck = (asked) => (!asked.tools?.length && asksForClaims(asked) ? JSON.stringify({ unsupported: [claim] }) : null);
  between.instead = (asked) => {
    if (!asked.tools?.length || asked.messages.at(-1).role !== "tool") return null;
    between.instead = claimsCheck;
    return `${claim}.`;
  };
  const first = await turn(person, chat, "Please draft a short post about our spring opening.");
  assert.equal(between.instead, null, "the claims check named the claim");
  assert.equal(first.requests.length, 3, "the first reply reads its skill, claims what it didn't do, and is sent back once");
  assert.equal(first.requests[2].messages.at(-2).content, `${CHECKS.unsupported([claim])}\n\n${ONLY_WHAT_WAS_ASKED}`, "the second pass reads the check, then the current state");
  assertCarriesOn(first.requests[2], first.requests[1]);
  assert.notEqual(first.reply, `${claim}.`, "only the second pass's answer is posted");

  const second = await turn(person, chat, "It's for our neighbours, in a friendly tone.");
  assert.equal(second.requests.length, 1, "the second reply asks the model once");
  assertBeginsWith(second.requests[0], first.requests.at(-1), { role: "assistant", content: first.reply, reasoning_content: THINKING });
});

test("after a reply carried on from a stopped server's steps, the next turn begins with its last request and its output, byte for byte", async () => {
  // The steps a reply had saved when its server stopped: the state note it read and Longhand's skill read, as another
  // chat's first reply stored them.
  const elsewhere = await longhandChat();
  await turn(elsewhere.person, elsewhere.chat, "Please draft a short post about our spring opening.");
  const { body: done } = await knex("messages").where({ conversation_id: elsewhere.chatId, kind: "text", role: "bot" }).orderBy("id", "desc").first("body");
  const steps = done.transcript.slice(0, -1);
  assert.deepEqual(steps.map((step) => step.role), ["user", "assistant", "tool"], "the saved steps are the state note, the skill's read and its result");

  const { person, email, bot, chatId, chat } = await longhandChat();
  const { id: userId } = await knex("users").where({ email }).first("id");
  const seat = await knex("chat_bots").where({ conversation_id: chatId, bot_id: bot }).first("id");
  const stopped = async (message) => {
    await knex("agent_runs").insert({
      conversation_id: seat.id,
      bot_id: bot,
      user_id: userId,
      steps: JSON.stringify(steps),
      input: JSON.stringify({ prompt: "", human: true, timeZone: "Europe/London", language: "en", answers: Number(message.id) }),
      heartbeat_at: knex.raw("now() - interval '5 minutes'")
    });
  };
  const first = await turn(person, chat, "Please draft a short post about our spring opening.", stopped);
  assert.equal(first.requests.length, 1, "the reply carries on from its saved steps without reading its skill again");
  assert.equal(first.requests[0].messages.at(-2).content, CHECKS.resumed, "it reads that it was interrupted, then the current state");
  const second = await turn(person, chat, "It's for our neighbours, in a friendly tone.");
  assert.equal(second.requests.length, 1, "the second reply asks the model once");

  assertBeginsWith(second.requests[0], first.requests.at(-1), { role: "assistant", content: first.reply, reasoning_content: THINKING });
});
