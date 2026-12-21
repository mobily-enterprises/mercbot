import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startDesktopSandbox } from "../../packages/computer/src/server/desktopSandbox.js";
import { OPEN_CHECKED } from "../../packages/computer/src/server/openApps.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A chat's computer has the chat's folder as its home (D-25): the browser's downloads land in /files/chat/Downloads.
// Its programs' own state (Chrome's certificate store, its crash reporter's settings, sound settings) is the computer's,
// never the chat's: the chat's folder is the home's files, kept wherever the home keeps them, Google Drive included,
// where Drive shows every file. The office apps alone keep theirs in the chat's .apps folder (their settings and recovery
// copies, D-181). A program finds its state folders by the XDG base directories, each `$HOME/<default>` when unset.

/** Where a program given `env` keeps its settings, data, state and cache, by the XDG rules. */
const stateFolders = (env) => ({
  config: env.XDG_CONFIG_HOME || `${env.HOME}/.config`,
  data: env.XDG_DATA_HOME || `${env.HOME}/.local/share`,
  state: env.XDG_STATE_HOME || `${env.HOME}/.local/state`,
  cache: env.XDG_CACHE_HOME || `${env.HOME}/.cache`
});

/**
 * The environment every program on a chat's computer runs with: the desktop sandbox's, as `runsc exec` gives each program
 * started in it (the browser, the office apps), read from the sandbox's bundle. runsc is a stand-in that starts nothing.
 */
async function chatDesktopEnv(context) {
  const dir = await tempFolder(context, "mb-desktop-state-");
  const folders = { chat: path.join(dir, "chat"), shared: path.join(dir, "shared") };
  const profile = path.join(dir, "profile");
  await Promise.all([folders.chat, folders.shared, profile].map((folder) => mkdir(folder)));
  const runsc = path.join(dir, "runsc");
  await writeFile(runsc, "#!/bin/sh\nexit 0\n");
  await chmod(runsc, 0o755);
  const env = { PATH: process.env.PATH, MERCBOT_RUNSC: runsc, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), MERCBOT_TOOLBOX_DIR: path.join(dir, "no-toolbox") };
  const box = await startDesktopSandbox({ runtimeEnv: env, computerId: "state", display: 99, profile, folders, timeZone: "UTC" });
  // The bundle is in the sandbox's own folder, beside the browser's program; it goes when the sandbox stops.
  const spec = JSON.parse(await readFile(path.join(path.dirname(box.chrome), "config.json"), "utf8"));
  await box.stop();
  return Object.fromEntries(spec.process.env.map((entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]));
}

test("a chat's computer keeps its programs' own state in its sandbox, never in the chat's files, which stay its home", async (context) => {
  const env = await chatDesktopEnv(context);

  assert.equal(env.HOME, "/files/chat");
  assert.deepEqual(stateFolders(env), { config: "/tmp/.config", data: "/tmp/.local/share", state: "/tmp/.local/state", cache: "/tmp/.cache" });
});

test("an office app on a chat's computer keeps its settings and recovery copies in the chat's .apps folder", async (context) => {
  const env = await chatDesktopEnv(context);
  const dir = await tempFolder(context, "mb-desktop-app-state-");
  const app = path.join(dir, "app");
  await writeFile(app, `#!/bin/sh\nprintf '%s|%s|%s|%s|%s' "$HOME" "\${XDG_CONFIG_HOME-}" "\${XDG_DATA_HOME-}" "\${XDG_STATE_HOME-}" "\${XDG_CACHE_HOME-}" > ${dir}/ran\n`);
  await chmod(app, 0o755);

  // Started from the dock, as the desktop starts it: the desktop's check, in the desktop's environment.
  const ran = spawnSync("/bin/sh", ["-c", OPEN_CHECKED, "open", app], { cwd: dir, env, encoding: "utf8" });

  assert.deepEqual({ code: ran.status, said: ran.stderr }, { code: 0, said: "" });
  const [home, config, data, state, cache] = (await readFile(path.join(dir, "ran"), "utf8")).split("|");
  assert.deepEqual(stateFolders({ HOME: home, XDG_CONFIG_HOME: config, XDG_DATA_HOME: data, XDG_STATE_HOME: state, XDG_CACHE_HOME: cache }), {
    config: "/files/chat/.apps", data: "/files/chat/.apps/.local/share", state: "/files/chat/.apps/.local/state", cache: "/tmp/.cache"
  });
});
