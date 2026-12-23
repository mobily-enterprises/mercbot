import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import puppeteer from "puppeteer-core";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { missing } from "../support/chromeComputers.mjs";
import { program } from "../../packages/computer/src/server/desktop.js";
import { freePort } from "../support/freePort.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A chat's computer's screen-sharing server (x11vnc, computerManager.js startScreen) on a real Xvfb and x11vnc, with a
// real Chromium on the display: one that stops by itself while the computer is awake is logged and starts again, the
// computer staying awake; one stopped by putting the computer to sleep is neither logged nor started again, and the
// computer is put away once, its browser saved once and its apps closed once. The live view's own browser test
// (tests/e2e/live-screen.spec.ts) shows the screen again through the restarted server.
// Where Xvfb, x11vnc or Playwright's Chromium is missing, the tests skip saying which; `npm test` on a machine set up as
// README's "Check changes" says runs them.
const skip = missing ? `${missing}: covered by npm test on a machine with Xvfb, x11vnc and Playwright's Chromium (README, "Check changes")` : false;
const COMPUTER = "31";
const STOPPED = `Computer ${COMPUTER}: the screen-sharing server stopped (SIGKILL): `;

/** The process of the x11vnc serving `socketPath`, read from /proc, or 0. */
function x11vncOf(socketPath) {
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/u.test(name))) {
    try {
      const args = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      if (args[args.indexOf("-unixsock") + 1] === socketPath && args.includes("-rfbport")) return Number(pid);
    } catch {
      // It ended while being read.
    }
  }
  return 0;
}

/**
 * Resolves once `check()` is true, looking every 20 ms: x11vnc's processes are the system's, which tell this test of no
 * change. Fails naming `what` after 10 seconds.
 */
