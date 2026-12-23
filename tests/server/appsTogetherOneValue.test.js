import assert from "node:assert/strict";
import test from "node:test";
import { cleanNoOverlap } from "../../packages/apps/src/shared/noOverlap.js";
import { uniqueTogetherByIds } from "../../packages/apps/src/shared/uniqueTogether.js";
import { field } from "../support/appFields.mjs";

// Fields unique together and a no-overlap's group compare one value each (D-334): a field holding several (a meeting's
// attendees, D-334) keeps a list, which the data gate's checks never compare member by member, so a table naming one is
// refused when it is saved, in words, rather than taking a protection nothing would keep.
const fields = [
  field("f_attendees", "attendees", "person", { multiple: true }),
  field("f_host", "host", "person"),
  field("f_day", "day", "date"),
  field("f_starts", "starts", "datetime"),
  field("f_ends", "ends", "datetime")
];
const table = { key: "meetings", fields };

test("fields unique together refuse a field holding several, naming it", () => {
  assert.deepEqual(uniqueTogetherByIds([["attendees", "day"]], fields), {
    problem: "attendees holds several values: only fields holding one value can be unique together."
  });
});

test("fields unique together still take a person field holding one", () => {
  assert.deepEqual(uniqueTogetherByIds([["host", "day"]], fields), { unique: [["f_host", "f_day"]] });
});

test("a no-overlap held within a field holding several is refused, naming it", () => {
  assert.deepEqual(cleanNoOverlap(table, { start: "starts", end: "ends", within: "attendees" }), {
    noOverlap: null,
    problem: "meetings: no overlap's within is a field holding one value, and attendees holds several."
  });
});

test("a no-overlap held within a person field holding one is kept", () => {
  assert.deepEqual(cleanNoOverlap(table, { start: "starts", end: "ends", within: "host" }), {
    noOverlap: { start: "f_starts", end: "f_ends", within: "f_host" }
  });
});
