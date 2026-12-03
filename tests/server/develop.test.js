import assert from "node:assert/strict";
import test from "node:test";
import { develop } from "../../server/lib/develop.js";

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
