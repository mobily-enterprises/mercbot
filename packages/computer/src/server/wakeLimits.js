import { constants } from "node:fs";
import { open, rm } from "node:fs/promises";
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

// How much of the end of a browser's log is told (tellChromeLog).
const LOG_END = 2000;
// The log and the profile are the computer's sandbox's to change (D-47): a link left there is never followed, nor is a
// pipe waited on.
const NO_LINK = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** A step of a wake that can be tried again on a fresh desktop; `extension`: Stagehand's extension never answered. */
export const retryable = (error, extension = false) =>
  Object.assign(error instanceof Error ? error : new Error(String(error)), { retry: true, extension });

/**
 * A start's failure in a person's own words, which the computer's screen shows its people as they are (computerStarts.js
 * startRecorded): any other failure is told there only as the computer not starting, and its words go to the log.
 */
export const toldPeople = (message) => Object.assign(new Error(message), { toldPeople: true });

/**
 * `promise`, or the wake's own failure once `ms` have passed: "The bot's browser didn't answer (<what>)." The step
 * itself may still finish later; the teardown that follows closes what it opened.
 */
export function within(promise, ms, what) {
  let timer = null;
  const limit = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(retryable(toldPeople(`The bot's browser didn't answer (${what}).`))), Math.max(0, ms));
  });
  promise.catch(() => {});
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * The last `LOG_END` bytes of the file at `file`, when it's a file there: never through a link the sandbox left in its
 * place (to one of this server's own files, such as its settings), nor from a pipe, which would never end; "" otherwise.
 */
async function endOfFile(file) {
  const handle = await open(file, NO_LINK).catch(() => null);
  if (!handle) return "";
  try {
    const { size, isFile } = await handle.stat().then((stat) => ({ size: stat.size, isFile: stat.isFile() }));
    if (!isFile) return "";
    const length = Math.min(size, LOG_END);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch {
    return "";
  } finally {
    await handle.close();
  }
}

/**
 * A folder of the computer's profile, `profile/<name>`, removed: through the profile's own handle and only when
 * `name`'s first folder is a folder there, never through a link the sandbox left in its place.
 */
async function removeInProfile(profile, name) {
  const [first, ...rest] = name.split(path.sep);
  const folder = await open(path.join(profile, first), NO_LINK | constants.O_DIRECTORY).catch(() => null);
  if (!folder) return;
  try {
    await rm(path.join(`/proc/self/fd/${folder.fd}`, ...rest), { recursive: true, force: true });
  } finally {
    await folder.close();
  }
}

/**
 * The end of a computer's browser log (`chromeLog`) and what its sandbox said starting it (`chromeSaid`), told with what
 * happened, before the sandbox goes with them.
 */
async function tellChromeLog(computer, what) {
  const said = computer.chromeLog ? await endOfFile(computer.chromeLog) : "";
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
    if (error.extension && profile) await removeInProfile(profile, SERVICE_WORKERS).catch(() => {});
    await launch(computer, until).catch(async (again) => {
      await tellChromeLog(computer, `didn't start again (${again.message})`);
      throw again;
    });
  }
}
