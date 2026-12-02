// The toolbox suite's run (npm run test:toolbox): the tests in tests/server/toolbox, which run the bots' sandboxes for
// real (gVisor and the toolbox, rclone, the coding tools, the office apps: toolbox.mjs), with the database suite's
// prepared test template and each file's own copy of it, and coarse bounds (testRun.mjs). The run says plainly, before
// and after its files, whether this machine has the toolbox and what it lacks, so a whole run where it doesn't shows
// that its toolbox tests didn't run rather than passing them over among the skipped. Measured on the test machine usone
// with the toolbox (two files at a time, 2026-11-29): the slowest file 27 s (shell.integration.test.js), then 20 s
// (driveMount.test.js) and 18 s (fileMoves.integration.test.js), and the 12 files it had then summed 127 s (it has 14
// since desktopApps.test.js and desktopFreeze.test.js came); the bounds are about five times those.
import { testRun } from "./testRun.mjs";
import { toolboxSentence } from "./toolbox.mjs";

const run = testRun({ suite: "toolbox", fileBoundSeconds: 150, summedBoundSeconds: 650, databases: true });

export async function globalSetup() {
  await run.globalSetup();
  // After the run's setup has taken .env's settings out, so it sees the toolbox the files see.
  console.log(toolboxSentence());
}

export async function globalTeardown() {
  try {
    await run.globalTeardown();
  } finally {
    console.log(toolboxSentence());
  }
}
