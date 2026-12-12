import assert from "node:assert/strict";
import test from "node:test";
import { LOG_COMPUTER_EVENTS } from "../../packages/computer/src/server/computers.js";

// Without a feature that listens (`mercbot.computer-events`, D-88), computers running out of room are lines in the server
// log, so whoever runs the servers still sees it happening: a made room as information, a refusal as a warning.

test("a computer put to sleep to make room is an information line naming it and its server", async (context) => {
  const info = context.mock.method(console, "info", () => {});
  const warn = context.mock.method(console, "warn", () => {});
  await LOG_COMPUTER_EVENTS.record({ kind: "made_room", computerId: "14", serverId: "web-2", code: null });
  assert.deepEqual(info.mock.calls.map((call) => call.arguments), [["Computer 14 was put to sleep on web-2 to make room for another."]]);
  assert.equal(warn.mock.callCount(), 0);
});

test("a computer refused is a warning naming it, why and the server", async (context) => {
  const info = context.mock.method(console, "info", () => {});
  const warn = context.mock.method(console, "warn", () => {});
  await LOG_COMPUTER_EVENTS.record({ kind: "refused", computerId: "15", serverId: "web-1", code: "computer_all_busy" });
  await LOG_COMPUTER_EVENTS.record({ kind: "refused", computerId: "16", serverId: "web-1", code: "computer_none_free" });
  assert.deepEqual(warn.mock.calls.map((call) => call.arguments), [
    ["Computer 15 couldn't start (computer_all_busy, on web-1)."],
    ["Computer 16 couldn't start (computer_none_free, on web-1)."]
  ]);
  assert.equal(info.mock.callCount(), 0);
});
