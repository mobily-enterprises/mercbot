import { shellAvailable, toolsDir } from "../../packages/files/src/server/gvisor.js";

/**
 * Whether a browser test that needs hosting requirements (README → Hosting requirements: Xvfb, x11vnc, rclone) skips on
 * this machine, and why: false where nothing in `missing` is missing, and false too on a machine set up to run bots'
 * computers (its toolbox has gVisor), as the test machines are, where the test runs and fails naming what's missing,
 * as the Chrome node tests do (chromeComputers.mjs). Elsewhere, the reason it skips, naming what's missing, also said
 * loudly in the run's output. CI installs them (.github/workflows/verify.yml), so there these tests run.
 * A machine that can't have them is the only one that skips.
 * @param {string[]} missing the names of the requirements this machine lacks
 * @param {Record<string, string | undefined>} [env]
 */
export function hostingSkip(missing, env = process.env) {
  if (!missing.length || shellAvailable(env)) return false;
  const reason = `${missing.join(" and ")} ${missing.length > 1 ? "aren't" : "isn't"} installed, on a machine with no bots' ` +
    `toolbox (${toolsDir(env)}): covered where they are (README → Hosting requirements, "Toolbox tests")`;
  console.warn(`SKIPPING: ${reason}`);
  return reason;
}
