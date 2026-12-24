import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { launchWithRetry, retryable } from "../../packages/computer/src/server/wakeLimits.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A wake's first try that fails in a way a second may not is tried once more on a fresh desktop (wakeLimits.js
// launchWithRetry), but only while a minute of the wake is left: a second try needs that long. The time is the test's
// own clock, held still.

const NOW = Date.parse("2026-12-10T09:00:00.000Z");

/** Tries `launchWithRetry` with `left` milliseconds of the wake to go, its first try failing as a retryable step does. */
async function triedWith(context, left) {
  context.mock.timers.enable({ apis: ["Date"], now: NOW });
  context.mock.method(console, "warn", () => {});
  const steps = [];
  const computer = { computerId: "7", profile: null };
  const outcome = await launchWithRetry(computer, NOW + left, {
    launch: async () => {
      steps.push("launch");
      if (steps.length === 1) throw retryable(new Error("The bot's browser didn't answer (connect)."));
    },
    teardown: async () => {
      steps.push("teardown");
    }
  }).then(() => "started", (error) => error.message);
  return { steps, outcome };
}

test("a failed first try with less than a minute of the wake left isn't tried again", async (context) => {
  assert.deepEqual(await triedWith(context, 59_999), { steps: ["launch"], outcome: "The bot's browser didn't answer (connect)." });
});

test("a failed first try with a minute of the wake left is tried again on a fresh desktop", async (context) => {
  assert.deepEqual(await triedWith(context, 60_000), { steps: ["launch", "teardown", "launch"], outcome: "started" });
});

// The browser's log (chrome.log in /io) and its profile are the computer's sandbox's to change (D-47): what a failed try
// tells in the log is the end of the log's own file, never a file of this server's a link left there leads to, and a
// second try's clearing of the profile's service workers never removes a folder of this server's through a link.

/** A wake whose one try fails, its log at `chromeLog` and its profile `profile`; what was told in the log. */
async function failedOnce(context, { chromeLog = null, profile = null, extension = false } = {}) {
  const warned = context.mock.method(console, "warn", () => {});
  const computer = { computerId: "7", chromeLog, profile };
  let tries = 0;
  await launchWithRetry(computer, Date.now() + 120_000, {
    launch: async () => {
      tries += 1;
      if (tries === 1) throw retryable(new Error("The bot's browser didn't answer (its control extension)."), extension);
    },
    teardown: async () => {}
  });
  return warned.mock.calls.map((call) => String(call.arguments[0])).join("\n");
}

test("a failed try tells the end of the browser's own log", async (context) => {
  const io = await tempFolder(context, "mb-chrome-log-");
  await writeFile(path.join(io, "chrome.log"), `${"x".repeat(3000)}the last line`);
  const told = await failedOnce(context, { chromeLog: path.join(io, "chrome.log") });
  assert.ok(told.includes(`; the end of its log:\n${"x".repeat(1987)}the last line`), told);
  assert.equal(told.includes("x".repeat(1988)), false, "only its last 2000 characters");
});

test("a browser log the sandbox made a link to one of this server's files tells nothing from that file", async (context) => {
  const io = await tempFolder(context, "mb-chrome-log-");
  const outside = await tempFolder(context, "mb-chrome-outside-");
  await writeFile(path.join(outside, ".env"), "MERCBOT_SESSION_SECRET=the-servers-own\n");
  await symlink(path.join(outside, ".env"), path.join(io, "chrome.log"));
  const told = await failedOnce(context, { chromeLog: path.join(io, "chrome.log") });
  assert.equal(told.includes("the-servers-own"), false, told);
});

test("a browser log the sandbox made a pipe is never waited on", { timeout: 10_000 }, async (context) => {
  const io = await tempFolder(context, "mb-chrome-log-");
  assert.equal(spawnSync("mkfifo", [path.join(io, "chrome.log")]).status, 0);
  const told = await failedOnce(context, { chromeLog: path.join(io, "chrome.log") });
  assert.equal(told.includes("the end of its log"), false, told);
});

test("a second try's clearing of the service workers never removes a folder a link in the profile leads to", async (context) => {
  const profile = await tempFolder(context, "mb-profile-");
  const outside = await tempFolder(context, "mb-profile-outside-");
  await mkdir(path.join(outside, "Service Worker"));
  await writeFile(path.join(outside, "Service Worker", "kept"), "this server's own");
  await symlink(outside, path.join(profile, "Default"));
  await failedOnce(context, { profile, extension: true });
  assert.deepEqual(await readdir(path.join(outside, "Service Worker")), ["kept"]);
});

test("a second try after an extension that never answered starts with the profile's service workers cleared", async (context) => {
  const profile = await tempFolder(context, "mb-profile-");
  await mkdir(path.join(profile, "Default", "Service Worker", "Database"), { recursive: true });
  await writeFile(path.join(profile, "Default", "Preferences"), "{}");
  await failedOnce(context, { profile, extension: true });
  assert.deepEqual(await readdir(path.join(profile, "Default")), ["Preferences"]);
});
