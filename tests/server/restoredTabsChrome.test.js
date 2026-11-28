import assert from "node:assert/strict";
import test from "node:test";
import { BOT, missing, openHere, openTab, servers, standInSite, windowsOf } from "../support/chromeComputers.mjs";

// D-19 (28 Nov) with a real Chromium: a bot's tabs, in two windows, come back on another server from the profile saved
// as its computer slept (tests/support/chromeComputers.mjs). Chrome reopens them itself (`--restore-last-session`), and
// the wake keeps them all, the tab in front as the bot's.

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
  assert.equal(other.status(BOT).url, `${site}/shop/orders`, "the bot's tab is the one in front");
});
