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