async function until(check, what) {
  const deadline = Date.now() + 10000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`${what} didn't happen within 10 seconds.`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * A computer manager as on a server, its browser Playwright's Chromium; what it saved and closed, and what it logged.
 * Closing a computer's apps takes as long as `closing.until` (a promise, when set): computers.js's close ends the
 * command line's session and stops the desktop sandbox, and the screen server's exit lands in it.
 */
async function computers(context) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-screen-"));
  const launcher = path.join(dir, "chrome.sh");
  await writeFile(launcher, `#!/bin/sh\nexec '${chromium.executablePath()}' --no-sandbox "$@"\n`);
  await chmod(launcher, 0o755);
  // x11vnc starts once its gate (a file) is there, which it is until a test takes it away: a start held at the gate is
  // one whose server isn't ready yet, its process already running with the socket in its arguments. It gives up once the
  // test's folder is gone.
  const gate = path.join(dir, "x11vnc-gate");
  const x11vnc = path.join(dir, "x11vnc.sh");
  const realX11vnc = process.env.MERCBOT_X11VNC || program(process.env, "x11vnc");
  await writeFile(gate, "");
  await writeFile(x11vnc, `#!/bin/sh\nwhile [ ! -e '${gate}' ]; do [ -d '${dir}' ] || exit 1; sleep 0.02; done\nexec '${realX11vnc}' "$@"\n`);
  await chmod(x11vnc, 0o755);
  const saves = [];
  const closes = [];
  const closing = { until: null };
  const manager = createComputerManager({
    env: { ...testServerEnv(), MERCBOT_XVFB: process.env.MERCBOT_XVFB || program(process.env, "Xvfb"), MERCBOT_X11VNC: x11vnc, MERCBOT_TOOLS_DIR: path.join(dir, "tools") },
    dataDir: path.join(dir, "data"),
    changed: () => {},
    store: async () => "shot",
    state: {
      restore: async () => ({ cookies: [], url: "" }),
      save: async (computerId) => {
        saves.push(computerId);
      },
      snapshot: async () => "",
      forget: async () => {}
    },
    apps: {
      launchers: async () => [],
      closed: async (computerId) => {
        closes.push(computerId);
        await closing.until?.();
      },
      command: async () => [],
      openNow: async () => [],
      openAgain: () => null
    },
    browser: async () => {
      const debugPort = await freePort();
      return { program: launcher, debugPort, cdpSocket: String(debugPort) };
    },
    cdp: {
      route: (port) => ({
        browserUrl: async () => (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl,
        close: () => {}
      })
    },
    coding: { running: () => false, stop: async () => {} },
    withTime: (_computerId, start) => start(),
    noted: () => {},
    libraries: async () => ({
      Stagehand: { create: async () => ({ close: async () => {} }) },
      localBrowser: { connect: async () => ({ close: async () => {} }) },
      puppeteer
    })
  });
  const logged = [];
  context.mock.method(console, "error", (...words) => logged.push(words.map(String).join(" ")));
  context.after(async () => {
    await manager.shutdown();
    await rm(dir, { recursive: true, force: true });
  });
  return {
    manager, saves, closes, closing, screenLines: () => logged.filter((line) => line.includes("screen-sharing server")),
    holdStarts: () => rm(gate), letStart: () => writeFile(gate, "")
  };
}

test("a screen server that stops by itself while the computer is awake is logged once and starts again, the computer awake", { skip }, async (context) => {
  const { manager, screenLines } = await computers(context);
  await manager.wake(COMPUTER);
  const { socketPath } = await manager.screen(COMPUTER);
  const first = x11vncOf(socketPath);
  // Never 0: process.kill(0) would kill this test's own process group.
  assert.ok(first > 0, `an x11vnc serves ${socketPath}`);
  process.kill(first, "SIGKILL");
  await until(() => ![0, first].includes(x11vncOf(socketPath)), "Another x11vnc on the computer's socket");
  // Its words after how it stopped are x11vnc's own last lines.
  assert.deepEqual([screenLines().map((line) => line.slice(0, STOPPED.length)), manager.status(COMPUTER).state], [[STOPPED], "awake"]);
});

// The race the first test can lose: put away while its new server is starting, not yet ready. Its start keeps waiting on
// its own socket, not on the computer's, which putting it away clears: nothing fails behind the test, and the new server,
// let go once its display is gone, ends.
test("a computer put to sleep while its screen server starts again is put away, its new server ending", { skip }, async (context) => {
  const { manager, screenLines, holdStarts, letStart } = await computers(context);
  await manager.wake(COMPUTER);
  const { socketPath } = await manager.screen(COMPUTER);
  const first = x11vncOf(socketPath);
  assert.ok(first > 0, `an x11vnc serves ${socketPath}`);
  await holdStarts();
  process.kill(first, "SIGKILL");
  await until(() => ![0, first].includes(x11vncOf(socketPath)), "Another x11vnc on the computer's socket");
  await manager.sleep(COMPUTER);
  await letStart();
  await until(() => x11vncOf(socketPath) === 0, "The new x11vnc's end");
  assert.deepEqual([screenLines().map((line) => line.slice(0, STOPPED.length)), manager.status(COMPUTER).state], [[STOPPED], "asleep"]);
});

// The server's exit while the computer is put away is logged before it would start again (startScreen): no line once it
// has exited means it neither was called a failure nor started again.
test("a computer put to sleep stops its screen server without logging it or starting it again", { skip }, async (context) => {
  const { manager, closing, screenLines } = await computers(context);
  await manager.wake(COMPUTER);
  const { socketPath } = await manager.screen(COMPUTER);
  const vnc = x11vncOf(socketPath);
  assert.ok(vnc > 0, `an x11vnc serves ${socketPath}`);
  // Its exit lands while the apps close, the computer still awake.
  closing.until = () => until(() => !existsSync(`/proc/${vnc}`), "The x11vnc's stop");
  await manager.sleep(COMPUTER);
  assert.deepEqual([screenLines(), x11vncOf(socketPath)], [[], 0]);
});

test("a computer put to sleep is put away once: its browser saved once and its apps closed once", { skip }, async (context) => {
  const { manager, closing, saves, closes } = await computers(context);
  await manager.wake(COMPUTER);
  const { socketPath } = await manager.screen(COMPUTER);
  const vnc = x11vncOf(socketPath);
  assert.ok(vnc > 0, `an x11vnc serves ${socketPath}`);
  closing.until = () => until(() => !existsSync(`/proc/${vnc}`), "The x11vnc's stop");
  await manager.sleep(COMPUTER);
  assert.deepEqual([manager.status(COMPUTER), saves, closes], [{ state: "asleep", url: "", error: "" }, [COMPUTER], [COMPUTER]]);
});
