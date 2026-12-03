import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { seedChat } from "../../support/chatFixtures.mjs";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { bootServer, signUp } from "./http.mjs";
import { forget, seedBot, seedHome } from "./seed.mjs";

// The bots' routes that start billed AI work (a reply, the working line, Add bots' plan, a drafted template, a hand-over
// note, a discussion's rounds, the welcome chat and its onboarding steps, teaching a bot) each take at most 60 requests a
// minute from one client address (JSKIT's route `rateLimit`), so a runaway page or a script can't run up the home's AI
// bill: the 61st is refused 429. The chat they name is archived, so every request is answered before any AI work starts;
// the limit counts them all the same.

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

test("each route that starts billed AI work refuses a client's 61st request in a minute with 429", async () => {
  const routes = [
    `${chatUrl}/messages`,
    `${chatUrl}/reply`,
    `${chatUrl}/messages/1/activity`,
    `${chatUrl}/hand-over-note`,
    `${chatUrl}/discussions`,
    `${chatUrl}/discussions/1/start`,
    `${chatUrl}/discussions/1/round`,
    `${chatUrl}/discussions/1/wrap`,
    `${home.url}/bots/plan`,
    `${home.url}/bots/templates/draft`,
    `${home.url}/chats/welcome`,
    `${chatUrl}/onboarding/advance`,
    `${chatUrl}/onboarding/name`,
    `${chatUrl}/bots/${botId}/teach/start`
  ];
  for (const url of routes) {
    for (let attempt = 1; attempt <= 60; attempt += 1) {
      const answer = await pat.post(url, {});
      assert.notEqual(answer.status, 429, `${url}: request ${attempt} of the minute`);
    }
    const refused = await pat.post(url, {});
    assert.equal(refused.status, 429, `${url}: the 61st`);
    assert.equal(refused.body.code, "kernel.http.rateLimited", url);
  }
});
