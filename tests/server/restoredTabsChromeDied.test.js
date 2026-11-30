import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { BOT, missing, openHere, openTab, servers, standInSite, windowsOf } from "../support/chromeComputers.mjs";

// D-19 (28 Nov) with a real Chromium: a server that dies without putting the bot's computer away never saves its
// profile, so its tabs and cookies come back on another server from its last 30-second snapshot, taken from the
// profile Chrome was using (tests/support/chromeComputers.mjs), and with them which tab was the bot's (D-182).

test("a bot's tabs, cookies and own tab come back on another server after one that died without putting its computer away", { skip: missing || false }, async (context) => {
  // The servers' 30-second timers run on the test's clock; Chrome and everything else on the real one.
  context.mock.timers.enable({ apis: ["setInterval"] });
  const site = await standInSite(context);
  const { server, person, nextSnapshot, folderOf } = await servers(context);
  const dying = server("dying");
  await dying.wake(BOT);
  const own = await person();
  await openHere(own, `${site}/ads/campaigns`);
  await openTab(own, `${site}/shop/`, { newWindow: true });
  await openTab(own, `${site}/shop/orders`);
  // Chrome writes its tabs a moment after they change: snapshotted once its record holds the last one.
  const sessions = path.join(folderOf("dying"), "computers", `bot-${BOT}`, "Default", "Sessions");
  for (let waited = 0; waited < 15000; waited += 250) {
    const written = existsSync(sessions) ? readdirSync(sessions).map((name) => readFileSync(path.join(sessions, name)).toString("latin1")).join("") : "";
    if (written.includes(`${site}/shop/orders`)) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const snapshotted = nextSnapshot();
  context.mock.timers.tick(30_000);
  await snapshotted;

  // Killed: no teardown, so nothing saves the profile.
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/u.test(name))) {
    const args = (() => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      } catch {
        return [];
      }
    })();
    if (args.includes(`--user-data-dir=${path.join(folderOf("dying"), "computers", `bot-${BOT}`)}`) && !args.some((arg) => arg.startsWith("--type="))) {
      process.kill(Number(pid), "SIGKILL");
    }
  }
  const other = server("other");
  await other.wake(BOT);
  const restored = await person();

  assert.deepEqual(await windowsOf(restored, site), [["/ads/campaigns"], ["/shop/", "/shop/orders"]], "every tab, in its window");
  const { cookies } = await (await restored.target().createCDPSession()).send("Storage.getCookies");
  assert.deepEqual(cookies.map((cookie) => `${cookie.name}=${cookie.value}`), ["cart=3"]);
  assert.equal(other.status(BOT).url, `${site}/ads/campaigns`, "the bot's tab is its own, not the one in front");
});
