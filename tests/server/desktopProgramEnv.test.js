import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createBrowserState } from "../../packages/computer/src/server/browserState.js";
import { createComputerManager } from "../../packages/computer/src/server/computerManager.js";
import { program } from "../../packages/computer/src/server/desktop.js";
import { startDesktopSandbox } from "../../packages/computer/src/server/desktopSandbox.js";
import { openOnScreen } from "../../packages/computer/src/server/helperProcess.js";
import { openAppsIn } from "../../packages/computer/src/server/openApps.js";
import { BASICS, SECRETS, envIn, useProcessEnv } from "../support/programEnv.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// The programs a bot's computer starts on this server (Xvfb, x11vnc, openbox, hsetroot, tint2, Chrome's sandbox, the
// windows opened on its screen, gVisor's runsc and tar for the saved browser) get the machine's basics and what each
// needs, never the server's whole environment, where its secrets are: a program on the desktop, or one it starts,
// can't read them. Each stand-in below writes the environment it was started with exactly as it got it
// (/proc/<pid>/environ) and, for Xvfb, x11vnc and tar, then runs the real program.

const XVFB = process.env.MERCBOT_XVFB || program(process.env, "Xvfb");
const X11VNC = process.env.MERCBOT_X11VNC || program(process.env, "x11vnc");
const TAR = (process.env.PATH || "").split(":").map((dir) => path.join(dir, "tar")).find((file) => existsSync(file));

/** A stand-in for `name` in `folder` that keeps its environment and arguments in `seen`, then runs `real` if given. */
async function recorder(folder, name, seen, { real = null, prints = "" } = {}) {
  const file = path.join(folder, name);
  await writeFile(file, `#!/bin/sh
cat /proc/$$/environ > '${seen}/${name}.env'
printf '%s\\n' "$@" > '${seen}/${name}.args'
${prints ? `printf '%s' '${prints}'\n` : ""}${real ? `exec '${real}' "$@"` : "exit 0"}
`);
  await chmod(file, 0o755);
  return file;
}

/** The environment a stand-in was started with, by name. */
const envOf = (seen, name) => envIn(path.join(seen, `${name}.env`));

test("a computer's display, screen sharing, window manager, wallpaper, bars and browser are given none of the server's secrets", {
  skip: XVFB && X11VNC ? false : "Xvfb or x11vnc isn't installed here: covered by `npm test` on a machine with them (`sudo apt-get install xvfb x11vnc openbox`, README)"
}, async (context) => {
  const dir = await tempFolder(context, "mb-program-env-");
  const seen = path.join(dir, "seen");
  const tools = path.join(dir, "tools");
  const desktopBin = path.join(tools, "desktop", "usr", "bin");
  await mkdir(seen);
  await mkdir(desktopBin, { recursive: true });
  const env = {
    ...BASICS,
    ...SECRETS,
    MERCBOT_XVFB: await recorder(dir, "Xvfb", seen, { real: XVFB }),
    MERCBOT_X11VNC: await recorder(dir, "x11vnc", seen, { real: X11VNC }),
    MERCBOT_OPENBOX: await recorder(dir, "openbox", seen),
    MERCBOT_TOOLS_DIR: tools
  };
  await recorder(desktopBin, "hsetroot", seen);
  await recorder(desktopBin, "tint2", seen);
  const chrome = await recorder(dir, "chrome", seen);
  useProcessEnv(context, env);
  context.mock.method(console, "warn", () => {});
  const manager = createComputerManager({
    env,
    dataDir: dir,
    changed: () => {},
    store: async () => "",
    state: { restore: async () => ({ cookies: [], url: "", apps: [] }), save: async () => {} },
    apps: { launchers: async () => [], closed: async () => {}, command: async () => [], openNow: async () => [], openAgain: () => null },
    // The sandbox's browser program: a stand-in that ends at once, so the wake stops once every program has started. Its
    // home's time zone is the desktop's (D-310).
    browser: async () => ({ program: chrome, debugPort: 9222, cdpSocket: path.join(dir, "cdp.sock"), timeZone: "Europe/Rome" }),
    cdp: { route: () => ({ browserUrl: async () => "", close: () => {} }) },
    coding: { stop: async () => {}, running: () => false },
    withTime: (_computerId, start) => start(),
    noted: () => {}
  });
  context.after(() => manager.shutdown());

  await assert.rejects(manager.wake("9"), { message: "The bot's browser didn't start." });

  const DISPLAY = (await readFile(path.join(seen, "Xvfb.args"), "utf8")).split("\n")[0];
  assert.match(DISPLAY, /^:\d+$/u);
  const desktop = path.join(dir, "computers", "desktop-9");
  const onDesktop = { ...BASICS, TZ: "Europe/Rome", DISPLAY, XDG_DATA_HOME: path.join(desktop, "share"), XDG_CONFIG_HOME: path.join(desktop, "config") };
  assert.deepEqual(await envOf(seen, "Xvfb"), { ...BASICS, DISPLAY });
  assert.deepEqual(await envOf(seen, "x11vnc"), { ...BASICS, DISPLAY });
  assert.deepEqual(await envOf(seen, "openbox"), onDesktop);
  assert.deepEqual(await envOf(seen, "hsetroot"), onDesktop);
  assert.deepEqual(await envOf(seen, "tint2"), onDesktop);
  assert.deepEqual(await envOf(seen, "chrome"), { ...BASICS, DISPLAY });
});

