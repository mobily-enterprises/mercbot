import assert from "node:assert/strict";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";

// A test's cleanups (tests/support/cleanupStack.mjs) run newest first, and every one of them runs: the oldest is
// usually the database connection, which keeps the file's process alive until it is closed.

/** A test context whose after-hook is kept, for the test to run as the runner would. */
function fakeContext() {
  const hooks = [];
  return { context: { after: (hook) => hooks.push(hook) }, runAfter: () => hooks[0]() };
}

test("cleanups run newest first", async () => {
  const { context, runAfter } = fakeContext();
  const ran = [];
  const cleanup = cleanupStack(context);
  for (const name of ["connection", "server", "rows"]) cleanup.after(() => ran.push(name));
  await runAfter();
  assert.deepEqual(ran, ["rows", "server", "connection"]);
});

test("a cleanup that fails doesn't stop the older ones, and the test fails with its error", async () => {
  const { context, runAfter } = fakeContext();
  const ran = [];
  const cleanup = cleanupStack(context);
  cleanup.after(() => ran.push("connection"));
  cleanup.after(() => {
    throw new Error("rows still referenced");
  });
  cleanup.after(() => ran.push("server"));
  await assert.rejects(runAfter(), { message: "rows still referenced" });
  assert.deepEqual(ran, ["server", "connection"]);
});
