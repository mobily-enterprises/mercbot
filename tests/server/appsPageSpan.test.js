import assert from "node:assert/strict";
import test from "node:test";
import { pageSpan } from "../../packages/apps/src/server/runtime.js";

// How many of a list's pages one read takes (D-35): those Show more has shown, at most PAGE_MAX (200) records, and a
// read by page number starts at a multiple of its own size, so a span that wouldn't is made smaller.

test("a read of two pages from page 2 takes one page, as two pages from page 2 don't start on a multiple of two", () => {
  assert.equal(pageSpan(100, 2, 2), 1);
});

test("a read of two pages from page 3 takes both, as page 3 starts the second pair", () => {
  assert.equal(pageSpan(100, 3, 2), 2);
});

test("a span shrinks to the largest size its first page starts a multiple of", () => {
  assert.equal(pageSpan(10, 7, 4), 3);
});

test("a read takes at most 200 records' pages", () => {
  assert.equal(pageSpan(50, 1, 10), 4);
});

test("a span that isn't a number is one page", () => {
  assert.equal(pageSpan(100, 1, "x"), 1);
});
