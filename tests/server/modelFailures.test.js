import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { APICallError } from "ai";
import { loggedFailure, modelFailure } from "../../packages/bots/src/server/modelFailures.js";

// A bot's or the AI's work that fails is logged in a few words (modelFailures.js), which may hold what the work was
// handling: they're kept as failures are kept (failures.js, D-312), an email address and a long token each as
// [removed].

// Made here from harmless parts, so no file holds one that looks like a real key.
const KEY = ["sk", "proj", randomBytes(24).toString("base64url")].join("-");

/** A provider's refusal as the AI SDK throws it, its words naming an address and a key. */
const refused = () => new APICallError({
  message: `Key ${KEY} of ada.lovelace@example.co.uk is not allowed`,
  url: "https://models.example/v1/chat/completions",
  requestBodyValues: { messages: [{ role: "user", content: "Hello" }] },
  statusCode: 403,
  isRetryable: false
});

test("a model call's failure is logged with its status, without the email address or the key its provider named", () => {
  assert.equal(modelFailure(refused()), "its model call failed (status 403): Key [removed] of [removed] is not allowed");
});

test("another failure of the work is logged with its message, without the email address or the key it named", () => {
  assert.equal(loggedFailure(new Error(`Mail to ada.lovelace@example.co.uk with ${KEY} bounced`)), "Mail to [removed] with [removed] bounced");
});

test("a model call's failure is logged as its account, never its message alone", () => {
  assert.equal(loggedFailure(refused()), "its model call failed (status 403): Key [removed] of [removed] is not allowed");
});
