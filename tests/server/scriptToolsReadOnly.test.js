import assert from "node:assert/strict";
import test from "node:test";
import { readOnlyRefusal } from "../../packages/apps/src/server/scriptTools.js";

// A bot's tool that only reads (D-164) may read records, the person, a walking order, the connected apps' actions' list
// and the web with GET; any other call could change something, and is refused in these words.
const refusal = (call) => `${call} could change something, and this tool only reads: only an action marked writes may.`;

test("a read-only tool's web call with a method other than GET is refused", () => {
  assert.equal(readOnlyRefusal("web", "fetch", ["https://example.com", { method: "post" }]), refusal("web.fetch"));
});

test("a read-only tool's web call without a method, or with GET, reads", () => {
  assert.equal(readOnlyRefusal("web", "fetch", ["https://example.com"]), null);
  assert.equal(readOnlyRefusal("web", "fetch", ["https://example.com", { method: "get" }]), null);
});

test("a read-only tool may list the connected accounts' actions but not run one", () => {
  assert.equal(readOnlyRefusal("connected", "actions", []), null);
  assert.equal(readOnlyRefusal("connected", "run", []), refusal("connected.run"));
});

test("a read-only tool's AI and documents calls are refused", () => {
  assert.equal(readOnlyRefusal("ai", "ask", []), refusal("ai.ask"));
  assert.equal(readOnlyRefusal("docs", "pdf", []), refusal("docs.pdf"));
});
