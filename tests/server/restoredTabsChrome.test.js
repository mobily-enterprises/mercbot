import assert from "node:assert/strict";
import test from "node:test";
import { BOT, missing, openHere, openTab, servers, standInSite, windowsOf } from "../support/chromeComputers.mjs";

// D-19 (28 Nov) with a real Chromium: a bot's tabs, in two windows, come back on another server from the profile saved
// as its computer slept (tests/support/chromeComputers.mjs). Chrome reopens them itself (`--restore-last-session`), and
// the wake keeps them all, the bot's own as its tab (D-182), though the person left another window in front: the bot's
// tab is the one it woke with, which the person moved on to /ads/campaigns before opening the others.

test("a bot's tabs in two windows come back on another server after its computer slept", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server, person } = await servers(context);
  const first = server("first");
  await first.wake(BOT);
  const own = await person();
  await openHere(own, `${site}/ads/campaigns`);
  await openTab(own, `${site}/ads/reports`);
  await openTab(own, `${site}/ads/billing`);
  await openTab(own, `${site}/shop/`, { newWindow: true });
  await openTab(own, `${site}/shop/orders`);
  const left = [["/ads/billing", "/ads/campaigns", "/ads/reports"], ["/shop/", "/shop/orders"]];
  assert.deepEqual(await windowsOf(own, site), left);

  // jskit-test: fixed-wait - not a wait: puts the bot's computer to sleep, so its next wake reopens its tabs
  await first.sleep(BOT);
  const other = server("other");
  await other.wake(BOT);

  assert.deepEqual(await windowsOf(await person(), site), left, "every tab, in its window");
  assert.equal(other.status(BOT).url, `${site}/ads/campaigns`, "the bot's tab is its own, not the one in front");
});

// D-186 with a real Chromium: the tabs the bot opens itself are real tabs the person sees, and they come back with the
// rest after its computer slept, the bot on the tab it was on. Each answer lists the tabs as Chrome has them.
test("tabs the bot opens are all open for the person, and come back with the bot on its tab after the computer slept", { skip: missing || false }, async (context) => {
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

  // jskit-test: fixed-wait - not a wait: puts the bot's computer to sleep, so its next wake reopens its tabs
  await first.sleep(BOT);
  const other = server("other");
  const back = await other.tabs(BOT, { action: "list" });
  assert.deepEqual(back.tabs.map((tab) => tab.url.slice(site.length)).toSorted(), ["/ads", "/pages"], "both tabs came back");
  assert.equal(back.tabs.find((tab) => tab.current)?.url, `${site}/pages`, "the bot is on the tab it was on");
  const reopened = await other.browse(BOT, `${site}/inbox`, { newTab: true });
  assert.deepEqual(reopened.tabs.map((tab) => tab.url.slice(site.length)).toSorted(), ["/ads", "/inbox", "/pages"], "and it opens more beside them");
});

test("when the person closes the tab the bot was on, the bot carries on in a tab that's still open", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server, person } = await servers(context);
  const first = server("first");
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

// A long page is read a part at a time: each answer says where its part starts and how long the whole text is, and
// switching to the tab with `from` reads on from there, without opening the page again.
test("a long page is read a part at a time, and the bot reads on from where a part ended", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server } = await servers(context);
  const computer = server("first");
  const first = await computer.browse(BOT, `${site}/long`);
  assert.equal(first.from, 0);
  assert.equal(first.text.length, 8000);
  assert.ok(first.length > 16000, `the whole text is ${first.length} characters`);
  const next = await computer.tabs(BOT, { action: "switch", tab: 1, from: 8000 });
  assert.equal(next.from, 8000);
  const again = await computer.tabs(BOT, { action: "switch", tab: 1 });
  assert.equal(again.text, first.text, "without from, the page's first part");
  assert.match(next.text, /Line 0[3-9]\d\d of the long page/u, "a later part of the page");
  assert.doesNotMatch(next.text, /Line 0001 /u);
});

// A page asking "Leave site?" (something typed and not saved there) doesn't hold up the computer going to sleep: Chrome
// closes (Puppeteer's close skips the page's beforeunload), and its profile, the tabs with it, is saved for the next
// wake. Production showed the dialog during a deploy (1 Dec), which this doesn't reproduce: a guard, not its cause.
test("a page asking \"Leave site?\" doesn't stop the computer sleeping, and its tabs are saved", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server } = await servers(context);
  const first = server("first");
  await first.browse(BOT, `${site}/leave`);
  const typed = await first.act(BOT, "Post box", { text: "Half a post" });
  assert.equal(typed.success, true, typed.message);
  const started = Date.now();
  // jskit-test: fixed-wait - not a wait: puts the bot's computer to sleep, the step whose length this measures
  await first.sleep(BOT);
  assert.ok(Date.now() - started < 10000, `asleep in ${Date.now() - started} ms, not held by the dialog`);
  const back = await server("other").tabs(BOT, { action: "list" });
  assert.deepEqual(back.tabs.map((tab) => tab.url.slice(site.length)), ["/leave"], "its tab came back");
});
