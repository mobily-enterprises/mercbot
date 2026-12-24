// jskit-test: by-name - runs the bots' real sandboxes (gVisor, rclone, office apps), so only test:toolbox runs it
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { program } from "../../../packages/computer/src/server/desktop.js";
import { startDesktopSandbox } from "../../../packages/computer/src/server/desktopSandbox.js";
import { toolboxSkip } from "../../support/toolbox.mjs";
import { xvfbDisplay } from "../../support/xvfbDisplay.mjs";
import { testServerEnv } from "../../support/testEnv.mjs";

// With real gVisor: a program in one computer's sandbox reaches its own display, and no other computer's on the same
// server (Xvfb asks a program on the same machine for no key, so reaching one is reading its screen and typing on it).
// Needs gVisor and the toolbox (scripts/install-tools.sh), and Xvfb.
const XVFB = process.env.MERCBOT_XVFB || program(process.env, "Xvfb");
const SKIP = toolboxSkip(["gvisor"]) || (XVFB ? false : "Xvfb isn't installed");

// Connects to a display's socket and asks the X server to begin (the X protocol's opening, little-endian, version 11.0,
// no key): "accepted" when it answers yes, else what refused it.
const TRY_DISPLAY = String.raw`
import socket, struct, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(5)
try:
    s.connect(sys.argv[1])
    s.sendall(struct.pack("<cxHHHHxx", b"l", 11, 0, 0, 0))
    print("accepted" if s.recv(1) == b"\x01" else "refused")
except OSError as error:
    print(type(error).__name__)
`;

test("a program in a computer's sandbox reaches its own display and no other computer's", { skip: SKIP }, async (context) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-displays-"));
  let box = null;
  context.after(async () => {
    await box?.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const profile = path.join(dir, "profile");
  await mkdir(profile);
  const own = await xvfbDisplay(context, XVFB);
  const other = await xvfbDisplay(context, XVFB);
  box = await startDesktopSandbox({ runtimeEnv: testServerEnv(), computerId: "displays", display: own, profile, folders: null });
  const tried = (display) => {
    const argv = box.exec(["/usr/bin/python3", "-c", TRY_DISPLAY, `/tmp/.X11-unix/X${display}`], "/");
    const run = spawnSync(argv[0], argv.slice(1), { encoding: "utf8", timeout: 30_000 });
    return run.stdout.trim() || run.stderr.trim();
  };
  assert.equal(tried(own), "accepted", "its own display");
  assert.equal(tried(other), "FileNotFoundError", "another computer's display isn't there at all");
});
