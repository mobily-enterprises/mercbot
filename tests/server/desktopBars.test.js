import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startDesktop } from "../../packages/computer/src/server/desktop.js";
import { moduleClock } from "../support/moduleClock.mjs";
import { within, withinOrFail } from "../support/within.mjs";

// Where a system keeps its time zones (tzdata), which the desktop's programs are told when the server names none.
const SYSTEM_ZONES = "/usr/share/zoneinfo";

// A computer's desktop (desktop.js startDesktop): its two bars (tint2) copy the wallpaper to look through it, so they
// start once hsetroot has set it and ended; one that hangs holds them up 5 seconds at most. The programs are stand-ins:
// hsetroot says it started and sets the wallpaper once the test opens its gate (a file it looks for), and each bar says
// whether the wallpaper was set as it started. The desktop's own timers run on a clock the test moves.

/** A stand-in program at `file` running `script`. */
async function standIn(file, script) {
  await writeFile(file, `#!/bin/sh\n${script}\n`);
  await chmod(file, 0o755);
}

/** Resolves once `file` exists: a program the test started has got that far. Fails, naming it, if it never does. */
async function until(file) {
  let waiting = true;
  const appeared = (async () => {
    while (waiting && !existsSync(file)) await new Promise((resolve) => setTimeout(resolve, 10));
  })();
  try {
    // Within half the test's own limit, so the reason is this one, never the runner's timeout.
    await withinOrFail(appeared, `${path.basename(file)} being written by its stand-in`, 5_000);
  } finally {
    waiting = false;
  }
}

/**
 * A desktop's programs in a folder of the test's own: openbox, hsetroot behind a gate, and the bars. When the test ends,
 * a hsetroot still waiting is stopped, then the folder goes.
 */
async function desktopPrograms(context) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-desktop-bars-"));
  const bin = path.join(dir, "tools", "desktop", "usr", "bin");
  const seen = {
    started: path.join(dir, "hsetroot-started"), set: path.join(dir, "wallpaper-set"), bars: path.join(dir, "bars"), gate: path.join(dir, "gate"),
    pid: path.join(dir, "hsetroot-pid"), zones: path.join(dir, "zones"), zoneFolders: path.join(dir, "zone-folders")
  };
  context.after(async () => {
    const pid = Number(await readFile(seen.pid, "utf8").catch(() => ""));
    if (pid) try { process.kill(pid, "SIGKILL"); } catch { /* it had ended */ }
    await rm(dir, { recursive: true, force: true });
  });
  await mkdir(bin, { recursive: true });
  await standIn(path.join(dir, "openbox"), "exit 0");
  await standIn(path.join(bin, "hsetroot"), `echo $$ > '${seen.pid}'\n: > '${seen.started}'\nwhile [ ! -e '${seen.gate}' ]; do sleep 0.01; done\n: > '${seen.set}'`);
  await standIn(
    path.join(bin, "tint2"),
    `if [ -e '${seen.set}' ]; then echo "$2 after the wallpaper"; else echo "$2 before the wallpaper"; fi >> '${seen.bars}'\n` +
      `echo "$2 $TZ" >> '${seen.zones}'\n` +
      `echo "$2 $TZDIR" >> '${seen.zoneFolders}'`
  );
  const env = { PATH: process.env.PATH, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), MERCBOT_OPENBOX: path.join(dir, "openbox") };
  const started = (children) => Promise.all(children.map((child) => new Promise((resolve) => (child.exitCode === null ? child.once("exit", resolve) : resolve()))));
  const lines = async (file) => (await readFile(file, "utf8")).split("\n").filter(Boolean).map((line) => line.replace(dir, "")).toSorted();
  const bars = () => lines(seen.bars);
  /** Each bar's time zone, its clock's (`TZ`), as it started. */
  const zones = () => lines(seen.zones);
  /** Where each bar was told the time zones are (`TZDIR`), as it started. */
  const zoneFolders = () => lines(seen.zoneFolders);
  return { dir, seen, env, started, bars, zones, zoneFolders };
}

