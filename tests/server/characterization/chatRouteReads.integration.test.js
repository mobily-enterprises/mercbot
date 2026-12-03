import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { seedChat } from "../../support/chatFixtures.mjs";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { bootServer, serverQueriesDuring, signUp } from "./http.mjs";
import { forget, seedHome } from "./seed.mjs";

// A chat route reads the chat in its address once (speed pass): the guard that checks the person may open it reads its
// row, and the route's work starts from that row instead of reading it again. Counted on the server's own database over
// HTTP: the reads of the chat's whole row (records.chats.find, the guard's and a route's) each route sends, in a chat of
// Pat's alone.

let app;
let knex;
let pat;
let home;
let chatUrl;

before(async () => {
  knex = await connectTestDatabase();
  app = await bootServer();
  pat = await signUp(app, knex, "pat");
  home = await seedHome(knex, pat.id);
  const chat = await seedChat(knex, { homeId: home.id, kind: "private", title: "Plans", people: [pat.id] });
  chatUrl = `${home.url}/chats/${chat.id}`;
});

after(async () => {
  await app?.close();
  await forget(knex, [home], [pat]);
  await knex?.destroy();
});

// records.chats.find's statement: the chat's whole row, its columns from its id on.
const CHAT_READS = /^\s*select "conversations"\."id" as "id", "conversations"\."app_id"/u;

/** Pat's call of `method` on `path` (under the chat's address), its status, and the reads of the chat's row it sent. */
async function chatReads(method, path, body) {
  let answer = null;
  const reads = await serverQueriesDuring(async () => {
    answer = method === "GET" ? await pat.get(`${chatUrl}${path}`) : await pat.post(`${chatUrl}${path}`, body);
  }, { matching: CHAT_READS });
  return { status: answer.status, reads };
}

test("opening a chat reads its row once: the guard's row is the one the page is shown", async () => {
  assert.deepEqual(await chatReads("GET", ""), { status: 200, reads: 1 });
});

test("a chat's messages read its row once: the guard's", async () => {
  assert.deepEqual(await chatReads("GET", "/messages"), { status: 200, reads: 1 });
});

test("Find in chat reads its row once: the guard's", async () => {
  assert.deepEqual(await chatReads("GET", "/find?q=plan&before=999999999"), { status: 200, reads: 1 });
});

test("a person's message reads the chat's whole row 5 times, not 6: its work writes from the guard's row", async () => {
  assert.deepEqual(await chatReads("POST", "/messages", { text: "Plan the trip", clientId: "c-1" }), { status: 200, reads: 5 });
});

test("asking for the bots' reply in a chat with none reads its row twice: the guard's, and the chat it answers", async () => {
  assert.deepEqual(await chatReads("POST", "/reply", {}), { status: 200, reads: 2 });
});
