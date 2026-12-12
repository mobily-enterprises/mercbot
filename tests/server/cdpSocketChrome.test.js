import assert from "node:assert/strict";
import test from "node:test";
import { BOT, missing, servers, standInSite } from "../support/chromeComputers.mjs";

// Where this machine lacks Xvfb, x11vnc or Playwright's Chromium, each test skips naming what's missing, and the run
// that covers it is npm test on a machine set up as README's "Toolbox tests" says, which has all three.
const skip = missing ? `${missing}: covered by npm test on a machine with Xvfb, x11vnc and Playwright's Chromium (README, Toolbox tests)` : false;

// D-268 with a real Chromium (tests/support/chromeComputers.mjs): on a server listening on a Unix socket, which binds no
// TCP port of its own, a bot's computer starts its browser, Stagehand's connection (Node's own WebSocket) and
// Puppeteer's both reach it through Mercbot's bridge, and the bot reads a page.
test("on a server listening on a Unix socket, a bot's computer starts its browser and reads a page's title", { skip }, async (context) => {
  const site = await standInSite(context);
  const { server, stagehandSaw } = await servers(context, { onSocket: true });
  const computer = server("first");
  await computer.browse(BOT, `${site}/pages`);
  const tab = await computer.tabs(BOT, { action: "switch", tab: 1 });
  assert.equal(tab.title, "/pages");
  assert.equal(stagehandSaw.length, 1);
  assert.match(stagehandSaw[0], /^(HeadlessChrome|Chrome)\/\d+\./u, "Stagehand's connection asked the browser itself");
});
