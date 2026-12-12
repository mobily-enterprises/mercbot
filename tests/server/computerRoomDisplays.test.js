import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import { createComputerRoom } from "../../packages/computer/src/server/computerRoom.js";

// A computer's X display on its server (computerRoom.js freeDisplay): one of 110 to 499, from a random place, that no
// computer here uses and no X server on the machine holds (its socket /tmp/.X11-unix/X<n> or its lock /tmp/.X<n>-lock).
// The random place is the first (Math.random answers 0), and the machine's X servers are the test's own: the file
// system answers that only the files it names exist.

/** The machine's X servers are the ones holding `files`, for the test; the computers here are on `displays`. */
function roomOn(context, { displays = [], files = [] }) {
  context.mock.method(Math, "random", () => 0);
  const taken = new Set(files);
  context.mock.method(fs, "existsSync", (file) => taken.has(String(file)));
  syncBuiltinESMExports();
  context.after(() => {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const computers = new Map(displays.map((display, at) => [String(at), { computerId: String(at), display }]));
  return createComputerRoom({ computers, maxAwake: 3, holds: { holds: () => false }, coding: { running: () => false }, putToSleep: async () => {}, noted: () => {} });
}

test("a new computer's display skips those this server's computers use", (context) => {
  assert.equal(roomOn(context, { displays: [110, 111] }).freeDisplay(), 112);
});

test("a new computer's display skips those another X server on the machine holds, by its socket or its lock", (context) => {
  assert.equal(roomOn(context, { files: ["/tmp/.X11-unix/X110", "/tmp/.X111-lock"] }).freeDisplay(), 112);
});

test("with every display from 110 to 499 taken, a new computer is refused: there's no free display", (context) => {
  const displays = Array.from({ length: 200 }, (_, at) => 110 + at);
  const files = Array.from({ length: 190 }, (_, at) => `/tmp/.X11-unix/X${310 + at}`);
  const room = roomOn(context, { displays, files });
  assert.throws(() => room.freeDisplay(), { message: "No free display for another computer." });
});
