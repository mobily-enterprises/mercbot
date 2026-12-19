import assert from "node:assert/strict";
import test from "node:test";
import { KEYED_MAX, typeInto, typeValues } from "../../packages/computer/src/server/webPage.js";

// D-310: the bot types as a person does, a key at a time with a pause between keys of 40 to 120 ms, each one picked
// afresh, into the box it clicked with the mouse (a short move to it first). Its pauses pass on the test's clock, and
// the pauses picked are the test's (Math.random), so each is checked exactly.

/** Runs `work` on a clock the test moves, a millisecond at a time, until it ends; Math.random answers `picks` in turn. */
async function onClock(context, picks, work) {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  let next = 0;
  context.mock.method(Math, "random", () => picks[next++ % picks.length]);
  let done = false;
  const running = work().finally(() => (done = true));
  while (!done) {
    await new Promise((resolve) => setImmediate(resolve));
    if (!done) context.mock.timers.tick(1);
  }
  return running;
}

/** A page with one box, at (100, 50) to type at, recording each key and press with the clock's time. */
function pageWithBox() {
  const did = [];
  let value = "";
  const keyboard = {
    type: async (key) => {
      did.push(["type", key, Date.now()]);
      value += key;
    },
    press: async (key) => did.push(["press", key, Date.now()]),
    down: async (key) => did.push(["down", key]),
    up: async (key) => did.push(["up", key]),
    sendCharacter: async (text) => {
      did.push(["insert", text]);
      value += text;
    }
  };
  let looked = 0;
  const page = {
    did,
    keyboard,
    mouse: {
      move: async (x, y, options) => did.push(["move", x, y, options]),
      click: async (x, y, options) => did.push(["click", x, y, options])
    },
    // First the box's point, then what the box holds (editedText), each time it's read.
    evaluate: async () => (looked++ === 0 ? { x: 100, y: 50 } : value)
  };
  return page;
}

const stagehand = { observe: async () => ({ data: [{ selector: "xpath=//textarea" }] }) };

test("typing clicks the box with the mouse after a short move there, then sends each key with a pause of 40 to 120 ms", async (context) => {
  const page = pageWithBox();
  const typed = await onClock(context, [0, 0.5, 0.9999], () => typeInto(stagehand, page, "the box", "abcd"));
  assert.equal(typed.success, true);
  assert.deepEqual(page.did.filter(([kind]) => kind === "move" || kind === "click"), [
    ["move", 100, 50, { steps: 8 }],
    ["click", 100, 50, { delay: 60 }]
  ]);
  const keys = page.did.filter(([kind]) => kind === "type");
  assert.deepEqual(keys.map(([, key]) => key), ["a", "b", "c", "d"]);
  assert.deepEqual(keys.slice(1).map(([, , at], index) => at - keys[index][2]), [40, 80, 120], "the pauses picked: 0, 0.5 and 0.9999");
});

test("each line is typed by keys and the lines joined with Shift+Enter, never inserted as text", async (context) => {
  const page = pageWithBox();
  await onClock(context, [0], () => typeInto(stagehand, page, "the box", "ab\nc"));
  const keys = page.did.filter(([kind]) => ["type", "down", "up", "insert", "press"].includes(kind)).map(([kind, key]) => [kind, key]);
  assert.deepEqual(keys, [
    ["down", "Control"], ["press", "End"], ["up", "Control"],
    ["type", "a"], ["type", "b"], ["down", "Shift"], ["press", "Enter"], ["up", "Shift"], ["type", "c"]
  ]);
});

test(`a text longer than ${KEYED_MAX} characters goes in as inserted text, a line at a time, as before`, async (context) => {
  const page = pageWithBox();
  const long = "x".repeat(KEYED_MAX + 1);
  await onClock(context, [0], () => typeInto(stagehand, page, "the box", `${long}\nend`));
  assert.deepEqual(page.did.filter(([kind]) => kind === "insert" || kind === "type"), [["insert", long], ["insert", "end"]]);
});

test("a login's value is typed into its field a key at a time with a pause of 40 to 120 ms", async (context) => {
  const did = [];
  let value = "";
  const field = {
    click: async (options) => did.push(["click", options]),
    press: async (key) => did.push(["press", key]),
    type: async (key) => {
      did.push(["type", key, Date.now()]);
      value += key;
    },
    evaluate: async (_inPage, wanted) => value === wanted
  };
  const fields = { getProperty: async (name) => ({ asElement: () => (name === "username" ? field : null) }) };
  const filled = await onClock(context, [0.25, 1 - 1e-9], () => typeValues(fields, [["username", "sam"], ["password", "pw"]]));
  assert.deepEqual(filled, ["username"]);
  const keys = did.filter(([kind]) => kind === "type");
  assert.deepEqual(keys.map(([, key]) => key), ["s", "a", "m"]);
  assert.deepEqual(keys.slice(1).map(([, , at], index) => at - keys[index][2]), [60, 120]);
});

// A carriage return on its own is a key too (Enter), which a chat box takes as Send: it breaks the line as \n does,
// with Shift+Enter, never pressed as Enter in the middle of the text.
test("a carriage return on its own breaks the line with Shift+Enter, never pressing Enter", async (context) => {
  const page = pageWithBox();
  await onClock(context, [0], () => typeInto(stagehand, page, "the box", "ab\rc\r\nd"));
  const keys = page.did.filter(([kind]) => ["type", "down", "up", "insert", "press"].includes(kind)).map(([kind, key]) => [kind, key]);
  assert.deepEqual(keys, [
    ["down", "Control"], ["press", "End"], ["up", "Control"],
    ["type", "a"], ["type", "b"], ["down", "Shift"], ["press", "Enter"], ["up", "Shift"], ["type", "c"],
    ["down", "Shift"], ["press", "Enter"], ["up", "Shift"], ["type", "d"]
  ]);
});
