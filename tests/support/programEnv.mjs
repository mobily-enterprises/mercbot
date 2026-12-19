// What the tests of the programs Mercbot starts on its server share (desktopProgramEnv.test.js, filesProgramEnv.test.js):
// the environment each program is given, the server's secrets beside it, and reading back the environment a stand-in
// program was started with. The server's own process holds its secrets, so each test makes this process's environment
// the server's, and gives it back when it ends.
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// The home, temporary and runtime folders the programs are given: a folder of this test file's own (each file runs in a
// process of its own), so what a started program writes there meets no other file's or run's, removed as the file ends.
const OWN = mkdtempSync(path.join(os.tmpdir(), "mb-program-env-"));
process.once("exit", () => rmSync(OWN, { recursive: true, force: true }));

/**
 * What every program is given: the machine's basics, locale, temporary folders and where the time zones, fonts and
 * Mesa's EGL are.
 */
export const BASICS = Object.freeze({
  PATH: process.env.PATH,
  HOME: OWN,
  LANG: "C.UTF-8",
  LC_ALL: "C.UTF-8",
  LC_CTYPE: "C.UTF-8",
  TZ: "Australia/Perth",
  TZDIR: path.join(OWN, "zoneinfo"),
  TMPDIR: OWN,
  XDG_RUNTIME_DIR: path.join(OWN, "runtime"),
  FONTCONFIG_FILE: "/etc/fonts/fonts.conf",
  __EGL_VENDOR_LIBRARY_FILENAMES: "/usr/share/glvnd/egl_vendor.d/50_mesa.json"
});

/** Settings shaped like the server's secrets, and its own settings, which no program it starts is given. */
export const SECRETS = Object.freeze({
  AUTH_LOCAL_SESSION_SECRET: "x",
  MERCBOT_VAULT_KEY: Buffer.alloc(32, 7).toString("base64"),
  OPENAI_API_KEY: "z",
  AI_PREMIUM_API_KEY: "premium-key",
  DB_PASSWORD: "database-password",
  MERCBOT_DATA_DIR: "/srv/mercbot-data"
});

/** This process's environment is `values` for the test, as the server's own process holds its secrets. */
export function useProcessEnv(context, values) {
  const before = { ...process.env };
  const replace = (next) => {
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, next);
  };
  replace(values);
  context.after(() => replace(before));
}

/** The environment a stand-in kept in `file` (its /proc/<pid>/environ), exactly as it was started with it. */
export async function envIn(file) {
  const text = await readFile(file, "utf8");
  return Object.fromEntries(text.split("\0").filter(Boolean).map((entry) => {
    const at = entry.indexOf("=");
    return [entry.slice(0, at), entry.slice(at + 1)];
  }));
}
