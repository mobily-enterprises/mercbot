import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { KNOWLEDGE_LIMITS } from "../../../packages/bots/src/server/botKnowledge.js";
import { seedChat } from "../../support/chatFixtures.mjs";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { bootServer, signUp } from "./http.mjs";
import { forget, seedBot, seedHome } from "./seed.mjs";

// Two of the bots' routes whose limits differ from the server's usual ones, through the booted server: the typing
// route takes up to 120 requests a minute from one client address (a page says it every few seconds while the person
// types), and a bot's knowledge routes take a whole piece, up to a long book, past the server's usual body limit
// (D-107). The limiter's minute is its own (JSKIT's, counted in the database): the 121 requests take well under it.

let app;
let knex;
let pat;
let home;
let chatUrl;
let knowledgeUrl;

before(async () => {
  knex = await connectTestDatabase();
  app = await bootServer();
  pat = await signUp(app, knex, "pat");
  home = await seedHome(knex, pat.id);
  const botId = String((await seedBot(knex, home, pat.id, { name: "Ada" })).id);
  const chat = await seedChat(knex, { homeId: home.id, title: "Kitchen", people: [pat.id], bots: [botId] });
  chatUrl = `${home.url}/chats/${chat.id}`;
  knowledgeUrl = `${home.url}/bots/${botId}/knowledge`;
});

after(async () => {
  await app?.close();
  await forget(knex, [home], [pat]);
  await knex?.destroy();
});

test("the typing route takes a client's 120th request in a minute and refuses the 121st with 429", async () => {
  const url = `${chatUrl}/typing`;
  for (let attempt = 1; attempt <= 120; attempt += 1) {
    const answer = await pat.post(url, { typing: attempt % 2 === 1 });
    assert.deepEqual([answer.status, answer.body], [200, { ok: true }], `request ${attempt} of the minute`);
  }
  const refused = await pat.post(url, { typing: false });
  assert.deepEqual([refused.status, refused.body.code], [429, "kernel.http.rateLimited"], "the 121st");
});

/** Text of `length` characters, in lines as a pasted book has them, ending in a full stop (a piece's text is trimmed). */
const book = (length) => `${"A line of the book.\n".repeat(Math.ceil(length / 20)).slice(0, length - 1)}.`;

/** The piece titled `title` in a knowledge route's answer, as [title, characters]. */
const pieceIn = (answer, title) => answer.body.pieces.filter((piece) => piece.title === title).map((piece) => [piece.title, piece.chars]);

test("a bot's knowledge takes a whole piece of 2,000,000 characters added at once", async () => {
  const added = await pat.post(knowledgeUrl, { title: "The book", text: book(KNOWLEDGE_LIMITS.piece) });
  assert.equal(added.status, 200, JSON.stringify(added.body).slice(0, 300));
  assert.deepEqual(pieceIn(added, "The book"), [["The book", KNOWLEDGE_LIMITS.piece]]);
});

test("a bot's knowledge takes a piece's text changed to a whole piece of 2,000,000 characters", async () => {
  const added = await pat.post(knowledgeUrl, { title: "Notes", text: "Short notes." });
  assert.equal(added.status, 200, JSON.stringify(added.body).slice(0, 300));
  const { id } = added.body.pieces.find((piece) => piece.title === "Notes");
  const changed = await pat.patch(`${knowledgeUrl}/${id}`, { text: book(KNOWLEDGE_LIMITS.piece) });
  assert.equal(changed.status, 200, JSON.stringify(changed.body).slice(0, 300));
  assert.deepEqual(pieceIn(changed, "Notes"), [["Notes", KNOWLEDGE_LIMITS.piece]]);
});

test("a body of a whole piece's size is refused 413 by a route with the server's usual limit", async () => {
  const refused = await pat.post(`${home.url}/chats`, { title: "Too long", text: book(KNOWLEDGE_LIMITS.piece) });
  assert.equal(refused.status, 413, JSON.stringify(refused.body).slice(0, 300));
});
