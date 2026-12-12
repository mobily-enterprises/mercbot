import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { startProcess } from "../../packages/computer/src/server/helperProcess.js";
import { moduleClock } from "../support/moduleClock.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// A helper program of a computer's desktop (helperProcess.js startProcess: Xvfb, x11vnc) has 8 seconds to get ready,
// asked every tenth of a second; one that never does is stopped, the log says why, and the computer's people read only
// that the desktop didn't start. The 8 seconds pass on a clock the test moves (the module's own timers and time).

/** Resolves once `file` exists (a program the test started has got that far), or after ten seconds without. */
async function until(file) {
  for (const giveUpAt = Date.now() + 10_000; !existsSync(file) && Date.now() < giveUpAt;) await new Promise((resolve) => setTimeout(resolve, 10));
}

test("a helper program that isn't ready within 8 seconds is stopped, and the desktop didn't start", async (context) => {
  const dir = await tempFolder(context, "mb-helper-ready-");
  const up = path.join(dir, "up");
  const stopped = path.join(dir, "stopped");
  // A program that never gets ready: it says when it's running, and when it's asked to stop; it ends with the test's folder.
  const program = `const fs = require("node:fs");
process.on("SIGTERM", () => { fs.writeFileSync(${JSON.stringify(stopped)}, "SIGTERM"); process.exit(0); });
fs.writeFileSync(${JSON.stringify(up)}, "up");
setInterval(() => fs.existsSync(${JSON.stringify(up)}) || process.exit(0), 100);`;
  const warned = [];
  context.mock.method(console, "warn", (message) => warned.push(message));
  const clock = moduleClock(context, "computer/src/server/helperProcess.js", { dates: true });
  let asked = 0;
  const starting = startProcess("Display", process.execPath, ["-e", program], { env: { PATH: process.env.PATH }, ready: async () => (asked += 1) < 0 });
  starting.catch(() => {});
  await until(up);
  await clock.advance(7_999);
  assert.deepEqual([asked, warned], [80, []], "asked every tenth of a second, and still starting");
  await clock.advance(1);
  await assert.rejects(starting, { message: "The computer's desktop didn't start." });
  assert.deepEqual(warned, ["Display didn't get ready within 8s: "]);
  await until(stopped);
  assert.equal(await readFile(stopped, "utf8"), "SIGTERM", "the program is stopped");
});