test("a window opened on a computer's screen is given none of the server's secrets", async (context) => {
  const dir = await tempFolder(context, "mb-window-env-");
  const window = await recorder(dir, "window", dir);
  useProcessEnv(context, { ...BASICS, ...SECRETS, MERCBOT_TOOLS_DIR: path.join(dir, "tools") });

  await openOnScreen({ computerId: "3" }, [window, "--title", "Terminal"]);

  assert.deepEqual(await envOf(dir, "window"), BASICS);
});

test("gVisor's runsc, starting, listing, freezing, thawing and removing a computer's desktop sandbox, is given none of the server's secrets", async (context) => {
  const dir = await tempFolder(context, "mb-runsc-env-");
  const seen = path.join(dir, "seen");
  const scratch = path.join(dir, "tmp");
  const profile = path.join(dir, "profile");
  await Promise.all([mkdir(seen), mkdir(scratch), mkdir(profile)]);
  // One stand-in for every runsc command, keeping each one's environment by its command; `exec` lists no open apps.
  const runsc = path.join(dir, "runsc");
  await writeFile(runsc, `#!/bin/sh
for arg do case "$arg" in run|exec|pause|resume|delete) verb="$arg"; break ;; esac; done
cat /proc/$$/environ > '${seen}/runsc-'"$verb"'.env'
[ "$verb" = exec ] && printf '[]'
exit 0
`);
  await chmod(runsc, 0o755);
  const basics = { ...BASICS, TMPDIR: scratch };
  const env = { ...basics, ...SECRETS, MERCBOT_RUNSC: runsc, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), MERCBOT_TOOLBOX_DIR: path.join(dir, "no-toolbox") };
  useProcessEnv(context, env);

  const box = await startDesktopSandbox({ runtimeEnv: env, computerId: "env", display: 99, profile, folders: null });
  assert.deepEqual(await openAppsIn(box), []);
  await box.freeze();
  await box.thaw();
  await box.stop();

  for (const verb of ["run", "exec", "pause", "resume", "delete"]) {
    assert.deepEqual(await envOf(seen, `runsc-${verb}`), basics, `runsc ${verb}`);
  }
});

test("tar, saving and bringing back a computer's browser, is given none of the server's secrets", { skip: TAR ? false : "tar isn't installed here: covered by `npm test` on a machine with tar, as every Mercbot server has" }, async (context) => {
  const dir = await tempFolder(context, "mb-tar-env-");
  const seen = path.join(dir, "seen");
  const bin = path.join(dir, "bin");
  await Promise.all([mkdir(seen), mkdir(bin)]);
  const tar = path.join(bin, "tar");
  await writeFile(tar, `#!/bin/sh
cat /proc/$$/environ > '${seen}/tar'"$1"'.env'
exec '${TAR}' "$@"
`);
  await chmod(tar, 0o755);
  const basics = { ...BASICS, PATH: `${bin}:${BASICS.PATH}` };
  const env = { ...basics, ...SECRETS };
  useProcessEnv(context, env);
  const [volume, machineA, machineB] = await Promise.all(["volume", "a", "b"].map((name) => mkdtemp(path.join(dir, `${name}-`))));
  let row = null;
  const state = createBrowserState({
    records: {
      saveBrowser: async (_computerId, changes) => {
        const before = row;
        row = { ...row, ...changes };
        return { before, saved: row };
      },
      savedBrowser: async () => row
    },
    env,
    folderOf: async () => volume,
    settle: async () => {},
    sealed: sealedValuesFor(env)
  });
  await mkdir(path.join(machineA, "Default"));
  await writeFile(path.join(machineA, "Default", "Preferences"), "{\"profile\":{\"name\":\"Bot 14\"}}");

  await state.save("14", machineA);
  await state.restore("14", machineB);

  assert.equal(await readFile(path.join(machineB, "Default", "Preferences"), "utf8"), "{\"profile\":{\"name\":\"Bot 14\"}}");
  assert.deepEqual(await envOf(seen, "tar-cf"), basics, "tar saving the profile");
  assert.deepEqual(await envOf(seen, "tar-xf"), basics, "tar bringing it back");
});
