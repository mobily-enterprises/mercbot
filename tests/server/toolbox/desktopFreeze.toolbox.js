// jskit-test: by-name - runs the bots' real sandboxes (gVisor, rclone, office apps), so only test:toolbox runs it
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import puppeteer from "puppeteer-core";
import { __testables, xvfbArgs } from "../../../packages/computer/src/server/computerManager.js";
import { program } from "../../../packages/computer/src/server/desktop.js";
import { startDesktopSandbox } from "../../../packages/computer/src/server/desktopSandbox.js";
import { toolboxSkip } from "../../support/toolbox.mjs";
import { testServerEnv } from "../../support/testEnv.mjs";

// D-199 with real gVisor and the toolbox's Chrome: a computer's frozen desktop sandbox runs nothing, its page's timers
// included, until it's thawed, and then everything in it carries on where it stopped, its remote control answering as
// before. Needs gVisor and the toolbox (scripts/install-tools.sh), and Xvfb for Chrome's window.
const XVFB = process.env.MERCBOT_XVFB || program(process.env, "Xvfb");
const SKIP = toolboxSkip(["gvisor"]) || (XVFB ? false : "Xvfb isn't installed");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `check()` is true, asked every 100 ms, failing with `what` after 10 s. */
async function until(check, what) {
  for (const deadline = Date.now() + 10000; !(await check());) {
    if (Date.now() > deadline) throw new Error(`Not within 10 s: ${what}.`);
    await pause(100);
  }
}

/** A display of the test's own on Xvfb, stopped after it. */
async function display(context) {
  let number = 0;
  for (let tries = 0; tries < 50 && !number; tries += 1) {
    const candidate = 300 + Math.floor(Math.random() * 150);
    if (!existsSync(`/tmp/.X11-unix/X${candidate}`) && !existsSync(`/tmp/.X${candidate}-lock`)) number = candidate;
  }
  const xvfb = spawn(XVFB, xvfbArgs(number), { stdio: "ignore" });
  context.after(() => xvfb.kill("SIGTERM"));
  for (const deadline = Date.now() + 10000; !existsSync(`/tmp/.X11-unix/X${number}`);) {
    if (Date.now() > deadline || xvfb.exitCode !== null) throw new Error("Xvfb didn't start.");
    await pause(100);
  }
  return number;
}

/**
 * Chrome in `box` on `screen`, connected over the sandbox's remote-control socket through a port of the test's own. It
 * starts as a computer's does (computerManager.js), but on a blank page and with no proxy, so it has no way out of the
 * sandbox: its New Tab page, Google sign-in check, spelling dictionary and on-demand updates, which a person's browser
 * keeps (genesis/program/computer/bot-computer.md), would otherwise go through the sandbox's gateway to Google, and tests never reach outside.
 */
async function chromeIn(context, box, screen) {
  const bridge = net.createServer((client) => {
    const upstream = net.connect(box.cdpSocket);
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
    client.pipe(upstream).pipe(client);
  });
  await new Promise((resolve) => bridge.listen(0, "127.0.0.1", resolve));
  context.after(() => bridge.close());
  const args = [...__testables.chromeArgs({ debugPort: box.debugPort, profile: "/profile", display: screen }), "--no-proxy-server", "about:blank"];
  const chrome = spawn(box.chrome, args, { stdio: "ignore" });
  context.after(() => chrome.kill("SIGTERM"));
  for (const deadline = Date.now() + 60000; ;) {
    // Chrome names its remote control as it sees it, ws://127.0.0.1:9222/devtools/..., a port inside the sandbox; the
    // path is reached here through the test's own port, as the computer's bridge reaches it (cdpBridge.js browserUrl).
    const endpoint = await fetch(`http://127.0.0.1:${bridge.address().port}/json/version`)
      .then((answer) => answer.json())
      .then((version) => `ws://127.0.0.1:${bridge.address().port}${new URL(version.webSocketDebuggerUrl).pathname}`)
      .catch(() => null);
    const browser = endpoint && await puppeteer.connect({ browserWSEndpoint: endpoint, defaultViewport: null }).catch(() => null);
    if (browser) return browser;
    if (Date.now() > deadline || chrome.exitCode !== null) throw new Error("Chrome didn't start in the sandbox.");
    await pause(300);
  }
}

test("a frozen desktop sandbox runs nothing until it's thawed, then its Chrome carries on and answers", { skip: SKIP }, async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-desktop-freeze-"));
  const profile = path.join(dir, "profile");
  await mkdir(profile);
  const screen = await display(context);
  const box = await startDesktopSandbox({ runtimeEnv: testServerEnv(), computerId: "freeze", display: screen, profile, folders: null });
  context.after(async () => {
    await box.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const browser = await chromeIn(context, box, screen);
  context.after(() => browser.disconnect());
  const [page] = await browser.pages();
  // A page that counts every 10 ms, as a page's own timers keep its computer busy while nobody uses it.
  await page.goto("data:text/html,<script>window.ticks = 0; setInterval(() => window.ticks++, 10);</script>");
  const ticks = () => page.evaluate(() => window.ticks);
  const running = await ticks();
  await until(async () => (await ticks()) > running + 20, "the page's timer runs while the sandbox does");
  const atFreeze = await ticks();

  await box.freeze();
  // A question asked while it's frozen is answered only once it's thawed.
  let answeredAt = 0;
  const asked = ticks().then((value) => {
    answeredAt = Date.now();
    return value;
  });
  // jskit-test: fixed-wait - the window in which a running page's timer would tick some 200 times, to prove a frozen one doesn't
  await pause(2000);
  const thawedAt = Date.now();
  await box.thaw();
  await asked;
  const afterThaw = await ticks();
  assert.ok(answeredAt >= thawedAt, "nothing in it answered while it was frozen");
  assert.ok(afterThaw - atFreeze < 60, `frozen for 2 s, its timer didn't run (${afterThaw - atFreeze} ticks, against some 200 running)`);
  await until(async () => (await ticks()) > afterThaw + 20, "thawed, it carries on");
  assert.match(await page.evaluate(() => document.location.href), /^data:text\/html/u, "the same page, its remote control answering");
});
