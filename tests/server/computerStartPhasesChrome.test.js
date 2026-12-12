import assert from "node:assert/strict";
import test from "node:test";
import { BOT, missing, servers } from "../support/chromeComputers.mjs";

// Where Xvfb, x11vnc or Playwright's Chromium is missing, the test skips saying which; `npm test` on a machine set up as
// README's "Check changes" says (the host's Xvfb and x11vnc, `npx playwright install chromium`) runs it.
const skip = missing ? `${missing}: covered by npm test on a machine with Xvfb, x11vnc and Playwright's Chromium (README, "Check changes")` : false;

// D-280 with a real Chromium on a real Xvfb (tests/support/chromeComputers.mjs): a start's phases are told as its own
// steps begin, in their order, and whether it's cold comes from the server itself: its first start, before it has loaded
// the computers' toolbox, is cold; the next, after a sleep, is warm.
test("a start's phases are told in order as its steps begin, cold on its server's first start and warm on the next", { skip }, async (context) => {
  const told = [];
  const starts = {
    begin: async (computerId, { cold }) => {
      told.push(`begin ${computerId} ${cold ? "cold" : "warm"}`);
      return {
        id: String(told.length),
        phase: async (phase) => told.push(`phase ${phase}`),
        end: async (error, outcome = error ? "failed" : "started") => told.push(`end ${outcome}`)
      };
    }
  };
  const { server } = await servers(context, { starts });
  const computer = server("first");
  // The computer put away (the manager's own sleep, its teardown awaited, no wait of the test's) and started again.
  const { sleep: putAway } = computer;
  await computer.wake(BOT);
  await putAway(BOT);
  await computer.wake(BOT);
  const one = ["phase sandbox", "phase desktop", "phase tools", "end started"];
  assert.deepEqual(told, [`begin ${BOT} cold`, ...one, `begin ${BOT} warm`, ...one]);
});
