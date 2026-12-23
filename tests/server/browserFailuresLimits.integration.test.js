import assert from "node:assert/strict";
import test, { after, before, mock } from "node:test";
import { moduleClock } from "../support/moduleClock.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { bootServer, browser, signUp } from "./characterization/http.mjs";
import { forget } from "./characterization/seed.mjs";

// A page's failures reach the server only from a signed-in person's pages, 20 a minute at most, 8 KB each (D-312,
// failureRoutes.js): each limit sent past on the booted server, as browserFailures.test.js reads them from the route.
// JSKIT counts each minute by the clock of the server that counts (rateLimits.js), so the file holds it before booting,
// and each test signed in starts a minute of its own.

let app;
let clock;
let knex;
let pat;

before(async () => {
  clock = moduleClock({ mock }, "@jskit-ai/database-runtime/src/server/rateLimits.js", { dates: true });
  knex = await connectTestDatabase();
  app = await bootServer();
  pat = await signUp(app, knex, "pat");
});

after(async () => {
  await app?.close();
  await forget(knex, [], [pat]);
  await knex?.destroy();
  mock.restoreAll();
});

const REPORT = { message: "Cannot read properties of undefined", page: "/w/home" };

test("a signed-out page's failure report is refused 401", async () => {
  const signedOut = browser(app, { address: "198.51.100.20" });
  assert.equal((await signedOut("GET", "/api/session")).status, 200);
  assert.equal((await signedOut("POST", "/api/browser-failures", REPORT)).status, 401);
});

test("a failure report over 8 KB is refused 413", async () => {
  await clock.advance(60_000);
  assert.equal((await pat.post("/api/browser-failures", { ...REPORT, stack: "x".repeat(9 * 1024) })).status, 413);
});

test("a person's pages send 20 failure reports a minute; the 21st is refused 429", async () => {
  await clock.advance(60_000);
  for (let sent = 1; sent <= 20; sent += 1) assert.equal((await pat.post("/api/browser-failures", REPORT)).status, 200, `report ${sent}`);
  const refused = await pat.post("/api/browser-failures", REPORT);
  assert.deepEqual([refused.status, refused.body.code], [429, "kernel.http.rateLimited"]);
});
