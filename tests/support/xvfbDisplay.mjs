// A display of a test's own on Xvfb (the toolbox's desktop tests). Xvfb picks a free display number itself and says
// which (-displayfd), once it is ready for clients: a number the test picked could be taken by another file's Xvfb
// between its look for a free one and Xvfb's start.
import { spawn } from "node:child_process";
import { xvfbArgs } from "../../packages/computer/src/server/computerManager.js";

/** How long Xvfb has to say its display. */
const START_MS = 10_000;

/**
 * Starts `program` (Xvfb) on a free display, with a computer's screen (computerManager.js xvfbArgs), stopped by
 * `owner`'s after; answers its number once Xvfb is ready, or fails if it exits or says none within 10 s.
 * @param {{ after: (work: () => unknown) => void }} owner a test's context, or a cleanupStack
 * @param {string} program
 * @returns {Promise<number>}
 */
export async function xvfbDisplay(owner, program) {
  // Every argument but the display's own (`:<number>`), which -displayfd stands for.
  const xvfb = spawn(program, ["-displayfd", "3", ...xvfbArgs(0).slice(1)], { stdio: ["ignore", "ignore", "pipe", "pipe"] });
  owner.after(() => xvfb.kill("SIGTERM"));
  let said = "";
  let errors = "";
  xvfb.stderr.on("data", (chunk) => (errors = `${errors}${chunk}`.slice(-2000)));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Xvfb didn't say its display within ${START_MS / 1000} s: ${errors.trim()}`)), START_MS);
    xvfb.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    xvfb.once("exit", (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`Xvfb ended (${signal || code}) before it was ready: ${errors.trim()}`));
    });
    xvfb.stdio[3].on("data", (chunk) => {
      said += chunk;
      if (!said.includes("\n")) return;
      clearTimeout(timer);
      xvfb.removeAllListeners("exit");
      resolve(Number(said.trim()));
    });
  });
}
