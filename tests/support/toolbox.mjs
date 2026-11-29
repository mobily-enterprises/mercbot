import { existsSync } from "node:fs";
import path from "node:path";
import { shellAvailable, toolboxRoot, toolsDir } from "../../packages/files/src/server/gvisor.js";
import { APPS } from "../../packages/files/src/server/officeApps.js";

// The bots' toolbox on this machine, as scripts/install-tools.sh installs it into MERCBOT_TOOLS_DIR (default .tools):
// gVisor and the toolbox its sandboxes run on, rclone, the coding tools and the office apps. The toolbox tests
// (tests/server/toolbox, npm run test:toolbox) need it: each skips only where this machine lacks the part it needs,
// saying which (toolboxSkip), and their run says plainly, before and after its files, whether the toolbox is here and
// what it lacks (toolboxRun.mjs), so a whole run never passes them over quietly. Each part is found as the server
// finds it (gvisor.js, remoteMounts.js, codingSandbox.js, officeApps.js).
export const TOOLBOX_PARTS = Object.freeze({
  gvisor: { name: "gVisor and the toolbox", present: (env) => shellAvailable(env) },
  rclone: { name: "rclone", present: (env) => existsSync(rclonePath(env)) },
  coding: { name: "the coding tools", present: (env) => existsSync(path.join(toolsDir(env), "coding")) },
  apps: {
    name: "the office apps",
    present: (env) => Object.values(APPS).every((app) => existsSync(path.join(toolsDir(env), "apps", app.bin, "bin", `${app.bin}-cli`)))
  }
});

/**
 * The toolbox's rclone, where remoteMounts.js finds it first.
 * @param {Record<string, string | undefined>} [env]
 */
export function rclonePath(env = process.env) {
  return path.join(toolsDir(env), "bin", "rclone");
}

/**
 * The names of the parts this machine lacks (TOOLBOX_PARTS' keys), in that order.
 * @param {Record<string, string | undefined>} [env]
 */
export function toolboxLacks(env = process.env) {
  return Object.keys(TOOLBOX_PARTS).filter((key) => !TOOLBOX_PARTS[key].present(env));
}

/**
 * A toolbox test's `skip`: false where this machine has every part in `parts`, else why it doesn't run here.
 * @param {(keyof typeof TOOLBOX_PARTS)[]} parts
 * @param {Record<string, string | undefined>} [env]
 */
export function toolboxSkip(parts, env = process.env) {
  const lacking = parts.filter((key) => !TOOLBOX_PARTS[key].present(env));
  return lacking.length ? `this machine's toolbox lacks ${names(lacking)} (${toolboxPlace(env)}): npm run tools:install` : false;
}

/**
 * One plain sentence on this machine's toolbox, which the toolbox tests' run prints before and after its files.
 * @param {Record<string, string | undefined>} [env]
 */
export function toolboxSentence(env = process.env) {
  const lacking = toolboxLacks(env);
  if (!lacking.length) return `Toolbox tests: the toolbox is here (${toolboxPlace(env)}), so every toolbox test runs.`;
  return `Toolbox tests NOT RUN here: this machine's toolbox lacks ${names(lacking)} (${toolboxPlace(env)}), so the toolbox ` +
    "tests that need them skip. npm run tools:install installs the toolbox (README → Hosting requirements); MERCBOT_TOOLS_DIR names one installed elsewhere.";
}

const names = (keys) => keys.map((key) => TOOLBOX_PARTS[key].name).join(", ");
const toolboxPlace = (env) => `tools ${toolsDir(env)}, toolbox ${toolboxRoot(env)}`;
