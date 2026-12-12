import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { heldTime } from "../support/testPreviewClock.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// The time the Test Preview holds still for a few files while a spec says so (tests/support/testPreviewClock.mjs
// heldTime), which computer-start.spec.ts's "0:40" and calendar-app.spec.ts's fixed day rely on: each of its rules on two
// small modules of the file's own, one it holds and one it doesn't. Date.now goes back to Node's own when the file ends.
const dir = await tempFolder({ after }, "mb-held-time-");
const HELD = path.join(dir, "heldModule.mjs");
const OTHER = path.join(dir, "otherModule.mjs");
const READS = `export const now = () => Date.now();
const keptNow = Date.now;
export const kept = () => keptNow();
export const made = () => new Date().getTime();
export const madeAt = (ms) => new Date(ms).getTime();
export const said = () => Date();
`;
await writeFile(HELD, READS);
await writeFile(OTHER, READS);
const realNow = Date.now;
after(() => {
  Date.now = realNow;
});
const time = heldTime([HELD]);
// A module may keep Date.now as it loads (computerStarts.js's `clock`): these load once heldTime has answered it.
const held = await import(pathToFileURL(HELD).href);
const other = await import(pathToFileURL(OTHER).href);
const MOMENT = Date.parse("2026-06-15T09:00:00.000Z");
// A real reading is never the held moment, months before this file runs.
const real = (ms) => ms > MOMENT + 86_400_000;

test("a held file's Date.now(), a Date.now it kept and new Date() read the moment a spec sets", (context) => {
  context.after(() => time.set(null));
  time.set(MOMENT);
  assert.deepEqual([held.now(), held.kept(), held.made()], [MOMENT, MOMENT, MOMENT]);
});

test("another file's time stays the real one while a held file's is held", (context) => {
  context.after(() => time.set(null));
  time.set(MOMENT);
  assert.deepEqual([other.now(), other.kept(), other.made()].map(real), [true, true, true]);
});

test("a held file's time is the real one again once the spec lets it go", () => {
  time.set(MOMENT);
  time.set(null);
  assert.deepEqual([held.now(), held.kept(), held.made()].map(real), [true, true, true]);
  assert.equal(globalThis.Date, Date.prototype.constructor, "the global Date is Node's own again");
});

test("a date a held file makes of a given time is that time, not the held one", (context) => {
  context.after(() => time.set(null));
  time.set(MOMENT);
  assert.equal(held.madeAt(0), 0);
});

test("Date() called without new still answers, in words, the real time while a held file's is held", (context) => {
  context.after(() => time.set(null));
  time.set(MOMENT);
  assert.equal(real(Date.parse(held.said())), true);
});

test("a date made while the time is held is a Date like any other", (context) => {
  context.after(() => time.set(null));
  time.set(MOMENT);
  const date = new Date();
  assert.equal(date instanceof Date, true);
  assert.equal(Object.prototype.toString.call(date), "[object Date]");
  assert.equal(new (class Later extends Date {})(5).getTime(), 5);
});
