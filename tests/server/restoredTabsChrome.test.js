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

  await first.sleep(BOT);
  const other = server("other");
  await other.wake(BOT);

  assert.deepEqual(await windowsOf(await person(), site), left, "every tab, in its window");
  assert.equal(other.status(BOT).url, `${site}/ads/campaigns`, "the bot's tab is its own, not the one in front");
});

// A long page is read a part at a time: each answer says where its part starts and how long the whole text is, and
// switching to the tab with `from` reads on from there, without opening the page again.
test("a long page is read a part at a time, and the bot reads on from where a part ended", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server } = await servers(context);
  const computer = server("first");
  // The stand-in site's long page as the bot reads it: its heading, then its 1,000 lines.
  const whole = `/long\n\n${Array.from({ length: 1000 }, (_, line) => `Line ${String(line + 1).padStart(4, "0")} of the long page.`).join("\n\n")}`;
  const first = await computer.browse(BOT, `${site}/long`);
  assert.deepEqual([first.from, first.length, first.text], [0, whole.length, whole.slice(0, 8000)]);
  const next = await computer.tabs(BOT, { action: "switch", tab: 1, from: 8000 });
  assert.deepEqual([next.from, next.text], [8000, whole.slice(8000, 16000)], "the part after the first");
  const again = await computer.tabs(BOT, { action: "switch", tab: 1 });
  assert.equal(again.text, first.text, "without from, the page's first part");
});

// A page asking "Leave site?" (something typed and not saved there) doesn't hold up the computer going to sleep: Chrome
// closes (Puppeteer's close skips the page's beforeunload), and its profile, the tabs with it, is saved for the next
// wake. Production showed the dialog during a deploy (1 Dec), which this doesn't reproduce: a guard, not its cause.
// Nothing answers a dialog here, so one that came up would hold the sleep until the test's own time limit.
test("a page asking \"Leave site?\" doesn't stop the computer sleeping, and its tabs are saved", { skip: missing || false }, async (context) => {
  const site = await standInSite(context);
  const { server, person } = await servers(context);
  const first = server("first");
  await first.browse(BOT, `${site}/leave`);
  const typed = await first.act(BOT, "Post box", { text: "Half a post" });
  assert.equal(typed.success, true, typed.message);
  // The person's own connection to the bot's Chrome sees any dialog its pages show, and leaves it unanswered.
  const dialogs = [];
  const pages = (await (await person()).pages()).filter((page) => page.url() === `${site}/leave`);
  assert.equal(pages.length, 1, "the page asking \"Leave site?\"");
  pages[0].on("dialog", (dialog) => dialogs.push(dialog.type()));
  await first.sleep(BOT);
  assert.deepEqual(dialogs, [], "it went to sleep without asking \"Leave site?\"");
  const back = await server("other").tabs(BOT, { action: "list" });
  assert.deepEqual(back.tabs.map((tab) => tab.url.slice(site.length)), ["/leave"], "its tab came back");
});
