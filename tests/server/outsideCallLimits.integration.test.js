import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { bootServer, signUp } from "./characterization/http.mjs";
import { forget, seedHome } from "./characterization/seed.mjs";

// The routes that make Mercbot call an outside service, a paid AI or an app's own server, take ten requests a minute
// from one address, as signing in does: the eleventh is refused 429 before anything goes out. Each route counts on its
// own. The server boots in this process on this file's own copy of TEST_DB_NAME (npm test); nothing here reaches
// anything outside: the account's id is no account, and no hub is set up (MERCBOT_HUB_URL).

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

/** Sends `send` ten times, none refused for the rate, then once more, refused 429 kernel.http.rateLimited. */
async function refusedOnTheEleventh(send) {
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const answer = await send();
    assert.notEqual(answer.status, 429, `attempt ${attempt}: ${JSON.stringify(answer.body)}`);
  }
  const refused = await send();
  assert.equal(refused.status, 429);
  assert.equal(refused.body.code, "kernel.http.rateLimited");
}

test("reading a photo for the Vault, a call to the images AI, is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post(`${home.url}/vault/read-photo`, {}));
});

test("starting an account's sign-in is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post(`${home.url}/plugin-accounts/999999999/connect`, {}));
});

test("entering an account's API credentials, checked with the app, is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post(`${home.url}/plugin-accounts/999999999/credentials`, {}));
});

test("searching an app's users is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.get(`${home.url}/plugin-accounts/999999999/app-users?q=sam`));
});

test("asking a hub for this copy's link is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post("/api/bridge/link", { name: "Pat's laptop" }));
});

test("claiming this copy's link from a hub is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post("/api/bridge/link/check", {}));
});

test("testing an account's typed credentials, which signs in to its servers and sends a message, is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post(`${home.url}/plugin-accounts/999999999/credentials/test`, {}));
});

// A screen's Calendars or Address books part reaches the home's calendar and contact services on each ask (every
// provider's list, a page of a sync): one address makes at most 120 a minute, room for a part reading a big book on.
test("asking a screen's calendars or address books part is refused 429 past 120 a minute", async () => {
  for (const part of ["calendars", "address-books"]) {
    for (let attempt = 1; attempt <= 120; attempt += 1) {
      const answer = await pat.post(`${home.url}/apps/no-such-app/${part}`, { screen: "s", path: "content/0", op: "available" });
      assert.notEqual(answer.status, 429, `${part} attempt ${attempt}`);
    }
    const refused = await pat.post(`${home.url}/apps/no-such-app/${part}`, { screen: "s", path: "content/0", op: "available" });
    assert.deepEqual([refused.status, refused.body.code], [429, "kernel.http.rateLimited"], part);
  }
});
