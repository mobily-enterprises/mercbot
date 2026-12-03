import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Libraries only some requests need are loaded at their first use, not with every server's start: together they were
// ~300 ms of a start (read-excel-file and its unzipper, web-push, postcss and its selector parser, parse5).
const LATER = ["read-excel-file", "unzipper-esm", "web-push", "postcss", "postcss-selector-parser", "parse5"];
const loaded = new Set();
registerHooks({
  load(url, context, nextLoad) {
    const owner = /\/node_modules\/((?:@[^/]+\/)?[^/]+)\//u.exec(url)?.[1];
    if (owner) loaded.add(owner);
    return nextLoad(url, context);
  }
});

test("the modules that use them load none of those libraries until a request needs one", async () => {
  await import("../../packages/files/src/server/sheetPreview.js");
  await import("../../packages/files/src/server/pageDocument.js");
  await import("../../packages/account/src/server/push.js");
  await import("../../packages/apps/src/server/appStyle.js");
  assert.deepEqual(LATER.filter((name) => loaded.has(name)), []);
});

test("a page read and an app's style check load their library when first asked", async () => {
  const { readPage, writePage } = await import("../../packages/files/src/server/pageDocument.js");
  const { checkStyle } = await import("../../packages/apps/src/server/appStyle.js");
  assert.equal(writePage(readPage("<p>Hi</p>")), "<!DOCTYPE html><html><head></head><body><p>Hi</p></body></html>");
  assert.deepEqual(checkStyle(".x-card { color: red; }").errors, []);
  assert.deepEqual(LATER.filter((name) => loaded.has(name)), ["postcss", "postcss-selector-parser", "parse5"]);
});