test("a desktop's bars start once hsetroot has set the wallpaper, however long it takes within its 5 seconds", async (context) => {
  const { dir, seen, env, started, bars } = await desktopPrograms(context);
  const clock = moduleClock(context, "computer/src/server/desktop.js");
  const starting = startDesktop({ dir: path.join(dir, "desktop"), display: 99, env, launchers: [] });
  await until(seen.started);
  await clock.advance(4_999);
  await writeFile(seen.gate, "");
  await started(await starting);
  assert.deepEqual(await bars(), ["/desktop/dock.tint2rc after the wallpaper", "/desktop/top.tint2rc after the wallpaper"]);
});

test("a desktop's bars start after 5 seconds when hsetroot hasn't ended by then", async (context) => {
  const { dir, seen, env, started, bars } = await desktopPrograms(context);
  const clock = moduleClock(context, "computer/src/server/desktop.js");
  const starting = startDesktop({ dir: path.join(dir, "desktop"), display: 99, env, launchers: [] });
  await until(seen.started);
  await clock.advance(5_000);
  const children = await within(starting, 10_000, null);
  assert.notEqual(children, null, "the desktop started, its bars with it");
  await started(children);
  assert.deepEqual(await bars(), ["/desktop/dock.tint2rc before the wallpaper", "/desktop/top.tint2rc before the wallpaper"]);
});

// The person, 18 Dec: the top bar's clock showed the server's time while the home is in another zone. The bars run
// outside the computer's sandbox, so they get its home's zone themselves (D-310).
test("a desktop's bars, the top bar's clock with them, run in the home's time zone", async (context) => {
  const { dir, seen, env, started, zones } = await desktopPrograms(context);
  await writeFile(seen.gate, "");
  await started(await startDesktop({ dir: path.join(dir, "desktop"), display: 99, env, launchers: [], timeZone: "Pacific/Auckland" }));
  assert.deepEqual(await zones(), ["/desktop/dock.tint2rc Pacific/Auckland", "/desktop/top.tint2rc Pacific/Auckland"]);
});

test("a desktop's bars run on UTC for a home whose time zone isn't one", async (context) => {
  const { dir, seen, env, started, zones } = await desktopPrograms(context);
  await writeFile(seen.gate, "");
  await started(await startDesktop({ dir: path.join(dir, "desktop"), display: 99, env, launchers: [], timeZone: "Mars/Olympus" }));
  assert.deepEqual(await zones(), ["/desktop/dock.tint2rc UTC", "/desktop/top.tint2rc UTC"]);
});

// The person, 19 Dec: after that fix the top bar's clock still showed UTC on a host whose programs come from a Nix store.
// The store's glibc looks for time zones only in its own store folder, which has none, so the bars got the home's zone
// and couldn't read it. They're told where the zones are: the server's TZDIR, else the system's own folder.
test("a desktop's bars are told where the server's time zones are, so their clock can read the home's", async (context) => {
  const { dir, seen, env, started, zoneFolders } = await desktopPrograms(context);
  await writeFile(seen.gate, "");
  const zoneinfo = "/nix/store/tzdata/share/zoneinfo";
  await started(await startDesktop({ dir: path.join(dir, "desktop"), display: 99, env: { ...env, TZDIR: zoneinfo }, launchers: [], timeZone: "Australia/Perth" }));
  assert.deepEqual(await zoneFolders(), [`/desktop/dock.tint2rc ${zoneinfo}`, `/desktop/top.tint2rc ${zoneinfo}`]);
});

test("without a TZDIR, a desktop's bars are told the system's time zones, where the machine keeps them", {
  skip: existsSync(SYSTEM_ZONES) ? false : `${SYSTEM_ZONES} isn't on this machine: covered by \`npm test\` on one that has it, as every Mercbot server does`
}, async (context) => {
  const { dir, seen, env, started, zoneFolders } = await desktopPrograms(context);
  await writeFile(seen.gate, "");
  await started(await startDesktop({ dir: path.join(dir, "desktop"), display: 99, env, launchers: [], timeZone: "Australia/Perth" }));
  assert.deepEqual(await zoneFolders(), [`/desktop/dock.tint2rc ${SYSTEM_ZONES}`, `/desktop/top.tint2rc ${SYSTEM_ZONES}`]);
});
