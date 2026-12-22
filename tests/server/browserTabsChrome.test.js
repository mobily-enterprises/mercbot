import assert from "node:assert/strict";
import test from "node:test";
import { BOT, chromeForFile, missing, servers, standInSite, windowsOf } from "../support/chromeComputers.mjs";

// Where this machine lacks Xvfb, x11vnc or Playwright's Chromium, each test skips naming what's missing, and the run
// that covers it is npm test on a machine set up as README's "Toolbox tests" says, which has all three.
const skip = missing ? `${missing}: covered by npm test on a machine with Xvfb, x11vnc and Playwright's Chromium (README, Toolbox tests)` : false;

// D-186 with a real Chromium (tests/support/chromeComputers.mjs): the tabs the bot opens itself are real tabs the person
// sees, and they come back with the rest after its computer slept, the bot on the tab it was on. Each answer lists the
// tabs as Chrome has them. The first test starts Chrome on servers of its own, as it counts every tab open and moves the
// computer to another server; the other two share one Chrome for the file (chromeForFile), as neither leaves a tab the
// other counts (the last closes the person's tab it opens as it ends).
const shared = missing ? {} : await chromeForFile();

// Its own timeout (JSKIT's rule for a test that needs more than its 10 s): its work is two real Chromes started, one on
// each server, and the computer slept between them: 9.6 to 10.8 s alone and beside the suite (2026-12-21), so twice that.
test("tabs the bot opens are all open for the person, and come back with the bot on its tab after the computer slept", { skip, timeout: 22_000 }, async (context) => {
  const site = await standInSite(context);
  const { server, person } = await servers(context);
  const first = server("first");
  const paths = (tabs) => tabs.map((tab) => `${tab.tab}${tab.current ? "*" : ""} ${tab.url.slice(site.length)}`);

  const opened = await first.browse(BOT, `${site}/pages`);
  assert.deepEqual(paths(opened.tabs), ["1* /pages"], "in the bot's one tab");
  await first.browse(BOT, `${site}/ads`, { newTab: true });
  const third = await first.browse(BOT, `${site}/inbox`, { newTab: true });
  assert.deepEqual(paths(third.tabs), ["1 /pages", "2 /ads", "3* /inbox"], "each new tab kept the ones before it");
  assert.deepEqual(await windowsOf(await person(), site), [["/ads", "/inbox", "/pages"]], "the person sees all three tabs");

  const again = await first.browse(BOT, `${site}/ads`, { newTab: true });
  assert.equal(again.alreadyOpen, true, "a page already open in a tab is switched to, not opened twice");
  assert.deepEqual(paths(again.tabs), ["1 /pages", "2* /ads", "3 /inbox"]);

  const switched = await first.tabs(BOT, { action: "switch", tab: 1 });
  assert.equal(switched.title, "/pages", "switching reads the tab");
  assert.equal(first.status(BOT).url, `${site}/pages`, "the computer is on the bot's tab");
  const closed = await first.tabs(BOT, { action: "close", tab: 3 });
  assert.deepEqual(paths(closed.tabs), ["1* /pages", "2 /ads"]);
  await assert.rejects(first.tabs(BOT, { action: "switch", tab: 7 }), /There's no tab 7: the browser has 2 open/u);

  await first.sleep(BOT);
  const other = server("other");
  const back = await other.tabs(BOT, { action: "list" });
  assert.deepEqual(back.tabs.map((tab) => tab.url.slice(site.length)).toSorted(), ["/ads", "/pages"], "both tabs came back");
  assert.equal(back.tabs.find((tab) => tab.current)?.url, `${site}/pages`, "the bot is on the tab it was on");
  const reopened = await other.browse(BOT, `${site}/inbox`, { newTab: true });
  assert.deepEqual(reopened.tabs.map((tab) => tab.url.slice(site.length)).toSorted(), ["/ads", "/inbox", "/pages"], "and it opens more beside them");
});

test("when the person closes the tab the bot was on, the bot carries on in a tab that's still open", { skip }, async () => {
  const { site, computer: first, person } = shared;
  await first.browse(BOT, `${site}/pages`);
  await first.browse(BOT, `${site}/ads`, { newTab: true });
  const own = await person();
  const botTab = (await own.pages()).find((page) => page.url() === `${site}/ads`);
  await botTab.close();
  const listed = await first.tabs(BOT, { action: "list" });
  assert.deepEqual(listed.tabs.map((tab) => [tab.url.slice(site.length), tab.current]), [["/pages", true]], "its tab is the one left");
  const next = await first.browse(BOT, `${site}/inbox`);
  assert.equal(next.url, `${site}/inbox`, "and its next page opens there");
});

// The tests' Chromium runs without the computer's sandbox and gateway, so its launcher (chromeComputers.mjs) keeps it
// on this machine itself: a name outside it doesn't resolve, as the tests' network guard refuses one, so neither a page
// nor Chrome's own New Tab page reaches the internet.
test("the tests' browser reaches nothing outside this machine, while the stand-in site answers", { skip }, async (context) => {
  const { site, computer, person } = shared;
  await computer.browse(BOT, `${site}/pages`);
  const page = await (await person()).newPage();
  context.after(() => page.close().catch(() => {}));
  const outside = await page.goto("https://example.com/").then(() => "reached", (error) => error.message.split(" at ")[0]);
  assert.equal(outside, "net::ERR_NAME_NOT_RESOLVED");
  assert.equal((await page.goto(`${site}/pages`)).status(), 200);
});
