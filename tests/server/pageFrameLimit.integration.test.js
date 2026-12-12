import assert from "node:assert/strict";
import test, { after, before, describe, mock } from "node:test";
import { moduleClock } from "../support/moduleClock.mjs";
import { bootServer } from "./characterization/http.mjs";

// The framed page's address (/api/pages/<token>/…, pageRoutes.js) carries its own token and no session, so anyone may
// call it: one client address takes at most 600 requests a minute (JSKIT's route `rateLimit`), a page and its 60 files
// ten times over, and the 601st is refused 429 with JSKIT's words until the minute is over. JSKIT counts the minute in
// the database every server shares (http_rate_limits), by the clock of the server that counts (Date.now() in
// @jskit-ai/database-runtime's rateLimits.js), which takes that clock as it is made: so the test holds and moves the
// limiter's clock (moduleClock) before the server boots. The server boots in this process on this file's own copy of
// TEST_DB_NAME (npm test); nothing here reaches anything outside.

const PAGE_FRAMES = 600;

// The limiter's clock is held and the server booted in the suite's hook; its tests, in order, are one client's minute.
describe("the framed page's address", () => {
  let clock, app;
  const frame = () => app.inject({ method: "GET", url: "/api/pages/not-a-token/plan.html", remoteAddress: "203.0.113.7" });
  before(async () => {
    clock = moduleClock({ mock }, "@jskit-ai/database-runtime/src/server/rateLimits.js", { dates: true });
    app = await bootServer();
  });
  after(async () => {
    await app?.close();
    mock.restoreAll();
  });

  test("refuses a client's 601st request in a minute with 429", async () => {
    for (let attempt = 1; attempt <= PAGE_FRAMES; attempt += 1) {
      const answer = await frame();
      assert.deepEqual([answer.statusCode, answer.body], [404, "This page isn't here."], `request ${attempt} of the minute`);
    }
    const refused = await frame();
    assert.equal(refused.statusCode, 429);
    assert.equal(refused.headers["retry-after"], "60");
    assert.deepEqual(refused.json(), { error: "Too many requests. Try again in 60 seconds.", code: "kernel.http.rateLimited", params: { count: 60 } });
  });

  test("gives another address a minute of its own", async () => {
    const elsewhere = await app.inject({ method: "GET", url: "/api/pages/not-a-token/plan.html", remoteAddress: "198.51.100.4" });
    assert.equal(elsewhere.statusCode, 404);
  });

  test("answers the refused client again once the minute is over", async () => {
    await clock.advance(59_000);
    assert.equal((await frame()).headers["retry-after"], "1", "a second of the minute left");
    await clock.advance(1000);
    const again = await frame();
    assert.deepEqual([again.statusCode, again.body], [404, "This page isn't here."]);
  });
});
