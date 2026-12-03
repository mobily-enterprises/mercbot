import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { createComputerControl } from "../../packages/computer/src/server/computerControl.js";
import { startProcess } from "../../packages/computer/src/server/helperProcess.js";
import { testServerEnv } from "../support/testEnv.mjs";

// What a person sees when a chat's computer doesn't start: a refusal in their words, with its own status and code, never
// "Internal server error." and never what a helper program printed about the server's own folders.

/** Taking over on stand-ins: the computer has no row yet and nobody has control; `wake` as the computers wake it. */
function controlWaking(wake) {
  return createComputerControl({
    records: { control: async () => null, giveControl: async () => assert.fail("control is given only to a computer that started") },
    directory: { computerOf: async () => ({ computerId: "5", chatId: "5", chatKind: "private", workspaceId: "3" }) },
    chats: { names: async () => new Map([["7", "Pat"]]), people: async () => [] },
    messages: { append: async () => [] },
    notices: { publish: async () => {}, publishEach: async () => {} },
    wake,
    system: () => ({})
  });
}
const asPat = { context: { onBehalfOf: { id: "7" } } };

test("taking over a computer whose wake fails is refused as not started, never a server error", async () => {
  const control = controlWaking(async () => {
    throw new Error("The bot's browser didn't start.");
  });
  await assert.rejects(control.takeOver("5", asPat), (error) => {
    assert.deepEqual(
      { status: error.statusCode, code: error.code, message: error.message },
      { status: 409, code: "computer_not_started", message: "This chat's computer couldn't start. Try again in a minute." }
    );
    return true;
  });
});

test("taking over a computer its wake refused keeps that refusal's own status, code and words", async () => {
  const control = controlWaking(async () => {
    throw new AppError(503, "All 3 computers are in use right now. Try again in a moment.", { code: "computer_all_busy" });
  });
  await assert.rejects(control.takeOver("5", asPat), {
    statusCode: 503,
    code: "computer_all_busy",
    message: "All 3 computers are in use right now. Try again in a moment."
  });
});

test("a computer's helper program that stops at once says so in a person's words, what it printed only in the log", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const printed = "_XSERVTransMakeAllCOTSServerListeners: failed to create listener in /srv/mercbot/.data/computers";
  const starting = startProcess("Xvfb", process.execPath, ["-e", `process.stderr.write(${JSON.stringify(printed)}); process.exit(1)`], {
    env: testServerEnv(),
    ready: async () => false
  });
  await assert.rejects(starting, { message: "The computer's desktop didn't start." });
  assert.equal(warned.mock.callCount(), 1);
  assert.match(warned.mock.calls[0].arguments[0], /^Xvfb exited with code 1: _XSERVTransMakeAllCOTSServerListeners: failed to create listener in \/srv\/mercbot\/\.data\/computers$/u);
});
