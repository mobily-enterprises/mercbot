// What both sides of the shared agent cases (D-48, scripts/agent-evals-ours.mjs and scripts/agent-evals-dsh.mjs) give
// the programs a case runs: the outside agent, a case's setup and its judge (which runs the files the agent wrote).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * What a program a case runs gets of this process's environment: only what running needs, never the developer's own
 * settings, where the database's password and every other key live; `extra` on top (the agent's one model key).
 * @param {Record<string, string>} [extra]
 */
export const caseEnv = (extra = {}) => ({ PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8", ...extra });

/**
 * Runs the case in `dir`'s setup.py, when it has one, on the folder the agent works in and the judge's hidden folder.
 * @param {string} dir the case's folder
 * @param {string} folder
 * @param {string} judgeDir
 */
export function runCaseSetup(dir, folder, judgeDir) {
  const setup = path.join(dir, "setup.py");
  if (existsSync(setup)) spawnSync("python3", [setup, folder, judgeDir], { stdio: "inherit", env: caseEnv() });
}
