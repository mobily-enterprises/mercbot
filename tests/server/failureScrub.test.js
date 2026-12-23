import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { failureEntry } from "@local/account/failures";

// A failure is kept (failures.js, D-312) with its message and stack, which may hold what the code was handling when it
// failed: a bearer token, a key or another long token, a person's email address. Each is replaced with [removed]
// before the entry is cut to size, so nothing of it is kept.

// Each secret is made here from harmless parts, so no file holds one that looks like a real key.
const TOKEN = ["ya29", randomBytes(30).toString("base64url")].join(".");
const HEX = randomBytes(32).toString("hex");
const KEY = ["sk", "proj", randomBytes(24).toString("base64url")].join("-");

test("a bearer token, a long token and an email address in a failure's message are kept as [removed]", () => {
  const entry = failureEntry({
    ref: "A7K2",
    source: "server",
    message: `Google answered 401 for Authorization: Bearer ${TOKEN} (key ${KEY}, sha ${HEX}) sent for Ada.Lovelace+cal@example.co.uk`
  });
  assert.equal(
    entry.message,
    "Google answered 401 for Authorization: Bearer [removed] (key [removed], sha [removed]) sent for [removed]"
  );
});

test("the same are removed from a failure's stack, and its file paths and package versions are kept", () => {
  const entry = failureEntry({
    ref: "A7K2",
    source: "browser",
    stack: [
      `Error: refresh failed for bob@example.com with token ${KEY}`,
      "    at refresh (file:///app/node_modules/@jskit-ai/kernel/server/runtime.js:12:3)",
      "    at load (https://mercbot.example/assets/index-Bx7kQ2.js:1:200)"
    ].join("\n")
  });
  assert.equal(
    entry.stack,
    [
      "Error: refresh failed for [removed] with token [removed]",
      "    at refresh (file:///app/node_modules/@jskit-ai/kernel/server/runtime.js:12:3)",
      "    at load (https://mercbot.example/assets/index-Bx7kQ2.js:1:200)"
    ].join("\n")
  );
});

test("a secret that runs past the size a message is kept to is removed whole, not cut and kept in part", () => {
  const entry = failureEntry({ ref: "A7K2", source: "server", message: `${"x ".repeat(240)}Bearer ${TOKEN}${KEY}` });
  assert.equal(entry.message, `${"x ".repeat(240)}Bearer [removed]`);
});

// A failure's words may be as long as what the code was given (a database error names the value it refused), and a
// browser sends its own. Scanning a whole long word for an email address takes time growing with its length squared
// (100,000 letters took about 12 s), so only what is kept is scrubbed: the message's 500 characters and the stack's
// 4,000, each with 256 more for a secret running past the cut. Each scrub's pattern is watched as it reads its text.
test("a failure whose message and stack are one 100,000-letter word each is cut before it's scrubbed, and kept as [removed]", (context) => {
  const read = [];
  const replace = RegExp.prototype[Symbol.replace];
  context.mock.method(RegExp.prototype, Symbol.replace, function (text, ...rest) {
    read.push(String(text).length);
    return replace.call(this, text, ...rest);
  });
  const entry = failureEntry({ ref: "A7K2", source: "browser", message: "a".repeat(100_000), stack: "b".repeat(100_000) });
  context.mock.restoreAll();
  assert.deepEqual([entry.message, entry.stack], ["[removed]", "[removed]"]);
  assert.deepEqual(read, [756, 756, 756, 4256, 4256, 4256], "the bearer, email and long-token patterns read only what is kept");
});
