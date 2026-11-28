import { readFile, rm } from "node:fs/promises";
import path from "node:path";

// A wake ends, started or failed, well inside the 3 minutes the server that asked for it waits (computers.js
// FORWARD_MS): a stuck step never holds the computer "waking" past that, nor the wakes queued behind it. Each step after
// Chrome answers has its own limit, all within the wake's; a first try that fails (a Chrome that stops at once on a server
// just started, an extension that never answers) is tried once more on a fresh desktop, while enough time is left.
export const WAKE_MS = 150000;
export const BROWSER_START_MS = 60000;
export const STEP_MS = { connect: 40000, stagehand: 30000, puppeteer: 20000, tabs: 20000 };
const RETRY_MIN_MS = 60000;
// Where Chrome keeps its service workers' registrations: cleared before a second try whose extension never answered,
// Chrome registers the extension's worker again as it starts (a website's are made again on its next visit).
const SERVICE_WORKERS = path.join("Default", "Service Worker");

/** A step of a wake that can be tried again on a fresh desktop; `extension`: Stagehand's extension never answered. */
export const retryable = (error, extension = false) =>
  Object.assign(error instanceof Error ? error : new Error(String(error)), { retry: true, extension });

/**
 * `promise`, or the wake's own failure once `ms` have passed: "The bot's browser didn't answer (<what>)." The step
 * itself may still finish later; the teardown that follows closes what it opened.
 */
export function within(promise, ms, what) {
  let timer = null;
  const limit = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(retryable(new Error(`The bot's browser didn't answer (${what}).`))), Math.max(0, ms));
  });
  promise.catch(() => {});
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * The end of a computer's browser log (`chromeLog`) and what its sandbox said starting it (`chromeSaid`), told with what
 * happened, before the sandbox goes with them.
 */
async function tellChromeLog(computer, what) {
  const said = computer.chromeLog ? (await readFile(computer.chromeLog, "utf8").catch(() => "")).slice(-2000) : "";
  const sandbox = String(computer.chromeSaid || "").trim();
  if (said || sandbox) {
    console.warn(`Bot ${computer.computerId}'s browser ${what}; the end of its log:\n${said}${sandbox ? `\nIts sandbox said:\n${sandbox}` : ""}`);
  }
}

/**
 * A computer's `launch` (until `until`), tried once more on a fresh desktop after `teardown` when its first try failed in
 * a way a second may not, while enough time is left; a second try after an extension that never answered starts with
 * Chrome's service-worker registrations cleared. Each failed try's browser log is told first.
 */
export async function launchWithRetry(computer, until, { launch, teardown }) {
  try {
    await launch(computer, until);
  } catch (error) {
    await tellChromeLog(computer, `didn't start (${error.message})`);
    if (!error.retry || until - Date.now() < RETRY_MIN_MS) throw error;
    console.warn(`Computer ${computer.computerId} didn't start (${error.message}); trying once more on a fresh desktop.`);
    const profile = computer.profile;
    await teardown(computer);
    if (error.extension && profile) await rm(path.join(profile, SERVICE_WORKERS), { recursive: true, force: true }).catch(() => {});
    await launch(computer, until).catch(async (again) => {
      await tellChromeLog(computer, `didn't start again (${again.message})`);
      throw again;
    });
  }
}
