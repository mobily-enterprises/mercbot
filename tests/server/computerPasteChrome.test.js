import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import { BOT, missing, servers, standInSite } from "../support/chromeComputers.mjs";

// Where Xvfb, x11vnc or Playwright's Chromium is missing, the test skips saying which; `npm test` on a machine set up as
// README's "Check changes" says (the host's Xvfb and x11vnc, `npx playwright install chromium`) runs it.
const skip = missing ? `${missing}: covered by npm test on a machine with Xvfb, x11vnc and Playwright's Chromium (README, "Check changes")` : false;

// D-282 with a real Chromium (tests/support/chromeComputers.mjs): the person in control's paste goes into the page of
// the computer's browser that has the focus, exactly as it was copied, whatever its characters; with another window in
// front of the browser nothing goes in, and the person's page types it instead.

// Every kind of text the owner pastes: plain, accented, other Latin letters, other alphabets, CJK, emoji with a skin
// tone, a flag and a family (joined by zero-width joiners), line ends and a tab.
const SAMPLES = Object.freeze([
  "Hello, world! 123 ~`[]{}|\\\"'<>?",
  "café niño über ÆØÅ ¿¡ £¥ ×÷",
  "őű łŁ ść ž",
  "Ελληνικά Привет",
  "中文 日本語 한국어",
  "😀 🚀 👍🏽 🇮🇹 👨‍👩‍👧",
  "a\nb\n\nc\td"
]);

/** The bot's computer on /compose, its plain box focused by the person, and a way to empty and read it. */
async function composing(context) {
  const site = await standInSite(context);
  const { server, person } = await servers(context);
  const first = server("first");
  await first.browse(BOT, `${site}/compose`);
  const page = (await (await person()).pages()).find((open) => open.url() === `${site}/compose`);
  const box = {
    empty: () => page.evaluate(() => {
      const textarea = document.querySelector("textarea");
      textarea.value = "";
      textarea.focus();
    }),
    value: () => page.evaluate(() => document.querySelector("textarea").value),
    focused: () => page.evaluate(() => document.hasFocus())
  };
  return { first, box };
}

/** Whether no process is left in process group `pgid` (signal 0 only asks). */
function processGroupGone(pgid) {
  try {
    process.kill(-pgid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
}

/** Polls `read` until it answers `wanted`, for up to 10 seconds; answers what it last read. */
async function until(read, wanted) {
  let last;
  for (const started = Date.now(); Date.now() - started < 10000;) {
    last = await read();
    if (last === wanted) return last;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return last;
}

test("a paste goes into the focused page of the computer's browser exactly, whatever its characters", { skip }, async (context) => {
  const { first, box } = await composing(context);
  assert.equal(await until(box.focused, true), true, "the bot's page has the focus");
  for (const text of SAMPLES) {
    await box.empty();
    assert.deepEqual(await first.paste(BOT, text), { inserted: true }, text);
    assert.equal(await box.value(), text);
  }
});

test("with another window in front of the computer's browser, a paste puts nothing in and says so", { skip }, async (context) => {
  const { first, box } = await composing(context);
  await box.empty();
  // Another program's window on the computer's display, as the Terminal or an app is, opened in front.
  const display = /-(\d+)\.sock$/u.exec((await first.screen(BOT)).socketPath)[1];
  const profile = await mkdtemp(path.join(os.tmpdir(), "mb-other-window-"));
  const other = spawn(chromium.executablePath(), ["--no-sandbox", "--no-first-run", `--user-data-dir=${profile}`,
    "--app=data:text/html,<title>Another window</title><textarea autofocus></textarea>"], {
    // Only what a window needs: never the test process's whole environment (testEnv.test.js).
    env: { PATH: process.env.PATH, HOME: profile, DISPLAY: `:${display}` },
    stdio: "ignore",
    // Its own process group, so its helper processes, which outlive the first one and keep writing to the profile, end with it.
    detached: true
  });
  context.after(async () => {
    const exited = new Promise((resolve) => (other.exitCode === null ? other.once("exit", resolve) : resolve()));
    process.kill(-other.pid, "SIGKILL");
    await exited;
    await until(() => processGroupGone(other.pid), true);
    await rm(profile, { recursive: true, force: true });
  });
  assert.equal(await until(box.focused, false), false, "the other window took the focus");
  assert.deepEqual(await first.paste(BOT, "Café"), { inserted: false });
  assert.equal(await box.value(), "", "nothing went into the bot's page");
});
