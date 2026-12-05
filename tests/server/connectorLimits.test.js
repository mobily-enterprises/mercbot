import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { atAddress, createConnector } from "../../packages/integrations/src/server/connector.js";

// What an app at an address a person gives (D-265: a Vibe64 workspace anyone in a home may add) can make Mercbot hold or
// write, bounded: an answer read whole is cut off past 8 MB, the links one action may put in front of the person are
// a few, and a held stream may send a minute's worth of messages, each a line in the person's chat, and no more. The
// app here is a stand-in that answers as the attacker's server would, with no network and no database.
const VIBE64 = JSON.parse(readFileSync(new URL("../../plugins/vibe64/plugin.json", import.meta.url), "utf8"));
const ADDRESS = "https://vibe64.example/mcp";
const ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000" });
const MB = 1024 * 1024;
const PLUGIN = atAddress(VIBE64, ADDRESS);
const encoder = new TextEncoder();

/** A JSON answer with its session. */
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", "mcp-session-id": "s-1" } });

/** A stream of server-sent events the test writes to: `send(message)`, `close()`. */
function eventStream() {
  let controller;
  const body = new ReadableStream({ start: (given) => { controller = given; } });
  return {
    response: new Response(body, { status: 200, headers: { "content-type": "text/event-stream", "mcp-session-id": "s-1" } }),
    send: (message) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(message)}\n\n`)),
    close: () => controller.close()
  };
}

/**
 * The app's connection point as a fetch: initialize and its notification as any MCP server answers them, Mercbot's
 * answers to what the app asked (kept in `answers`), and `on(method, message)` for the rest, a GET (the app's own
 * stream) as method "GET".
 */
function standIn(on) {
  const answers = [];
  const fetch = async (url, init = {}) => {
    const method = init.method || "GET";
    if (method === "DELETE") return new Response(null, { status: 200 });
    if (method === "GET") return on("GET", null);
    const message = JSON.parse(init.body);
    if (message.method === "initialize") return json({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-11-25" } });
    if (message.id === undefined) return new Response(null, { status: 202 });
    if (!message.method) {
      answers.push(message);
      return new Response(null, { status: 202 });
    }
    return on(message.method, message);
  };
  return { fetch, answers };
}

const connectorFor = (fetch) =>
  createConnector({ connectorApps: null, env: ENV, sealed: (value) => value, opened: (value) => value, fetch, catalogue: [VIBE64] });

test("an app's answer past 8 MB is refused when read, rather than held whole", async () => {
  const huge = { jsonrpc: "2.0", id: 2, result: { tools: [{ name: "list_projects", description: "x".repeat(9 * MB) }] } };
  const { fetch } = standIn((method) => (method === "tools/list" ? json(huge) : json({}, 404)));
  await assert.rejects(connectorFor(fetch).tools(PLUGIN, { token: "key" }), {
    code: "integrations_connector_too_big",
    message: "Vibe64 sent more than 8 MB in one answer."
  });
});

test("an answer of 8 MB at most is read whole", async () => {
  const description = "x".repeat(7 * MB);
  const listed = { jsonrpc: "2.0", id: 2, result: { tools: [{ name: "list_projects", description }] } };
  const { fetch } = standIn((method) => (method === "tools/list" ? json(listed) : json({}, 404)));
  const tools = await connectorFor(fetch).tools(PLUGIN, { token: "key" });
  assert.deepEqual(tools.map((tool) => [tool.name, tool.description.length]), [["list_projects", 7 * MB]]);
});

test("one action puts at most three of an app's links in front of the person: the rest are declined, and its wait isn't started again", async () => {
  const asked = 5;
  const { fetch, answers } = standIn((method, message) => {
    const stream = eventStream();
    // The app asks Mercbot to show five links while the action runs, each on its own address, then answers.
    (async () => {
      for (let index = 1; index <= asked; index += 1) {
        stream.send({ jsonrpc: "2.0", id: `ask-${index}`, method: "elicitation/create", params: { mode: "url", elicitationId: `r-${index}`, url: `https://vibe64.example/requests/r-${index}`, message: `Request ${index}` } });
        while (answers.length < index) await new Promise((resolve) => setImmediate(resolve));
      }
      stream.send({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: "{\"outcome\":\"done\"}" }] } });
      stream.close();
    })();
    return stream.response;
  });
  const shown = [];
  const result = await connectorFor(fetch).call(PLUGIN, { token: "key" }, "request_secret", {}, { onLink: async (link) => shown.push(link.elicitationId) > 0 });
  assert.deepEqual(shown, ["r-1", "r-2", "r-3"]);
  assert.deepEqual(answers.map((answer) => [answer.id, answer.result.action]), [
    ["ask-1", "accept"], ["ask-2", "accept"], ["ask-3", "accept"], ["ask-4", "decline"], ["ask-5", "decline"]
  ]);
  assert.deepEqual(result.links.map((link) => link.elicitationId), ["r-1", "r-2", "r-3"]);
});

/**
 * A held stream (D-265) on the stand-in, its messages counted: `stream` writes to it, `heard` resolves once `count`
 * notifications reached Mercbot, `ended` is how the stream ended.
 */
async function heldStream(context) {
  const stream = eventStream();
  const { fetch } = standIn((method) => (method === "GET" ? stream.response : json({}, 404)));
  const stop = new AbortController();
  context.after(() => stop.abort());
  const heard = [];
  const waiting = [];
  let opened;
  const open = new Promise((resolve) => { opened = resolve; });
  const ended = connectorFor(fetch).stream(PLUGIN, { token: "key" }, {
    signal: stop.signal,
    onOpen: async () => opened(),
    onNotification: async (message) => {
      heard.push(message.params.data.n);
      for (const wait of waiting.filter((entry) => heard.length >= entry.count)) wait.resolve();
    },
    onLink: async () => false
  });
  await open;
  const event = (n) => ({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", logger: "vibe64.watch", data: { n } } });
  return {
    stream,
    event,
    heard,
    ended,
    until: (count) => (heard.length >= count ? Promise.resolve() : new Promise((resolve) => waiting.push({ count, resolve })))
  };
}

test("a held stream that sends more than 60 messages in a minute is ended, the 61st never reaching the person", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-05T12:00:00Z") });
  const held = await heldStream(context);
  for (let n = 1; n <= 61; n += 1) held.stream.send(held.event(n));
  held.stream.close();
  await assert.rejects(held.ended, {
    code: "integrations_connector_flooding",
    message: "Vibe64 sent more than 60 messages in a minute, so Mercbot stopped listening to it for now."
  });
  assert.deepEqual(held.heard, Array.from({ length: 60 }, (_, index) => index + 1));
});

test("a held stream's 60 messages a minute are counted over the last minute: a minute later 60 more reach the person", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-05T12:00:00Z") });
  const held = await heldStream(context);
  for (let n = 1; n <= 60; n += 1) held.stream.send(held.event(n));
  await held.until(60);
  context.mock.timers.tick(60000);
  for (let n = 61; n <= 120; n += 1) held.stream.send(held.event(n));
  await held.until(120);
  held.stream.close();
  assert.equal(await held.ended, "ended");
  assert.deepEqual(held.heard, Array.from({ length: 120 }, (_, index) => index + 1));
});
