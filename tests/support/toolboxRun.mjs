// The toolbox suite's run (npm run test:toolbox): the tests in tests/server/toolbox, named <name>.toolbox.js so that
// npm test, given no files, leaves them out. They run the bots' sandboxes for real (gVisor and the toolbox, rclone, the
// coding tools, the office apps: toolbox.mjs), each sandbox, desktop and office app many processes of the machine's
// own, so they run as a suite of their own rather than beside npm test's files, whose processes share the same limit.
// Each file has its own copy of TEST_DB_NAME (`jskit test --databases`), as npm test's files do, with JSKIT's time
// bounds. The run says plainly, before and after its files, whether this machine has the toolbox and what it lacks, so a
// whole run where it doesn't shows that its toolbox tests didn't run rather than passing them over among the skipped.
// Measured on the test machine usone with the toolbox (two files at a time, 2026-11-29): the slowest file 27 s
// (shell.toolbox.js), then 20 s (driveMount.toolbox.js) and 18 s (fileMoves.toolbox.js).
import { globalSetup as nodeSetup } from "./nodeRun.mjs";
import { toolboxSentence } from "./toolbox.mjs";

export async function globalSetup() {
  await nodeSetup();
  // After the setup has taken .env's settings out, so it sees the toolbox the files see.
  console.log(toolboxSentence());
}

export function globalTeardown() {
  console.log(toolboxSentence());
}
