import assert from "node:assert/strict";
import test, { after, before, describe, mock } from "node:test";
import { moduleClock } from "../support/moduleClock.mjs";
import { bootServer } from "./characterization/http.mjs";

// Mercbot must run as several servers behind a proxy (D-10), so a route's rate limit holds across them: JSKIT counts
// each route's requests from one client address in the database every server shares (http_rate_limits,
// @jskit-ai/database-runtime's rateLimits.js), never in each server's own memory, where N servers would let one address
// through N times the limit. Two servers booted in this process on this file's own copy of TEST_DB_NAME (npm test) take
// one address's requests for the framed page's address, 600 a minute (pageRoutes.js), half each; the 601st is refused
// on both. The limiter's clock is held (moduleClock), so the minute never ends during the run. Nothing here reaches
// anything outside.

const PAGE_FRAMES = 600;
const ADDRESS = "203.0.113.9";

describe("a route's rate limit across two servers", () => {
  let first, second;
  const frame = (app) => app.inject({ method: "GET", url: "/api/pages/not-a-token/plan.html", remoteAddress: ADDRESS });
  before(async () => {
    moduleClock({ mock }, "@jskit-ai/database-runtime/src/server/rateLimits.js", { dates: true });
    first = await bootServer();
    second = await bootServer();
  });
  after(async () => {
    await first?.close();
    await second?.close();
    mock.restoreAll();
  });

  test("counts one address's requests to either server against one limit", async () => {
    for (let attempt = 1; attempt <= PAGE_FRAMES; attempt += 1) {
      const answer = await frame(attempt % 2 ? first : second);
      assert.equal(answer.statusCode, 404, `request ${attempt} of the minute`);
    }
    for (const app of [first, second]) {
      const refused = await frame(app);
      assert.deepEqual([refused.statusCode, refused.json().code], [429, "kernel.http.rateLimited"]);
    }
  });
});
