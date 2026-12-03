import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { connectTestDatabase } from "../../support/testDatabase.mjs";
import { bootServer, signUp } from "./http.mjs";
import { forget, seedHome } from "./seed.mjs";

// The home's common knowledge over HTTP, as a bot card and Settings read it (D-113): its count, "N" up to 50 and "50+"
// past, and its list, both through the service the routes call, so a route naming something the service doesn't offer
// fails here rather than in a person's card.

let app;
let knex;
let pat;
let home;

before(async () => {
  knex = await connectTestDatabase();
  app = await bootServer();
  pat = await signUp(app, knex, "pat");
  home = await seedHome(knex, pat.id);
});

after(async () => {
  await app?.close();
  await forget(knex, [home], [pat]);
  await knex?.destroy();
});

test("a bot card's count of the home's common knowledge answers over HTTP, exactly up to 50 and \"50+\" past", async () => {
  const seed = (count, from) => knex("common_knowledge").insert(Array.from({ length: count }, (_, index) => ({
    workspace_id: home.id, text: `Entry ${from + index}`, by_user_id: pat.id
  })));
  await seed(3, 0);
  const few = await pat.get(`${home.url}/common-knowledge/count`);
  assert.deepEqual([few.status, few.body], [200, { count: 3, more: false }]);
  await seed(60, 3);
  const many = await pat.get(`${home.url}/common-knowledge/count`);
  assert.deepEqual([many.status, many.body], [200, { count: 50, more: true }]);
});
