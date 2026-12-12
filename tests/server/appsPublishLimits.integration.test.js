import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { bootServer, signUp } from "./characterization/http.mjs";
import { forget, seedHome } from "./characterization/seed.mjs";

// Publishing an app and taking its template's update each run the app's saved tests first, up to a minute of the
// server's work (D-175): their routes take 10 requests a minute (their meta: appsMemberRoutes.test.js), and here a real
// server's JSKIT limiter is seen to refuse the 11th publish with its 429.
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
  await forget(knex, [home], [pat]);
  await app?.close();
  await knex?.destroy();
});

/** Sends `count` requests, then one more: the statuses of the first `count`, and that last answer. */
async function pastTheLimit(count, send) {
  const statuses = new Set();
  for (let index = 0; index < count; index += 1) statuses.add((await send()).status);
  return { statuses: [...statuses], last: await send() };
}
const codeOf = (body) => body?.code ?? body?.errors?.[0]?.code ?? "";

test("a client's 11th publish request within a minute is refused with JSKIT's 429", async () => {
  const { statuses, last } = await pastTheLimit(10, () => pat.post(`${home.url}/apps/no-such-app/publish`));
  assert.deepEqual(statuses, [404], "each publish answered (no such app here)");
  assert.deepEqual([last.status, codeOf(last.body)], [429, "kernel.http.rateLimited"]);
});
