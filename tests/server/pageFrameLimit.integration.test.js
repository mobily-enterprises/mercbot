import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { bootServer } from "./characterization/http.mjs";

// The framed page's address (/api/pages/<token>/…, pageRoutes.js) carries its own token and no session, so anyone may
// call it: one client address takes at most 600 requests a minute (JSKIT's route `rateLimit`), a page and its 60 files
// ten times over, and the 601st is refused 429 with JSKIT's words until the minute is over. The limiter counts on the
// clock (Date), which the test holds and moves. The server boots in this process on this file's own copy of
// TEST_DB_NAME (npm test); nothing here reaches anything outside.

const PAGE_FRAMES = 600;

let app;

before(async () => {
  app = await bootServer();
});

after(async () => {
  await app?.close();
});

const frame = () => app.inject({ method: "GET", url: "/api/pages/not-a-token/plan.html", remoteAddress: "203.0.113.7" });

test("the framed page's address refuses a client's 601st request in a minute with 429, and answers again once the minute is over", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-05T10:00:00Z") });
  for (let attempt = 1; attempt <= PAGE_FRAMES; attempt += 1) {
    const answer = await frame();
    assert.deepEqual([answer.statusCode, answer.body], [404, "This page isn't here."], `request ${attempt} of the minute`);
  }
  const refused = await frame();
  assert.equal(refused.statusCode, 429);
  assert.equal(refused.headers["retry-after"], "60");
  assert.deepEqual(refused.json(), { error: "Too many requests. Try again in 60 seconds.", code: "kernel.http.rateLimited", params: { count: 60 } });
  // Another address has a minute of its own.
  const elsewhere = await app.inject({ method: "GET", url: "/api/pages/not-a-token/plan.html", remoteAddress: "198.51.100.4" });
  assert.equal(elsewhere.statusCode, 404);

  context.mock.timers.tick(60_000);
  const again = await frame();
  assert.deepEqual([again.statusCode, again.body], [404, "This page isn't here."]);
});
