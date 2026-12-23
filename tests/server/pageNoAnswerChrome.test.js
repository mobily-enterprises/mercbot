import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import test, { after } from "node:test";
import { chromium } from "@playwright/test";
import puppeteer from "puppeteer-core";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { OPEN_LIMITS } from "../../packages/computer/src/server/webPage.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { moduleClock } from "../support/moduleClock.mjs";

// A site that takes the connection and never sends the page (D-154): opening it is an error that says so, once the site's
// 20 seconds to start sending it (webPage.js OPEN_LIMITS.answer) have passed, never the step's two minutes. In a real
// Chromium, the computer manager running as on a server through its startBrowser and libraries seams, with a plain
// headless Chromium in place of the gVisor desktop, and the site a stand-in on this test's own server. Nothing loads from
// outside this machine (no other name resolves).

const CHROMIUM = chromium.executablePath();
const skip = existsSync(CHROMIUM) ? false : "Playwright's Chromium isn't installed (npx playwright install chromium): covered by npm test on a machine with it (README, Toolbox tests)";

// The bot leads its chat, so the chat's computer, by the chat's id (D-197), is the one its tools use.
const SEAT = Object.freeze({ id: "13", workspace_id: "11", user_id: "12", chat_id: "14", chat_bot_id: "9", chat: { id: "14", kind: "private" } });

// The requests the site took and never answered, ended when the test's site closes, and the moment the first came.
const held = new Set();
let firstAsked;
const asked = new Promise((resolve) => {
  firstAsked = resolve;
});

function silentSite() {
  const server = createServer((request, response) => {
    request.resume();
    held.add(response);
    firstAsked();
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

let site = "";
let manager = null;
if (!skip) {
  const siteServer = await silentSite();
  site = `http://127.0.0.1:${siteServer.address().port}`;
  const chrome = await puppeteer.launch({ executablePath: CHROMIUM, headless: true, args: ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"] });
  const cdpUrl = chrome.wsEndpoint();
  let shots = 0;
  manager = createComputerManager({
    env: {},
    changed: () => {},
    store: async () => `9-${String((shots += 1)).padStart(16, "0")}.jpg`,
    state: {},
    apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
    browser: async () => null,
    cdp: {},
    coding: { running: () => false, stop: () => {} },
    withTime: (_computerId, start) => start(),
    noted: () => {},
    startBrowser: async () => ({ cdpUrl, extensionCdpUrl: cdpUrl, saved: { cookies: [], url: "" } }),
    libraries: async () => ({
      Stagehand: { create: async () => ({ close: async () => {} }) },
      localBrowser: { connect: async () => ({ close: async () => {} }) },
      puppeteer
    })
  });
  await manager.wake(SEAT.chat_id);
  after(async () => {
    for (const response of held) response.destroy();
    await manager.shutdown();
    await chrome.close();
    await new Promise((resolve) => siteServer.close(resolve));
  });
}

// Every timer set in a call webPage.js makes (its own, and the browser library's limit on the navigation it asks for) and
// its own reading of the time pass on a clock the test moves, at their real length.
test("a site that sends nothing within 20 seconds is an error that says so", { skip }, async (context) => {
  const clock = moduleClock(context, "computer/src/server/webPage.js", { within: true, dates: true });
  let answer = null;
  const tools = buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer: manager, seat: SEAT }));
  const opening = tools.tools.openWebPage.execute({ url: `${site}/` }).then((said) => {
    answer = said;
  });
  // The browser asks the site for the page, the navigation's limit set as it does; the clock then moves to a moment
  // before the limit, and to it.
  await asked;
  assert.equal([...clock.pending].some((timer) => timer.at === OPEN_LIMITS.answer), true, "the navigation's limit is set");
  await clock.advance(OPEN_LIMITS.answer - 1);
  assert.equal(answer, null, "no answer before its 20 seconds");
  await clock.advance(1);
  await opening;
  assert.deepEqual(answer, { error: "Couldn't open that page: The site didn't answer within 20 seconds." });
  // The site was asked once, and given its whole time to answer.
  assert.equal(held.size, 1);
  assert.equal(clock.now(), OPEN_LIMITS.answer);
});
