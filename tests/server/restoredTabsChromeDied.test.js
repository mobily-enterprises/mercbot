import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, watch } from "node:fs";
import path from "node:path";
import test from "node:test";
import { BOT, missing, openHere, openTab, servers, standInSite, windowsOf } from "../support/chromeComputers.mjs";

// D-19 (28 Nov) with a real Chromium: a server that dies without putting the bot's computer away never saves its
// profile, so its tabs and cookies come back on another server from its last 30-second snapshot, taken from the
// profile Chrome was using (tests/support/chromeComputers.mjs), and with them which tab was the bot's (D-182).

/**
 * Resolves once `done()` holds, checked as Chrome writes its tabs into `profile`; fails if it doesn't within 5 seconds, well
 * inside the test's own 10 s, so a Chrome that never writes them fails by these words (the whole test takes about 4 s).
 */
function tabsWritten(profile, done) {
  return new Promise((resolve, reject) => {
    const watcher = watch(profile, { recursive: true });
    const finish = (error) => {
      clearTimeout(limit);
      watcher.close();
      if (error) reject(error);
      else resolve();
    };
    const limit = setTimeout(() => finish(new Error("Chrome didn't write its tabs within 5 seconds.")), 5000);
    const check = () => done() && finish();
    watcher.on("change", (_kind, name) => String(name).startsWith(path.join("Default", "Sessions")) && check());
    watcher.on("error", finish);
    check();
  });
}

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
  const profile = path.join(folderOf("dying"), "computers", `chat-${BOT}`);
  const sessions = path.join(profile, "Default", "Sessions");
  await tabsWritten(profile, () => existsSync(sessions) &&
    readdirSync(sessions).some((name) => readFileSync(path.join(sessions, name)).toString("latin1").includes(`${site}/shop/orders`)));
  const snapshotted = nextSnapshot();
  context.mock.timers.tick(30_000);
  await snapshotted;

  // Killed: no teardown, so nothing saves the profile. Chrome's browser process is the one on the profile that isn't one
  // of its helpers (--type=). Chromium rewrites that process's command line as its title, its arguments joined by
  // spaces rather than kept apart, so each is looked for between spaces.
  let killed = 0;
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/u.test(name))) {
    const line = (() => {
      try {
        return ` ${readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim()} `;
      } catch {
        return "";
      }
    })();
    if (line.includes(` --user-data-dir=${profile} `) && !line.includes(" --type=")) {
      process.kill(Number(pid), "SIGKILL");
      killed += 1;
    }
  }
  assert.equal(killed, 1, "the dying server's Chrome was killed");
  const other = server("other");
  await other.wake(BOT);
  const restored = await person();

  assert.deepEqual(await windowsOf(restored, site), [["/ads/campaigns"], ["/shop/", "/shop/orders"]], "every tab, in its window");
  const { cookies } = await (await restored.target().createCDPSession()).send("Storage.getCookies");
  assert.deepEqual(cookies.map((cookie) => `${cookie.name}=${cookie.value}`), ["cart=3"]);
  assert.equal(other.status(BOT).url, `${site}/ads/campaigns`, "the bot's tab is its own, not the one in front");
});
