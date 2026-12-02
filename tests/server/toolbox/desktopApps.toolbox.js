import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { xvfbArgs } from "../../../packages/computer/src/server/computerManager.js";
import { program } from "../../../packages/computer/src/server/desktop.js";
import { startDesktopSandbox } from "../../../packages/computer/src/server/desktopSandbox.js";
import { craftCommand, openAppsIn, reopenCommand } from "../../../packages/computer/src/server/openApps.js";
import { toolboxSkip } from "../../support/toolbox.mjs";
import { testServerEnv } from "../../support/testEnv.mjs";

// D-181 with real gVisor and the real office apps: what a computer's desktop has open is read from its sandbox, each app
// with the file it opened (none for one opened from the dock), oldest first, and each opens again in a new sandbox, as a
// wake starts one. Needs gVisor, the toolbox and the apps (scripts/install-tools.sh), and Xvfb for the apps' windows.
const XVFB = process.env.MERCBOT_XVFB || program(process.env, "Xvfb");
const SKIP = toolboxSkip(["gvisor", "apps"]) || (XVFB ? false : "Xvfb isn't installed");

/** A display of the test's own on Xvfb, stopped after it. */
async function display(context) {
  let number = 0;
  for (let tries = 0; tries < 50 && !number; tries += 1) {
    const candidate = 300 + Math.floor(Math.random() * 150);
    if (!existsSync(`/tmp/.X11-unix/X${candidate}`) && !existsSync(`/tmp/.X${candidate}-lock`)) number = candidate;
  }
  const xvfb = spawn(XVFB, xvfbArgs(number), { stdio: "ignore" });
  context.after(() => xvfb.kill("SIGTERM"));
  for (const deadline = Date.now() + 10000; !existsSync(`/tmp/.X11-unix/X${number}`);) {
    if (Date.now() > deadline || xvfb.exitCode !== null) throw new Error("Xvfb didn't start.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return number;
}

/** `box`'s open apps once there are `count` (each app takes a moment to start), or as they are after 30 seconds. */
async function openApps(box, count) {
  for (const deadline = Date.now() + 30000; ;) {
    const open = await openAppsIn(box);
    if (open.length >= count || Date.now() > deadline) return open;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

const byApp = (apps) => apps.toSorted((a, b) => a.app.localeCompare(b.app));

test("the office apps open on a computer's desktop are read with their files, and open again in a new sandbox", { skip: SKIP }, async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-desktop-apps-"));
  const shown = [];
  const boxes = [];
  context.after(async () => {
    for (const child of shown) if (child.exitCode === null) child.kill("SIGTERM");
    for (const box of boxes) await box.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const folders = { chat: path.join(dir, "chat"), shared: path.join(dir, "shared") };
  const profile = path.join(dir, "profile");
  await Promise.all([folders.chat, folders.shared, profile].map((folder) => mkdir(folder)));
  await writeFile(path.join(folders.chat, "budget.csv"), "item,cost\nshampoo,12\ntowels,30\n");
  await writeFile(path.join(folders.chat, "notes.md"), "# Notes\n\nThe bot's notes.\n");
  const screen = await display(context);
  const start = async () => {
    const box = await startDesktopSandbox({ runtimeEnv: testServerEnv(), computerId: "apps", display: screen, profile, folders });
    boxes.push(box);
    return box;
  };
  const show = (argv) => shown.push(spawn(argv[0], argv.slice(1), { stdio: "ignore" }));

  // The person opens the budget, then the notes, from the viewer, and DeckCraft from the dock, with no file.
  const first = await start();
  const left = [{ app: "sheet", file: "/files/chat/budget.csv" }, { app: "word", file: "/files/chat/notes.md" }, { app: "slides", file: "" }];
  for (const [count, { app, file }] of left.entries()) {
    show(craftCommand(first, app, file));
    await openApps(first, count + 1);
  }
  assert.deepEqual(await openAppsIn(first), left, "each app with its file, oldest first");

  // Asleep, its sandbox goes with every app; woken, a new sandbox opens each again.
  await first.stop();
  const second = await start();
  for (const kept of left) show(reopenCommand(second, kept));
  assert.deepEqual(byApp(await openApps(second, left.length)), byApp(left));
});
