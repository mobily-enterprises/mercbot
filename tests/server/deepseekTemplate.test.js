import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rendered } from "../support/deepseekTemplate.mjs";

// The tests of a shared prompt cache (D-274) render requests with tests/support/deepseekTemplate.mjs, a port of
// DeepSeek-V4.1-Flash's chat template. Each request body here was rendered once by the real template, through the code
// a model server renders it with (tests/support/deepseek/render.py, run by hand); the port must render it the same,
// character for character.

const FOLDER = new URL("../support/deepseek/", import.meta.url);

/** A committed request body and the real template's rendering of it. */
function example(name) {
  const read = (file) => readFileSync(new URL(file, FOLDER), "utf8");
  return { body: JSON.parse(read(`${name}.body.json`)), real: read(`${name}.rendered.txt`) };
}

test("a request whose leading system message comes with tools, and whose two user messages follow each other, renders as DeepSeek's own template renders it", () => {
  const { body, real } = example("leading-system-with-tools");
  assert.equal(rendered(body), real);
});

test("a request with a later system message, and an earlier answer's reasoning, renders as DeepSeek's own template renders it", () => {
  const { body, real } = example("later-system");
  assert.equal(rendered(body), real);
});

test("a request whose answers call tools, whose tool results come in another order and are followed by a user message, renders as DeepSeek's own template renders it", () => {
  const { body, real } = example("users-and-tools");
  assert.equal(rendered(body), real);
});

test("a request ending with the model's own answer renders as DeepSeek's own template renders it, with no answer opened after it", () => {
  const { body, real } = example("answered");
  assert.equal(rendered(body), real);
});

test("a request in chat mode, with no system message and no tools, renders as DeepSeek's own template renders it", () => {
  const { body, real } = example("chat-mode");
  assert.equal(rendered(body), real);
});
