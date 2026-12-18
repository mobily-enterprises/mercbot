import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startDesktopSandbox } from "../../packages/computer/src/server/desktopSandbox.js";
import { BASICS, useProcessEnv } from "../support/programEnv.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// Desktop sandboxes outlive the server that started them (desktopSandbox.js): those of a server that's gone are removed
// once, when this server first starts one, and a live server's are left alone. Each sandbox's folder is named after its
// server's process (mbd-<pid>-<random>) in the temporary folder, here one of the test's own. gVisor's runsc is a
// stand-in that keeps each command it's given.

// A process id no process has: past the largest Linux gives one (4,194,304).
const GONE_PID = 2_147_483_000;

test("a gone server's desktop sandboxes are removed when this server starts its first, and a live server's are kept", async (context) => {
  const dir = await tempFolder(context, "mb-desktop-sweep-");
  const scratch = path.join(dir, "tmp");
  const profile = path.join(dir, "profile");
  const commands = path.join(dir, "runsc-commands");
  await Promise.all([mkdir(scratch), mkdir(profile)]);
  const runsc = path.join(dir, "runsc");
  await writeFile(runsc, `#!/bin/sh\necho "$*" >> '${commands}'\nexit 0\n`);
  await chmod(runsc, 0o755);
  // A gone server's sandbox, with its gVisor state, and one of this live server's.
  const gone = path.join(scratch, `mbd-${GONE_PID}-old`);
  const live = path.join(scratch, `mbd-${process.pid}-running`);
  await mkdir(path.join(gone, "state", "mb-desktop-7-0a0b0c0d"), { recursive: true });
  await mkdir(live);
  const env = { ...BASICS, TMPDIR: scratch, MERCBOT_RUNSC: runsc, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), MERCBOT_TOOLBOX_DIR: path.join(dir, "no-toolbox") };
  useProcessEnv(context, env);

  const box = await startDesktopSandbox({ runtimeEnv: env, computerId: "8", display: 99, profile, folders: null });
  context.after(() => box.stop());

  assert.equal(existsSync(gone), false, "the gone server's sandbox folder is removed");
  assert.equal(existsSync(live), true, "the live server's is kept");
  const [deleted] = (await readFile(commands, "utf8")).split("\n");
  assert.equal(deleted, `--root ${path.join(gone, "state")} delete -force mb-desktop-7-0a0b0c0d`, "its sandbox is deleted first");
});

// A desktop's gateway socket is in its folder under TMPDIR, io/gateway.sock; a long TMPDIR takes that path past the 107
// bytes a socket's path may have, so the gateway is made through the folder's open handle, as a command's sandbox makes
// its own (gateway.js sandboxGateway).
test("a desktop sandbox starts under a TMPDIR long enough to take its gateway socket's path past 107 bytes", async (context) => {
  const dir = await tempFolder(context, "mb-desktop-long-");
  const scratch = path.join(dir, "a".repeat(60));
  const profile = path.join(dir, "profile");
  const runsc = path.join(dir, "runsc");
  await Promise.all([mkdir(scratch), mkdir(profile)]);
  await writeFile(runsc, "#!/bin/sh\nexit 0\n");
  await chmod(runsc, 0o755);
  assert.ok(path.join(scratch, `mbd-${process.pid}-00000000`, "io", "gateway.sock").length > 107);
  const env = { ...BASICS, TMPDIR: scratch, MERCBOT_RUNSC: runsc, MERCBOT_TOOLS_DIR: path.join(dir, "tools"), MERCBOT_TOOLBOX_DIR: path.join(dir, "no-toolbox") };
  useProcessEnv(context, env);
  const box = await startDesktopSandbox({ runtimeEnv: env, computerId: "9", display: 98, profile, folders: null });
  context.after(() => box.stop());
  const [made] = (await readdir(scratch)).filter((name) => name.startsWith(`mbd-${process.pid}-`));
  assert.ok((await readdir(path.join(scratch, made, "io"))).includes("gateway.sock"), "its gateway socket is in its folder");
});
