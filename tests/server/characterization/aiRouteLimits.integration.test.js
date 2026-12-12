import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { registerRoutes } from "../../../packages/bots/src/server/registerRoutes.js";
import { seedChat } from "../../support/chatFixtures.mjs";
import { registeredRoutes } from "../../support/routeStandIn.mjs";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { bootServer, signUp } from "./http.mjs";
import { forget, seedBot, seedHome } from "./seed.mjs";

// The bots' routes that start billed AI work (a reply, the working line, Add bots' plan, a drafted template, a hand-over
// note, a discussion's rounds, the welcome chat and its onboarding steps, teaching a bot) each take at most 60 requests a
// minute from one client address (JSKIT's route `rateLimit`), so a runaway page or a script can't run up the home's AI
// bill: the 61st is refused 429. Each route declares its limit in the bots' route table, checked here without a server;
// one of them, sent 61 requests through the booted server, shows the limit a route declares is the one it keeps. The
// chat it names is archived, so every request is answered before any AI work starts; the limit counts them all the
// same. The limit's minute is the limiter's own (JSKIT's, counted in the database): the 61 requests take well under it.

const AI_WORK_LIMIT = Object.freeze({ max: 60, timeWindow: "1 minute" });
const HOME = "/api/w/:workspaceSlug";
const CHAT = `${HOME}/chats/:chatId`;
const AI_ROUTES = Object.freeze([
  `POST ${CHAT}/messages`,
  `POST ${CHAT}/reply`,
  `POST ${CHAT}/hand-over-note`,
  `POST ${CHAT}/discussions`,
  `POST ${CHAT}/discussions/:messageId/start`,
  `POST ${CHAT}/discussions/:messageId/round`,
  `POST ${CHAT}/discussions/:messageId/wrap`,
  `POST ${HOME}/bots/plan`,
  `POST ${HOME}/bots/templates/draft`,
  `POST ${HOME}/chats/welcome`,
  `POST ${CHAT}/onboarding/advance`,
  `POST ${CHAT}/onboarding/name`,
  `POST ${CHAT}/bots/:botId/teach/start`
]);

test("each bots route that starts billed AI work declares 60 requests a minute, and no other route of theirs does", () => {
  const routes = registeredRoutes((http) => registerRoutes(http, {
    bots: {},
    approvals: {},
    notices: {},
    meter: { track: (_meta, work) => work(), pausedMessage: async () => null },
    records: {},
    streams: new Set()
  }));
  const limited = [...routes].filter(([, { meta }]) => meta.rateLimit?.max === AI_WORK_LIMIT.max).map(([key, { meta }]) => [key, meta.rateLimit]);
  assert.deepEqual(Object.fromEntries(limited), Object.fromEntries(AI_ROUTES.map((key) => [key, AI_WORK_LIMIT])));
});

let app;
let knex;
let pat;
let home;
let chatUrl;
let botId;

before(async () => {
  knex = await connectTestDatabase();
  app = await bootServer();
  pat = await signUp(app, knex, "pat");
  home = await seedHome(knex, pat.id);
  botId = String((await seedBot(knex, home, pat.id, { name: "Ada" })).id);
  const chat = await seedChat(knex, { homeId: home.id, title: "Kitchen", people: [pat.id], bots: [botId] });
  await knex("conversations").where({ id: chat.id }).update({ archived_at: knex.fn.now() });
  chatUrl = `${home.url}/chats/${chat.id}`;
});

after(async () => {
  await app?.close();
  await forget(knex, [home], [pat]);
  await knex?.destroy();
});

test("a route that starts billed AI work refuses a client's 61st request in a minute with 429", async () => {
  const url = `${chatUrl}/messages`;
  for (let attempt = 1; attempt <= 60; attempt += 1) {
    const answer = await pat.post(url, {});
    assert.notEqual(answer.status, 429, `request ${attempt} of the minute`);
  }
  const refused = await pat.post(url, {});
  assert.deepEqual([refused.status, refused.body.code], [429, "kernel.http.rateLimited"], "the 61st");
  // The seconds left of the limiter's minute, on its own clock (the database's): the words say as many as the params.
  const { count } = refused.body.params;
  assert.equal(refused.body.error, `Too many requests. Try again in ${count} ${count === 1 ? "second" : "seconds"}.`);
});
