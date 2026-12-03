import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { testServerEnv } from "../support/testEnv.mjs";

// Mercbot started as `npm start` starts it (bin/server.js, through scripts/serve.sh and, on a person's own computer, the
// systemd service whose journal `mercbot start` points at): a start it refuses ends with exit 1, and its first line names
// Mercbot and says why, in the refusal's own words, so the line the person reads first is the one that says what to set.
// It runs in a folder of its own, so no .env is read, and stops before it reaches the database.
const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../bin/server.js");

test("a start Mercbot refuses says why on its first line, once, naming Mercbot, and exits 1", async (context) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "mercbot-start-"));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const started = await new Promise((resolve) => {
    execFile(process.execPath, [SERVER], { cwd: folder, env: testServerEnv({ APP_ENV: "production", NODE_ENV: "development" }) },
      (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
  });
  const why = "APP_ENV is production, so NODE_ENV must be production, and it is development. Set NODE_ENV=production: it only " +
    "picks optimised builds, and APP_ENV decides everything else.";
  assert.equal(started.status, 1);
  assert.equal(started.stderr.split("\n")[0], `Mercbot couldn't start: ${why}`);
  assert.equal(started.stderr.split(why).length, 2, "the reason is said once");
});
