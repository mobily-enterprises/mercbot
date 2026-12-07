import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { after, before } from "node:test";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { bootServer, signUp } from "./characterization/http.mjs";
import { forget, seedHome } from "./characterization/seed.mjs";

// A stream's ticket on several servers (D-15). An EventSource can't send headers, so the page first asks for a ticket
// (POST /api/session/ticket, purpose "events": JSKIT's openEventStream, which src/components/mercbot/eventStream.js
// opens every stream with) and opens the stream with it in its address. Behind the proxy that request and the stream's
// GET can reach different servers, so the ticket one server issues must open the stream on any other, once. Two
// Mercbot servers here share this file's own copy of TEST_DB_NAME, each with its own JSKIT runtime, as two web
// instances are: Pat signs in on A and asks A for the ticket; the stream is opened on B, with no cookie of its own.
// JSKIT's local auth keeps the tickets in auth_local_connection_tickets, a row keyed by the SHA-256 of its ticket that
// expires 30 seconds after it is issued (expires_at, in milliseconds since the epoch).

let knex;
let a;
let b;
let pat;
let home;
let chatUrl;

before(async () => {
  knex = await connectTestDatabase();
  a = await bootServer();
  b = await bootServer();
  pat = await signUp(a, knex, "pat");
  home = await seedHome(knex, pat.id);
  const chat = await seedChat(knex, { homeId: home.id, kind: "private", title: "Tickets", people: [pat.id] });
  chatUrl = `${home.url}/chats/${chat.id}`;
});

after(async () => {
  await Promise.all([a?.close(), b?.close()]);
  await forget(knex, [home], [pat]);
  await knex?.destroy();
});

/** A ticket for one EventSource, issued to Pat by server A. */
async function ticketFromA() {
  const answer = await pat.post("/api/session/ticket", { purpose: "events" });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body.ticket;
}

/**
 * Opens `path` on `server` with `ticket` and no cookie, as the page's EventSource does, and closes it once its first
 * bytes arrive: its status, its type and those bytes, or a refusal's body.
 * @param {import("fastify").FastifyInstance} server
 */
async function openStream(server, path, ticket) {
  const stop = new AbortController();
  const response = await server.inject({
    method: "GET",
    url: `${path}?jskit_ticket=${encodeURIComponent(ticket)}`,
    headers: { accept: "text/event-stream" },
    payloadAsStream: true,
    signal: stop.signal
  });
  const stream = response.stream();
  const type = String(response.headers["content-type"] || "");
  if (!type.startsWith("text/event-stream")) {
    let body = "";
    for await (const chunk of stream) body += chunk;
    return { status: response.statusCode, body: JSON.parse(body) };
  }
  const first = await new Promise((resolve, reject) => {
    stream.once("data", (chunk) => resolve(String(chunk)));
    stream.once("error", reject);
  });
  // Its request closes, as a page's going does, and the route stops its stream.
  stop.abort();
  return { status: response.statusCode, type, first };
}

const INVALID = Object.freeze({ status: 401, code: "auth.ticket.invalid" });

/** A refusal's status and code. */
const refusal = (opened) => ({ status: opened.status, code: opened.body?.code });

test("a ticket server A issues opens the chat's computer stream on server B", async () => {
  const opened = await openStream(b, `${chatUrl}/computer/stream`, await ticketFromA());
  assert.deepEqual({ status: opened.status, type: opened.type }, { status: 200, type: "text/event-stream" }, JSON.stringify(opened.body));
});

test("a ticket that opened a stream on server B opens nothing again, on B or on A", async () => {
  const ticket = await ticketFromA();
  const opened = await openStream(b, `${chatUrl}/computer/stream`, ticket);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.deepEqual(refusal(await openStream(b, `${chatUrl}/computer/stream`, ticket)), INVALID);
  assert.deepEqual(refusal(await openStream(a, `${chatUrl}/computer/stream`, ticket)), INVALID);
});

test("a ticket server A issues opens the home's bot-events stream on server B", async () => {
  const opened = await openStream(b, `${home.url}/bot-events`, await ticketFromA());
  assert.deepEqual(opened, { status: 200, type: "text/event-stream", first: ": connected\n\n" }, JSON.stringify(opened.body));
});

test("a ticket whose 30 seconds have passed opens nothing on server B", async () => {
  const ticket = await ticketFromA();
  // Its row moved back by its 30 seconds, as if they had passed: its expiry is the moment it was issued.
  const moved = await knex("auth_local_connection_tickets")
    .where({ id: createHash("sha256").update(ticket).digest("hex") })
    .update({ expires_at: knex.raw("expires_at - 30000") });
  assert.equal(moved, 1, "the ticket's row is in the shared table");
  assert.deepEqual(refusal(await openStream(b, `${chatUrl}/computer/stream`, ticket)), INVALID);
});

test("one ticket opened on servers A and B at once opens one stream, and the other is refused", async () => {
  const ticket = await ticketFromA();
  const path = `${chatUrl}/computer/stream`;
  const both = await Promise.all([openStream(a, path, ticket), openStream(b, path, ticket)]);
  const answers = both.map((opened) => (opened.status === 200 ? { status: 200, type: opened.type } : refusal(opened)));
  assert.deepEqual(answers.sort((one, other) => one.status - other.status), [{ status: 200, type: "text/event-stream" }, INVALID]);
});
