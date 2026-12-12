import assert from "node:assert/strict";
import test, { after, before, mock } from "node:test";
import { moduleClock } from "../support/moduleClock.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { bootServer, signUp } from "./characterization/http.mjs";
import { forget, seedHome } from "./characterization/seed.mjs";

// The routes that make Mercbot call an outside service, a paid AI or an app's own server, take ten requests a minute
// from one address, as signing in does: the eleventh is refused 429 before anything goes out. Each route counts on its
// own. The server boots in this process on this file's own copy of TEST_DB_NAME (npm test); nothing here reaches
// anything outside: the account's id is no account, and no hub is set up (MERCBOT_HUB_URL). JSKIT counts each minute by
// the clock of the server that counts (Date.now() in @jskit-ai/database-runtime's rateLimits.js, taken as the limiter is
// made), so the file holds that clock (moduleClock) before the server boots: a slow host never crosses a minute.

// What each route answers under the limit: Pat's home has no account 999999999 and no app "no-such-app", Pat doesn't run
// this copy, and an empty body isn't the photo the Vault reads.
const refusal = (status, error, code, params = {}) => Object.freeze({ status, body: { error, code, params } });
const NOT_A_PHOTO = refusal(406, "the request is not multipart", "FST_INVALID_MULTIPART_CONTENT_TYPE");
const NO_ACCOUNT = refusal(404, "That account isn't in this home: it may have been removed, perhaps in another tab.", "integrations_account_not_found");
const NOT_WHO_RUNS_IT = refusal(403, "Only someone who runs this copy can link it to a Mercbot account.", "integrations_link_forbidden");
const NO_APP = refusal(404, "No app \"no-such-app\".", "apps_app_not_found", { app: "no-such-app" });

let app;
let knex;
let pat;
let home;

before(async () => {
  // The file's tests share one server, so the limiter's clock is held for the whole file (node:test's own mock).
  moduleClock({ mock }, "@jskit-ai/database-runtime/src/server/rateLimits.js", { dates: true });
  knex = await connectTestDatabase();
  app = await bootServer();
  pat = await signUp(app, knex, "pat");
  home = await seedHome(knex, pat.id);
});

after(async () => {
  await app?.close();
  await forget(knex, [home], [pat]);
  await knex?.destroy();
  mock.restoreAll();
});

/**
 * Sends `send` ten times, each answered `under` ({ status, body }: the route's own answer, as nothing it needs is
 * there), then once more, refused 429 kernel.http.rateLimited.
 */
async function refusedOnTheEleventh(send, under) {
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const answer = await send();
    assert.deepEqual({ status: answer.status, body: answer.body }, under, `attempt ${attempt}`);
  }
  const refused = await send();
  assert.equal(refused.status, 429);
  assert.equal(refused.body.code, "kernel.http.rateLimited");
}

test("reading a photo for the Vault, a call to the images AI, is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post(`${home.url}/vault/read-photo`, {}), NOT_A_PHOTO);
});

test("starting an account's sign-in is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post(`${home.url}/plugin-accounts/999999999/connect`, {}), NO_ACCOUNT);
});

test("entering an account's API credentials, checked with the app, is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post(`${home.url}/plugin-accounts/999999999/credentials`, {}), NO_ACCOUNT);
});

test("searching an app's users is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.get(`${home.url}/plugin-accounts/999999999/app-users?q=sam`), NO_ACCOUNT);
});

test("asking a hub for this copy's link is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post("/api/bridge/link", { name: "Pat's laptop" }), NOT_WHO_RUNS_IT);
});

test("claiming this copy's link from a hub is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post("/api/bridge/link/check", {}), NOT_WHO_RUNS_IT);
});

test("testing an account's typed credentials, which signs in to its servers and sends a message, is refused 429 past ten a minute", async () => {
  await refusedOnTheEleventh(() => pat.post(`${home.url}/plugin-accounts/999999999/credentials/test`, {}), NO_ACCOUNT);
});

// A screen's Calendars or Address books part reaches the home's calendar and contact services on each ask (every
// provider's list, a page of a sync): one address makes at most 120 a minute, room for a part reading a big book on.
test("asking a screen's calendars or address books part is refused 429 past 120 a minute", async () => {
  for (const part of ["calendars", "address-books"]) {
    for (let attempt = 1; attempt <= 120; attempt += 1) {
      const answer = await pat.post(`${home.url}/apps/no-such-app/${part}`, { screen: "s", path: "content/0", op: "available" });
      assert.deepEqual({ status: answer.status, body: answer.body }, NO_APP, `${part} attempt ${attempt}`);
    }
    const refused = await pat.post(`${home.url}/apps/no-such-app/${part}`, { screen: "s", path: "content/0", op: "available" });
    assert.deepEqual([refused.status, refused.body.code], [429, "kernel.http.rateLimited"], part);
  }
});
