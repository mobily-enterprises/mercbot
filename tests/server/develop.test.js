import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { develop } from "../../server/lib/develop.js";
import { testServerEnv } from "../support/testEnv.mjs";

// bin/develop.js's launcher (Preview). Only its refusals are tested here: starting it runs Vite and the API server.

test("a PORT that isn't a port number is reported as the start failing, says what PORT must be, and starts nothing", async (context) => {
  const kept = { APP_ENV: process.env.APP_ENV, PORT: process.env.PORT };
  const sigterm = process.listenerCount("SIGTERM");
  const errors = context.mock.method(console, "error", () => {});
  const logs = context.mock.method(console, "log", () => {});
  context.after(() => {
    for (const [name, value] of Object.entries(kept)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    process.exitCode = undefined;
  });
  process.env.PORT = "70000";
  await develop();
  assert.equal(process.exitCode, 1);
  assert.equal(errors.mock.callCount(), 1);
  const [said, error] = errors.mock.calls[0].arguments;
  assert.equal(said, "Failed to start the development application:");
  assert.equal(error.message, "PORT must be a port number from 1 to 65535; it is 70000.");
  assert.equal(logs.mock.callCount(), 0, "no stand-in model was started");
  assert.equal(process.listenerCount("SIGTERM"), sigterm, "nothing waits for a signal");
});

test("the PORT .env gives is the one checked, as .env is loaded before the launcher reads it", (context) => {
  // A process of its own, in a folder whose .env gives the PORT: .env is loaded once a process.
  const folder = mkdtempSync(path.join(os.tmpdir(), "mercbot-develop-"));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(path.join(folder, ".env"), "PORT=not-a-port\n");
  // The test's own environment, never this process's: no PORT but the .env's, and none of the shell's keys.
  const env = testServerEnv();
  assert.equal(env.PORT, undefined, "the .env's PORT is the only one");
  const launcher = new URL("../../server/lib/develop.js", import.meta.url).href;
  const run = spawnSync(process.execPath, ["--input-type=module", "--eval", `(await import(${JSON.stringify(launcher)})).develop()`], {
    cwd: folder,
    env,
    encoding: "utf8"
  });
  assert.equal(run.status, 1);
  assert.equal(run.stderr.split("\n")[0], "Failed to start the development application: Error: PORT must be a port number from 1 to 65535; it is not-a-port.");
  assert.equal(run.stdout, "", "no stand-in model was started");
});
